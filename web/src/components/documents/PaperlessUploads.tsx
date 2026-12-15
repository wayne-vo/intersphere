import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, FileText, Image, X, XCircle } from "lucide-react";
import { Link } from "react-router";
import { api } from "@/lib/api";
import { errorMessage, useT } from "@/lib/i18n";
import { isLight } from "@/lib/areas";

interface Job {
  id: number;
  name: string;
  status: "uploading" | "processing" | "finishing" | "done" | "error";
  taskId?: string;
  documentId?: number | null;
  message?: string | null;
  /** "Ablegen in": the area and the Nextcloud original that goes to the trash once Paperless has it. */
  area?: { id: string; name: string; color: string };
  path?: string;
  /** Transfers to Immich run in one request; they never poll. */
  service?: "paperless" | "immich";
  /** A photo from Immich sent to Paperless: moved to the Immich trash once Paperless has it (if wanted). */
  photo?: { id: string; trash: boolean };
}

type AreaRef = { id: string; name: string; color: string };

const Ctx = createContext<{
  /** `tag`: Paperless tag to set right away (an area's tag). */
  send: (files: File[], tag?: number | null) => void;
  sendFromNextcloud: (path: string) => void;
  fileIntoArea: (path: string, area: AreaRef) => void;
  toPhotos: (path: string, albumId: string | null) => void;
  photoToPaperless: (photo: { id: string; name: string }, opts: { tag?: number | null; trash: boolean }) => void;
}>({
  photoToPaperless: () => undefined,
  toPhotos: () => undefined,
  send: () => undefined,
  sendFromNextcloud: () => undefined,
  fileIntoArea: () => undefined,
});
export const usePaperlessUpload = () => useContext(Ctx);

let seq = 1;

function putDoc(file: File, tag?: number | null): Promise<{ taskId: string }> {
  return fetch(`/api/paperless/upload?name=${encodeURIComponent(file.name)}${tag ? `&tag=${tag}` : ""}`, {
    method: "PUT",
    headers: { "x-intersphere": "1", "content-type": file.type || "application/octet-stream" },
    body: file,
  }).then(async (r) => {
    if (!r.ok) throw new Error(String(r.status));
    return r.json();
  });
}

/** Uploads to Paperless and follows the consumption task until the document exists. */
export function PaperlessUploadProvider({ children }: { children: ReactNode }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [jobs, setJobs] = useState<Job[]>([]);
  const patch = useCallback((id: number, p: Partial<Job>) => setJobs((js) => js.map((j) => (j.id === id ? { ...j, ...p } : j))), []);

  const track = useCallback(
    (id: number, start: () => Promise<{ taskId: string }>) => {
      start()
        .then(({ taskId }) => patch(id, { status: "processing", taskId }))
        .catch(() => patch(id, { status: "error", message: t("documents.uploadFailed") }));
    },
    [patch, t],
  );

  const send = useCallback(
    (files: File[], tag?: number | null) => {
      for (const f of files) {
        const id = seq++;
        setJobs((js) => [...js, { id, name: f.name, status: "uploading" }]);
        track(id, () => putDoc(f, tag));
      }
    },
    [track],
  );

  const sendFromNextcloud = useCallback(
    (path: string) => {
      const id = seq++;
      setJobs((js) => [...js, { id, name: path.split("/").pop() ?? path, status: "uploading" }]);
      track(id, () => api<{ taskId: string }>("/paperless/from-nextcloud", { body: { path } }));
    },
    [track],
  );

  const fileIntoArea = useCallback(
    (path: string, area: AreaRef) => {
      const id = seq++;
      setJobs((js) => [...js, { id, name: path.split("/").pop() ?? path, status: "uploading", area, path }]);
      track(id, () => api<{ taskId: string }>(`/areas/${area.id}/file-from-nextcloud`, { body: { path } }));
    },
    [track],
  );

  /** Document photos from Immich to Paperless, one after the other. */
  const docQueue = useRef(Promise.resolve());
  const photoToPaperless = useCallback(
    (photo: { id: string; name: string }, opts: { tag?: number | null; trash: boolean }) => {
      const id = seq++;
      setJobs((js) => [...js, { id, name: photo.name, status: "uploading", photo: { id: photo.id, trash: opts.trash } }]);
      docQueue.current = docQueue.current.then(() =>
        api<{ taskId: string }>(`/photos/assets/${photo.id}/to-paperless`, { body: { tag: opts.tag ?? null } })
          .then(({ taskId }) => patch(id, { status: "processing", taskId }))
          .catch((err) => patch(id, { status: "error", message: errorMessage(t, err) })),
      );
    },
    [patch, t],
  );

  /** Pictures and videos to Immich, one after the other so a big folder does not flood the server. */
  const photoQueue = useRef(Promise.resolve());
  const toPhotos = useCallback(
    (path: string, albumId: string | null) => {
      const id = seq++;
      setJobs((js) => [...js, { id, name: path.split("/").pop() ?? path, status: "uploading", service: "immich", path }]);
      photoQueue.current = photoQueue.current.then(() =>
        api<{ duplicate: boolean }>("/photos/from-nextcloud", { body: { path, albumId } })
          .then((r) => patch(id, { status: "done", message: r.duplicate ? t("photos.wasDuplicate") : null }))
          .catch((err) => patch(id, { status: "error", message: errorMessage(t, err) }))
          .finally(() => {
            void qc.invalidateQueries({ queryKey: ["files"] });
            void qc.invalidateQueries({ queryKey: ["photos"] });
          }),
      );
    },
    [patch, qc, t],
  );

  /** Paperless has the document: let the server verify that and move the original to the trash. */
  const finishFiling = useCallback(
    async (j: Job) => {
      try {
        const r = await api<{ documentId: number }>(`/areas/${j.area!.id}/filed`, { body: { taskId: j.taskId, path: j.path } });
        patch(j.id, { status: "done", documentId: r.documentId });
      } catch {
        patch(j.id, { status: "error", message: t("areas.fileKeptOriginal") });
      }
      void qc.invalidateQueries({ queryKey: ["files"] });
    },
    [patch, qc, t],
  );

  // Poll running consumption tasks. `tick` re-arms the timer even when a poll changed nothing
  // (a task that is still running), otherwise polling would stop after the first answer.
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const running = jobs.filter((j) => j.status === "processing" && j.taskId);
    if (!running.length) return;
    const timer = window.setTimeout(async () => {
      for (const j of running) {
        try {
          const s = await api<{ status: string; documentId: number | null; message: string | null }>(`/paperless/tasks/${encodeURIComponent(j.taskId!)}`);
          if (s.status === "SUCCESS" && j.area) {
            patch(j.id, { status: "finishing" });
            void finishFiling(j);
            void qc.invalidateQueries({ queryKey: ["paperless"] });
          } else if (s.status === "SUCCESS" && j.photo?.trash) {
            // Paperless has it: the photo can leave the timeline (Immich trash, restorable there).
            let message: string | null = t("docPhotos.trashed");
            try {
              await api("/photos/assets/trash", { body: { ids: [j.photo.id] } });
            } catch {
              message = t("docPhotos.notTrashed");
            }
            patch(j.id, { status: "done", documentId: s.documentId, message });
            void qc.invalidateQueries({ queryKey: ["paperless"] });
            void qc.invalidateQueries({ queryKey: ["photos"] });
          } else if (s.status === "SUCCESS") {
            patch(j.id, { status: "done", documentId: s.documentId });
            void qc.invalidateQueries({ queryKey: ["paperless"] });
            void qc.invalidateQueries({ queryKey: ["dashboard"] });
          } else if (s.status === "FAILURE" || s.status === "REVOKED") {
            const duplicate = /duplicate/i.test(s.message ?? "");
            patch(j.id, {
              status: "error",
              message: duplicate ? t("areas.fileDuplicate") : j.area ? t("areas.fileKeptOriginal") : s.message,
            });
          }
        } catch {
          /* keep polling */
        }
      }
      setTick((n) => n + 1);
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [jobs, tick, patch, qc, finishFiling, t]);

  return (
    <Ctx.Provider value={{ send, sendFromNextcloud, fileIntoArea, toPhotos, photoToPaperless }}>
      {children}
      {jobs.length > 0 && (
        <div className="fixed right-3 bottom-[calc(env(safe-area-inset-bottom)+4.9rem)] left-3 z-40 mx-auto max-w-sm md:right-6 md:bottom-24 md:left-auto md:w-96">
          <div className="overflow-hidden rounded-3xl border border-line glass shadow-float">
            <div className="flex items-center gap-3 px-4 pt-3 pb-1">
              {jobs.every((j) => j.service === "immich") ? (
                <Image className="size-5 text-[var(--svc-immich)]" />
              ) : (
                <FileText className="size-5 text-[var(--svc-paperless)]" />
              )}
              <span className="flex-1 text-[14px] font-semibold">
                {jobs.every((j) => j.service === "immich") ? t("photos.toPhotos") : jobs.some((j) => j.service === "immich") ? t("transfers.title") : t("documents.toPaperless")}
              </span>
              {!jobs.some((j) => j.status === "uploading" || j.status === "processing" || j.status === "finishing") && (
                <button onClick={() => setJobs([])} className="rounded-lg p-1 text-muted hover:text-fg" aria-label={t("common.close")}>
                  <X className="size-4" />
                </button>
              )}
            </div>
            <ul className="max-h-56 overflow-y-auto px-2 pb-2">
              {jobs.map((j) => (
                <li key={j.id} className="flex items-center gap-2.5 rounded-xl px-2 py-1.5 text-[13px]">
                  {j.status === "done" ? (
                    <CheckCircle2 className="size-4 shrink-0 text-success" />
                  ) : j.status === "error" ? (
                    <XCircle className="size-4 shrink-0 text-danger" />
                  ) : (
                    <span className="size-4 shrink-0 animate-spin rounded-full border-2 border-[var(--svc-paperless)] border-t-transparent" />
                  )}
                  <span className="min-w-0 flex-1 truncate">
                    {j.name}
                    {j.area && (
                      <span className="ml-1.5 rounded-full px-1.5 py-px text-[11px] font-semibold" style={{ background: j.area.color, color: isLight(j.area.color) ? "#14121f" : "#fff" }}>
                        {j.area.name}
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 text-subtle">
                    {j.status === "uploading" && t("documents.uploading")}
                    {j.status === "processing" && t("documents.processing")}
                    {j.status === "finishing" && t("areas.fileFinishing")}
                    {j.status === "error" && <span className="text-danger">{j.message ?? t("documents.uploadFailed")}</span>}
                    {j.status === "done" && j.service === "immich" && (j.message ?? t("documents.done"))}
                    {j.status === "done" && j.photo && j.message && <span className="mr-2">{j.message}</span>}
                    {j.status === "done" &&
                      j.service !== "immich" &&
                      (j.documentId ? (
                        <Link to={`/documents/${j.documentId}`} className="font-semibold text-accent">
                          {t("common.open")}
                        </Link>
                      ) : (
                        t("documents.done")
                      ))}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </Ctx.Provider>
  );
}
