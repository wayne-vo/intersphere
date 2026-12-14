import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, FileText, X, XCircle } from "lucide-react";
import { Link } from "react-router";
import { api } from "@/lib/api";
import { useT } from "@/lib/i18n";

interface Job {
  id: number;
  name: string;
  status: "uploading" | "processing" | "done" | "error";
  taskId?: string;
  documentId?: number | null;
  message?: string | null;
}

const Ctx = createContext<{ send: (files: File[]) => void; sendFromNextcloud: (path: string) => void }>({
  send: () => undefined,
  sendFromNextcloud: () => undefined,
});
export const usePaperlessUpload = () => useContext(Ctx);

let seq = 1;

function putDoc(file: File): Promise<{ taskId: string }> {
  return fetch(`/api/paperless/upload?name=${encodeURIComponent(file.name)}`, {
    method: "PUT",
    headers: { "x-nexdesk": "1", "content-type": file.type || "application/octet-stream" },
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
    (files: File[]) => {
      for (const f of files) {
        const id = seq++;
        setJobs((js) => [...js, { id, name: f.name, status: "uploading" }]);
        track(id, () => putDoc(f));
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

  // Poll running consumption tasks.
  useEffect(() => {
    const running = jobs.filter((j) => j.status === "processing" && j.taskId);
    if (!running.length) return;
    const timer = window.setTimeout(async () => {
      for (const j of running) {
        try {
          const s = await api<{ status: string; documentId: number | null; message: string | null }>(`/paperless/tasks/${encodeURIComponent(j.taskId!)}`);
          if (s.status === "SUCCESS") {
            patch(j.id, { status: "done", documentId: s.documentId });
            void qc.invalidateQueries({ queryKey: ["paperless"] });
            void qc.invalidateQueries({ queryKey: ["dashboard"] });
          } else if (s.status === "FAILURE" || s.status === "REVOKED") {
            patch(j.id, { status: "error", message: s.message });
          }
        } catch {
          /* keep polling */
        }
      }
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [jobs, patch, qc]);

  return (
    <Ctx.Provider value={{ send, sendFromNextcloud }}>
      {children}
      {jobs.length > 0 && (
        <div className="fixed right-3 bottom-[calc(env(safe-area-inset-bottom)+6.2rem)] left-3 z-40 mx-auto max-w-sm md:right-6 md:bottom-24 md:left-auto md:w-96">
          <div className="overflow-hidden rounded-3xl border border-line glass shadow-float">
            <div className="flex items-center gap-3 px-4 pt-3 pb-1">
              <FileText className="size-5 text-[var(--svc-paperless)]" />
              <span className="flex-1 text-[14px] font-semibold">{t("documents.toPaperless")}</span>
              {!jobs.some((j) => j.status === "uploading" || j.status === "processing") && (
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
                  <span className="min-w-0 flex-1 truncate">{j.name}</span>
                  <span className="shrink-0 text-subtle">
                    {j.status === "uploading" && t("documents.uploading")}
                    {j.status === "processing" && t("documents.processing")}
                    {j.status === "error" && <span className="text-danger">{j.message ?? t("documents.uploadFailed")}</span>}
                    {j.status === "done" &&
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
