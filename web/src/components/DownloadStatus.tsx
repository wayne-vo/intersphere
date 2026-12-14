import { createPortal } from "react-dom";
import { AlertCircle, Download, Loader2, Printer, Share, X } from "lucide-react";
import { dismissDownload, shareFiles, useDownloadState } from "@/lib/download";
import { useT } from "@/lib/i18n";
import { Button } from "./ui";

/** Small floating card for downloads that go through the iOS share sheet. Sits above viewers. */
export function DownloadStatus() {
  const { t } = useT();
  const s = useDownloadState();
  if (s.kind === "idle") return null;
  return createPortal(
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[80] flex justify-center px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
      <div className="pointer-events-auto flex w-full max-w-sm items-center gap-3 rounded-2xl border border-line bg-surface p-3 text-fg shadow-2xl" role="status">
        {s.kind === "loading" && (
          <>
            <Loader2 className="size-5 shrink-0 animate-spin text-accent" />
            <div className="min-w-0 flex-1 truncate text-sm">{t(s.purpose === "print" ? "print.preparing" : s.purpose === "share" ? "print.sharePreparing" : "download.loading")}</div>
          </>
        )}
        {s.kind === "ready" && (
          <>
            {s.purpose === "print" ? <Printer className="size-5 shrink-0 text-accent" /> : s.purpose === "share" ? <Share className="size-5 shrink-0 text-accent" /> : <Download className="size-5 shrink-0 text-accent" />}
            <div className="min-w-0 flex-1 truncate text-sm">{t(s.purpose === "print" ? "print.ready" : s.purpose === "share" ? "print.shareReady" : "download.ready")}</div>
            <Button size="sm" variant="primary" onClick={() => void shareFiles(s.files, s.purpose)}>
              {t(s.purpose === "print" ? "print.print" : s.purpose === "share" ? "print.share" : "download.save")}
            </Button>
          </>
        )}
        {s.kind === "error" && (
          <>
            <AlertCircle className="size-5 shrink-0 text-danger" />
            <div className="min-w-0 flex-1 text-sm">{t(s.purpose === "print" ? "print.failed" : s.purpose === "share" ? "print.shareFailed" : "download.failed")}</div>
          </>
        )}
        {s.kind !== "loading" && (
          <button onClick={dismissDownload} className="rounded-full p-1.5 text-muted hover:bg-surface-2" aria-label={t("common.close")}>
            <X className="size-4" />
          </button>
        )}
      </div>
    </div>,
    document.body,
  );
}
