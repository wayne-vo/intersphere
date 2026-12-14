import { useState } from "react";
import { Printer } from "lucide-react";
import { printFile, type PrintKind } from "@/lib/print";
import { isIOS, shareToPrint } from "@/lib/download";
import { useT } from "@/lib/i18n";
import { cn } from "./ui";

/** Prints a file through the system dialog; shows progress while PDF pages are prepared. */
export function PrintButton({ url, kind, title, className, label }: { url: string; kind: PrintKind; title?: string; className?: string; label?: boolean }) {
  const { t } = useT();
  const [progress, setProgress] = useState<string | null>(null);
  return (
    <button
      type="button"
      disabled={progress !== null}
      onClick={async (e) => {
        e.stopPropagation();
        // iPhone/iPad: the print dialog only opens from the share sheet ("Drucken").
        if (isIOS() && typeof navigator.share === "function") return shareToPrint({ url, name: title });
        setProgress("");
        try {
          await printFile(url, kind, { title, onProgress: (d, n) => setProgress(n > 1 ? `${d}/${n}` : "") });
        } catch {
          alert(t("print.failed"));
        } finally {
          setProgress(null);
        }
      }}
      className={cn("inline-flex items-center gap-1.5 disabled:opacity-60", className)}
      aria-label={t("print.print")}
      title={t("print.print")}
    >
      {progress !== null ? <span className="size-5 animate-spin rounded-full border-2 border-current border-t-transparent" /> : <Printer className="size-5" />}
      {progress ? <span className="text-[12px] tabular-nums">{progress}</span> : label ? <span>{t("print.print")}</span> : null}
    </button>
  );
}
