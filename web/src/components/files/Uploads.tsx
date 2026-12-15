import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ChevronDown, CloudUpload, X, XCircle } from "lucide-react";
import { fsBase, joinPath } from "@/lib/files";
import { formatBytes } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { cn } from "@/components/ui";

interface Job {
  id: number;
  name: string;
  dir: string;
  drive?: string;
  size: number;
  loaded: number;
  status: "queued" | "uploading" | "done" | "error";
  error?: string;
  finalName?: string;
  /** Goes to Immich instead of a folder (optionally into an album). */
  photos?: { albumId?: string };
  note?: string;
}

interface Ctx {
  upload: (files: File[], dir: string, drive?: string) => void;
  uploadPhotos: (files: File[], albumId?: string) => void;
}

const UploadContext = createContext<Ctx>({ upload: () => undefined, uploadPhotos: () => undefined });

/** Resolves with the HTTP status and the JSON answer (Immich says whether it was a duplicate). */
function putPhoto(file: File, albumId: string | undefined, onProgress: (loaded: number) => void): Promise<{ status: number; duplicate: boolean }> {
  return new Promise((resolve) => {
    const q = new URLSearchParams({ name: file.name, mtime: String(file.lastModified || Date.now()), ...(albumId ? { albumId } : {}) });
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", `/api/photos/upload?${q}`);
    xhr.setRequestHeader("x-intersphere", "1");
    xhr.setRequestHeader("content-type", file.type || guessMediaType(file.name));
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () => {
      let duplicate = false;
      try {
        duplicate = !!(JSON.parse(xhr.responseText) as { duplicate?: boolean }).duplicate;
      } catch {
        /* ignore */
      }
      resolve({ status: xhr.status, duplicate });
    };
    xhr.onerror = () => resolve({ status: 0, duplicate: false });
    xhr.send(file);
  });
}

/** Some browsers leave the type empty for HEIC/RAW files. */
function guessMediaType(name: string) {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  const map: Record<string, string> = {
    heic: "image/heic",
    heif: "image/heif",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
    dng: "image/x-adobe-dng",
    mov: "video/quicktime",
    mp4: "video/mp4",
    m4v: "video/x-m4v",
  };
  return map[ext] ?? "application/octet-stream";
}

export function useUploads() {
  return useContext(UploadContext);
}

function withSuffix(name: string, n: number) {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return `${name} (${n})`;
  return `${name.slice(0, dot)} (${n})${name.slice(dot)}`;
}

function putFile(file: File, path: string, drive: string | undefined, onProgress: (loaded: number) => void): Promise<number> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", `/api${fsBase(drive)}/upload?path=${encodeURIComponent(path)}&overwrite=0&mtime=${file.lastModified}`);
    xhr.setRequestHeader("x-intersphere", "1");
    xhr.setRequestHeader("content-type", file.type || "application/octet-stream");
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () => resolve(xhr.status);
    xhr.onerror = () => resolve(0);
    xhr.send(file);
  });
}

export function UploadProvider({ children }: { children: ReactNode }) {
  const { t, locale } = useT();
  const qc = useQueryClient();
  const [jobs, setJobs] = useState<Job[]>([]);
  const [collapsed, setCollapsed] = useState(false);
  const queue = useRef<{ job: Job; file: File }[]>([]);
  const running = useRef(false);
  const nextId = useRef(1);

  const patch = useCallback((id: number, p: Partial<Job>) => {
    setJobs((js) => js.map((j) => (j.id === id ? { ...j, ...p } : j)));
  }, []);

  const pump = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    while (queue.current.length) {
      const { job, file } = queue.current.shift()!;
      patch(job.id, { status: "uploading" });
      if (job.photos) {
        const r = await putPhoto(file, job.photos.albumId, (loaded) => patch(job.id, { loaded }));
        if (r.status >= 200 && r.status < 300) patch(job.id, { status: "done", loaded: file.size, note: r.duplicate ? t("photos.wasDuplicate") : undefined });
        else patch(job.id, { status: "error", error: r.status === 400 ? t("photos.notMedia") : t("files.uploadFailed") });
        void qc.invalidateQueries({ queryKey: ["photos"] });
        continue;
      }
      let name = file.name;
      let status = 0;
      for (let attempt = 0; attempt < 25; attempt++) {
        status = await putFile(file, joinPath(job.dir, name), job.drive, (loaded) => patch(job.id, { loaded }));
        if (status !== 409) break;
        name = withSuffix(file.name, attempt + 2);
      }
      if (status >= 200 && status < 300) {
        patch(job.id, { status: "done", loaded: file.size, finalName: name });
      } else {
        patch(job.id, {
          status: "error",
          error: status === 507 ? t("files.quotaExceeded") : status === 413 ? t("files.tooLarge") : t("files.uploadFailed"),
        });
      }
      void qc.invalidateQueries({ queryKey: job.drive ? ["files", "drive", job.drive, job.dir] : ["files", "folder", job.dir] });
      void qc.invalidateQueries({ queryKey: ["files", "recent"] });
    }
    running.current = false;
    void qc.invalidateQueries({ queryKey: ["dashboard"] });
  }, [patch, qc, t]);

  const upload = useCallback(
    (files: File[], dir: string, drive?: string) => {
      if (!files.length) return;
      const newJobs = files.map((f) => ({
        job: { id: nextId.current++, name: f.name, dir, drive, size: f.size, loaded: 0, status: "queued" as const },
        file: f,
      }));
      queue.current.push(...newJobs);
      setJobs((js) => [...js.filter((j) => j.status !== "done"), ...newJobs.map((n) => n.job)]);
      setCollapsed(false);
      void pump();
    },
    [pump],
  );

  const uploadPhotos = useCallback(
    (files: File[], albumId?: string) => {
      if (!files.length) return;
      const newJobs = files.map((f) => ({
        job: { id: nextId.current++, name: f.name, dir: "", size: f.size, loaded: 0, status: "queued" as const, photos: { albumId } },
        file: f,
      }));
      queue.current.push(...newJobs);
      setJobs((js) => [...js.filter((j) => j.status !== "done"), ...newJobs.map((n) => n.job)]);
      setCollapsed(false);
      void pump();
    },
    [pump],
  );

  const active = jobs.filter((j) => j.status === "queued" || j.status === "uploading");
  const total = jobs.reduce((s, j) => s + j.size, 0);
  const loaded = jobs.reduce((s, j) => s + Math.min(j.loaded, j.size), 0);
  const pct = total ? Math.round((loaded / total) * 100) : 100;

  return (
    <UploadContext.Provider value={{ upload, uploadPhotos }}>
      {children}
      {jobs.length > 0 && (
        <div className="fixed right-3 bottom-[calc(env(safe-area-inset-bottom)+4.9rem)] left-3 z-40 mx-auto max-w-sm md:right-6 md:bottom-6 md:left-auto md:w-96">
          <div className="overflow-hidden rounded-3xl border border-line glass shadow-float">
            <div className="flex items-center gap-3 px-4 py-3">
              <CloudUpload className="size-5 text-accent" />
              <div className="min-w-0 flex-1">
                <div className="text-[14px] font-semibold">
                  {active.length ? t("files.uploading", { n: active.length }) : t("files.uploadDone")}
                </div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-2">
                  <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${pct}%` }} />
                </div>
              </div>
              <button className="rounded-lg p-1 text-muted hover:text-fg" onClick={() => setCollapsed((c) => !c)} aria-label="toggle">
                <ChevronDown className={cn("size-4 transition", collapsed && "rotate-180")} />
              </button>
              {!active.length && (
                <button className="rounded-lg p-1 text-muted hover:text-fg" onClick={() => setJobs([])} aria-label={t("common.close")}>
                  <X className="size-4" />
                </button>
              )}
            </div>
            {!collapsed && (
              <ul className="no-scrollbar max-h-56 overflow-y-auto border-t border-line px-2 py-1.5">
                {jobs.map((j) => (
                  <li key={j.id} className="flex items-center gap-2.5 rounded-xl px-2 py-1.5 text-[13px]">
                    {j.status === "done" ? (
                      <CheckCircle2 className="size-4 shrink-0 text-success" />
                    ) : j.status === "error" ? (
                      <XCircle className="size-4 shrink-0 text-danger" />
                    ) : (
                      <span className="size-4 shrink-0 rounded-full border-2 border-accent border-t-transparent animate-spin" />
                    )}
                    <span className="min-w-0 flex-1 truncate">{j.finalName ?? j.name}</span>
                    <span className="shrink-0 text-subtle">
                      {j.status === "error" ? <span className="text-danger">{j.error}</span> : (j.note ?? formatBytes(j.size, locale))}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </UploadContext.Provider>
  );
}
