import { useState } from "react";
import { Printer, Share } from "lucide-react";
import { printFile, type PrintKind } from "@/lib/print";
import { isIOS, shareFile } from "@/lib/download";
import { useT } from "@/lib/i18n";
import { cn } from "./ui";

/** iPhone/iPad: no print dialog outside the share sheet – there the button is "Share" and opens it (Print, Save, Send …). */
export function useShareInsteadOfPrint() {
  return isIOS() && typeof navigator.share === "function";
}

/**
 * Desktop: prints a file through the system dialog and shows progress while PDF pages are prepared.
 * iPhone/iPad: the iOS share icon, which hands the file to the share sheet (it has "Print" too).
 * `kind` may be missing on iOS: every file can be shared, only some can be printed.
 */
export function PrintButton({ url, kind, title, className, label }: { url: string; kind?: PrintKind; title?: string; className?: string; label?: boolean }) {
  const { t } = useT();
  const [progress, setProgress] = useState<string | null>(null);
  const share = useShareInsteadOfPrint();
  if (!share && !kind) return null;
  const text = t(share ? "print.share" : "print.print");
  return (
    <button
      type="button"
      disabled={progress !== null}
      onClick={async (e) => {
        e.stopPropagation();
        if (share) return shareFile({ url, name: title });
        setProgress("");
        try {
          await printFile(url, kind!, { title, onProgress: (d, n) => setProgress(n > 1 ? `${d}/${n}` : "") });
        } catch {
          alert(t("print.failed"));
        } finally {
          setProgress(null);
        }
      }}
      className={cn("inline-flex items-center gap-1.5 disabled:opacity-60", className)}
      aria-label={text}
      title={text}
    >
      {progress !== null ? (
        <span className="size-5 animate-spin rounded-full border-2 border-current border-t-transparent" />
      ) : share ? (
        <Share className="size-5" />
      ) : (
        <Printer className="size-5" />
      )}
      {progress ? <span className="text-[12px] tabular-nums">{progress}</span> : label ? <span>{text}</span> : null}
    </button>
  );
}
