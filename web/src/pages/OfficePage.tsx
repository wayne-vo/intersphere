import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ExternalLink } from "lucide-react";
import { api, useMe } from "@/lib/api";
import { parentOf, type FileEntry } from "@/lib/files";
import { errorMessage, useT } from "@/lib/i18n";
import { Button, Notice, Spinner } from "@/components/ui";

interface DocEditor {
  destroyEditor: () => void;
}
declare global {
  interface Window {
    DocsAPI?: { DocEditor: new (id: string, config: object) => DocEditor };
  }
}

const scripts = new Map<string, Promise<void>>();
function loadApi(base: string) {
  const src = `${base}/web-apps/apps/api/documents/api.js`;
  if (!scripts.has(src)) {
    scripts.set(
      src,
      new Promise((resolve, reject) => {
        const el = document.createElement("script");
        el.src = src;
        el.async = true;
        el.onload = () => resolve();
        el.onerror = () => {
          scripts.delete(src);
          reject(new Error("script"));
        };
        document.head.appendChild(el);
      }),
    );
  }
  return scripts.get(src)!;
}

export function OfficePage() {
  const { t } = useT();
  const { services } = useMe();
  const [params] = useSearchParams();
  const path = params.get("path") ?? "";
  const navigate = useNavigate();
  const qc = useQueryClient();
  const holder = useRef<HTMLDivElement>(null);
  const [scriptError, setScriptError] = useState(false);
  const mobile = typeof window !== "undefined" && window.innerWidth < 768;
  const dark = document.documentElement.classList.contains("dark");

  const cfg = useQuery({
    queryKey: ["office", "config", path, mobile, dark],
    queryFn: () =>
      api<{ docServerUrl: string; config: Record<string, unknown>; entry: FileEntry; canEdit: boolean }>(
        `/office/config?path=${encodeURIComponent(path)}&mobile=${mobile ? 1 : 0}&dark=${dark ? 1 : 0}`,
      ),
    enabled: !!path,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });

  useEffect(() => {
    if (!cfg.data) return;
    let editor: DocEditor | null = null;
    let cancelled = false;
    loadApi(cfg.data.docServerUrl)
      .then(() => {
        if (cancelled || !window.DocsAPI || !holder.current) return;
        holder.current.innerHTML = '<div id="intersphere-office-editor"></div>';
        editor = new window.DocsAPI.DocEditor("intersphere-office-editor", { ...cfg.data.config, width: "100%", height: "100%" });
      })
      .catch(() => !cancelled && setScriptError(true));
    return () => {
      cancelled = true;
      try {
        editor?.destroyEditor();
      } catch {
        /* ignore */
      }
    };
  }, [cfg.data]);

  const close = () => {
    // The Document Server saves a few seconds after the editor closes; refresh the folder then.
    const dir = parentOf(path);
    setTimeout(() => void qc.invalidateQueries({ queryKey: ["files", "folder", dir] }), 12000);
    void qc.invalidateQueries({ queryKey: ["files", "folder", dir] });
    if (window.history.length > 1) navigate(-1);
    else navigate("/files");
  };

  const name = path.split("/").pop();
  const ncLink = cfg.data?.entry.fileId && services.nextcloud.url ? `${services.nextcloud.url}/f/${cfg.data.entry.fileId}` : null;

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-bg">
      <header className="flex items-center gap-2 border-b border-line bg-surface px-2 pt-safe">
        <div className="flex h-12 w-full items-center gap-2">
          <button onClick={close} className="flex items-center gap-0.5 rounded-lg px-2 py-1.5 text-[15px] font-semibold text-accent hover:bg-surface-2">
            <ChevronLeft className="size-5" />
            {t("common.back")}
          </button>
          <div className="min-w-0 flex-1 truncate text-center text-[14.5px] font-semibold">{name}</div>
          {ncLink ? (
            <a href={ncLink} target="_blank" rel="noreferrer" className="rounded-lg p-2 text-muted hover:bg-surface-2 hover:text-fg" title={t("soon.openIn", { service: "Nextcloud" })}>
              <ExternalLink className="size-4" />
            </a>
          ) : (
            <span className="w-8" />
          )}
        </div>
      </header>
      <div className="relative min-h-0 flex-1">
        {cfg.isLoading && (
          <div className="absolute inset-0 flex items-center justify-center">
            <Spinner />
          </div>
        )}
        {(cfg.isError || scriptError) && (
          <div className="mx-auto max-w-md space-y-4 p-6">
            <Notice tone="danger">
              {scriptError
                ? t("office.scriptError")
                : (cfg.error as { code?: string })?.code === "not_configured"
                  ? t("office.notConfigured")
                  : (cfg.error as { code?: string })?.code === "public_url_missing"
                    ? t("office.publicUrlMissing")
                    : errorMessage(t, cfg.error)}
            </Notice>
            {ncLink && (
              <a href={ncLink} target="_blank" rel="noreferrer">
                <Button icon={<ExternalLink className="size-4" />}>{t("soon.openIn", { service: "Nextcloud" })}</Button>
              </a>
            )}
          </div>
        )}
        <div ref={holder} className="absolute inset-0 [&>div]:size-full [&_iframe]:block" />
      </div>
    </div>
  );
}
