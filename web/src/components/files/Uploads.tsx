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
}

interface Ctx {
  upload: (files: File[], dir: string, drive?: string) => void;
}

const UploadContext = createContext<Ctx>({ upload: () => undefined });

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
    xhr.setRequestHeader("x-nexdesk", "1");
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

  const active = jobs.filter((j) => j.status === "queued" || j.status === "uploading");
  const total = jobs.reduce((s, j) => s + j.size, 0);
  const loaded = jobs.reduce((s, j) => s + Math.min(j.loaded, j.size), 0);
  const pct = total ? Math.round((loaded / total) * 100) : 100;

  return (
    <UploadContext.Provider value={{ upload }}>
      {children}
      {jobs.length > 0 && (
        <div className="fixed right-3 bottom-[calc(env(safe-area-inset-bottom)+6.2rem)] left-3 z-40 mx-auto max-w-sm md:right-6 md:bottom-6 md:left-auto md:w-96">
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
                      {j.status === "error" ? <span className="text-danger">{j.error}</span> : formatBytes(j.size, locale)}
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
