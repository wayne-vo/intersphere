import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Download, ExternalLink, Info, Link2, SlidersHorizontal, Star, X } from "lucide-react";
import { downloadUrl, fileKind, OFFICE_KINDS, previewUrl, type FileEntry } from "@/lib/files";
import { formatBytes } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { download } from "@/lib/download";
import { PdfView } from "@/components/PdfView";
import { Zoomable, zoomBlocksSwipe } from "@/components/Zoomable";
import { Button, Spinner, cn } from "@/components/ui";
import { PrintButton } from "@/components/PrintButton";
import { printKindOf } from "@/lib/print";
import { FileTile } from "./FileThumb";
import { isEditableImage, isEditorOpen } from "@/lib/editSave";

export interface ViewerActions {
  onShare?: (e: FileEntry) => void;
  onFavorite?: (e: FileEntry) => void;
  onDetails?: (e: FileEntry) => void;
  /** Opens an office document (editor or Nextcloud). */
  onOpenOffice?: (e: FileEntry) => void;
  /** Opens the image editor. */
  onEdit?: (e: FileEntry) => void;
  nextcloudUrl?: string;
}

/** Files the viewer can show itself. Everything else is opened another way. */
export function isViewable(e: FileEntry) {
  return ["image", "video", "audio", "pdf", "text", "markdown"].includes(fileKind(e));
}

export function Viewer({
  items,
  index,
  onIndex,
  onClose,
  actions,
}: {
  items: FileEntry[];
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
  actions: ViewerActions;
}) {
  const { t, locale } = useT();
  const entry = items[index];
  const [chrome, setChrome] = useState(true);
  const touch = useRef<{ x: number; y: number } | null>(null);

  const prev = useCallback(() => index > 0 && onIndex(index - 1), [index, onIndex]);
  const next = useCallback(() => index < items.length - 1 && onIndex(index + 1), [index, items.length, onIndex]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isEditorOpen()) return;
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowLeft") prev();
      else if (e.key === "ArrowRight") next();
    };
    document.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose, prev, next]);

  if (!entry) return null;
  const kind = fileKind(entry);
  const swipeable = kind === "image" || kind === "video" || kind === "audio";

  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex flex-col bg-black text-white"
      role="dialog"
      aria-modal="true"
      aria-label={entry.name}
      onTouchStart={(e) => {
        if (!swipeable || zoomBlocksSwipe() || e.touches.length > 1) return void (touch.current = null);
        touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      }}
      onTouchEnd={(e) => {
        const s = touch.current;
        touch.current = null;
        if (!s || zoomBlocksSwipe()) return;
        const dx = e.changedTouches[0].clientX - s.x;
        const dy = e.changedTouches[0].clientY - s.y;
        if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) (dx < 0 ? next : prev)();
        else if (dy > 120 && Math.abs(dy) > Math.abs(dx) * 1.5) onClose();
      }}
    >
      {/* Top bar */}
      <div
        className={cn(
          "absolute inset-x-0 top-0 z-10 flex items-center gap-2 bg-gradient-to-b from-black/80 to-transparent px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-6 transition-opacity",
          !chrome && "pointer-events-none opacity-0",
        )}
      >
        <button onClick={onClose} className="rounded-full p-2 hover:bg-white/10" aria-label={t("common.close")}>
          <X className="size-6" />
        </button>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[15px] font-semibold">{entry.name}</div>
          <div className="text-[12px] text-white/60">
            {formatBytes(entry.size, locale)} · {new Date(entry.mtime).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" })}
            {items.length > 1 && ` · ${index + 1}/${items.length}`}
          </div>
        </div>
        {actions.onFavorite && !entry.drive && (
          <button onClick={() => actions.onFavorite!(entry)} className="rounded-full p-2 hover:bg-white/10" aria-label={t("files.favorite")}>
            <Star className={cn("size-5", entry.favorite && "fill-amber-400 text-amber-400")} />
          </button>
        )}
        {actions.onEdit && isEditableImage(entry) && (
          <button onClick={() => actions.onEdit!(entry)} className="rounded-full p-2 hover:bg-white/10" aria-label={t("editor.edit")} title={t("editor.edit")}>
            <SlidersHorizontal className="size-5" />
          </button>
        )}
        {actions.onShare && !entry.drive && (
          <button onClick={() => actions.onShare!(entry)} className="rounded-full p-2 hover:bg-white/10" aria-label={t("share.link")} title={t("share.link")}>
            <Link2 className="size-5" />
          </button>
        )}
        <PrintButton url={downloadUrl(entry.path, true, entry.drive)} kind={printKindOf(kind) ?? undefined} title={entry.name} className="rounded-full p-2 hover:bg-white/10" />
        <button onClick={() => download({ url: downloadUrl(entry.path, false, entry.drive), name: entry.name })} className="rounded-full p-2 hover:bg-white/10" aria-label={t("files.download")}>
          <Download className="size-5" />
        </button>
        {actions.onDetails && (
          <button onClick={() => actions.onDetails!(entry)} className="hidden rounded-full p-2 hover:bg-white/10 sm:block" aria-label={t("files.details")}>
            <Info className="size-5" />
          </button>
        )}
      </div>

      {/* Content */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center" onClick={() => swipeable && setChrome((c) => !c)}>
        <Content key={`${entry.path}:${entry.etag}`} entry={entry} actions={actions} onTap={() => setChrome((c) => !c)} />
        {items.length > 1 && swipeable && (
          <>
            {index > 0 && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  prev();
                }}
                className={cn("absolute left-3 hidden rounded-full bg-white/10 p-2.5 backdrop-blur hover:bg-white/20 md:block", !chrome && "opacity-0")}
                aria-label="previous"
              >
                <ChevronLeft className="size-6" />
              </button>
            )}
            {index < items.length - 1 && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  next();
                }}
                className={cn("absolute right-3 hidden rounded-full bg-white/10 p-2.5 backdrop-blur hover:bg-white/20 md:block", !chrome && "opacity-0")}
                aria-label="next"
              >
                <ChevronRight className="size-6" />
              </button>
            )}
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}

function Content({ entry, actions, onTap }: { entry: FileEntry; actions: ViewerActions; onTap: () => void }) {
  const { t } = useT();
  const kind = fileKind(entry);

  if (kind === "image") return <ImageView entry={entry} onTap={onTap} />;
  if (kind === "video")
    return <video src={downloadUrl(entry.path, true, entry.drive)} controls playsInline autoPlay className="max-h-full max-w-full" onClick={(e) => e.stopPropagation()} />;
  if (kind === "audio")
    return (
      <div className="w-full max-w-md px-6" onClick={(e) => e.stopPropagation()}>
        <FileTile entry={entry} className="mb-6 rounded-3xl" />
        <audio src={downloadUrl(entry.path, true, entry.drive)} controls autoPlay className="w-full" />
      </div>
    );
  if (kind === "pdf")
    return <PdfView url={downloadUrl(entry.path, true, entry.drive)} className="absolute inset-0" scrollClassName="pt-20 pb-[env(safe-area-inset-bottom)]" />;
  if (kind === "text" || kind === "markdown") return <TextView entry={entry} />;

  // Office documents and everything else.
  const office = OFFICE_KINDS.includes(kind);
  return (
    <div className="flex w-full max-w-sm flex-col items-center gap-5 px-6 text-center">
      <FileTile entry={entry} className="max-w-[220px] rounded-3xl" />
      <p className="text-[14px] text-white/70">{office ? t("files.officeHint") : t("files.noPreview")}</p>
      <div className="flex flex-wrap justify-center gap-2">
        {office && !entry.drive && actions.onOpenOffice && (
          <Button variant="primary" icon={<ExternalLink className="size-4" />} onClick={() => actions.onOpenOffice!(entry)}>
            {t("common.open")}
          </Button>
        )}
        <Button icon={<Download className="size-4" />} onClick={() => download({ url: downloadUrl(entry.path, false, entry.drive), name: entry.name })}>
          {t("files.download")}
        </Button>
      </div>
    </div>
  );
}

/** Formats every browser shows directly – only these switch to the original when zooming in. */
const WEB_IMAGES = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif", "image/svg+xml"];

function ImageView({ entry, onTap }: { entry: FileEntry; onTap: () => void }) {
  // Large server-side preview first (fast, converts HEIC etc.), the original as fallback.
  const preview = entry.hasPreview ? previewUrl(entry, 2048, false) : null;
  const original = `${downloadUrl(entry.path, true, entry.drive)}&v=${encodeURIComponent(entry.etag)}`;
  const [src, setSrc] = useState(preview ?? original);
  const [loaded, setLoaded] = useState(false);
  const [sharp, setSharp] = useState(false);
  // Zoomed in on a preview: load the full-resolution original on top (once).
  const wantSharp = sharp && src !== original && WEB_IMAGES.includes(entry.mime);
  return (
    <Zoomable onTap={onTap} onZoomChange={(s) => s > 1.6 && setSharp(true)}>
      {!loaded && <Spinner className="absolute text-white/60" />}
      {wantSharp && <SharpLayer src={original} />}
      <img
        src={src}
        alt={entry.name}
        onLoad={() => setLoaded(true)}
        onError={() => src !== original && setSrc(original)}
        className={cn("max-h-full max-w-full object-contain transition-opacity select-none", loaded ? "opacity-100" : "opacity-0")}
        draggable={false}
      />
    </Zoomable>
  );
}

/** Full-resolution image laid exactly over the preview; it only shows once loaded. */
function SharpLayer({ src }: { src: string }) {
  const [ok, setOk] = useState(false);
  return (
    <img
      src={src}
      alt=""
      onLoad={() => setOk(true)}
      className={cn("absolute max-h-full max-w-full object-contain select-none", !ok && "invisible")}
      draggable={false}
    />
  );
}

function TextView({ entry }: { entry: FileEntry }) {
  const { t } = useT();
  const tooBig = entry.size > 2 * 1024 * 1024;
  const q = useQuery({
    queryKey: ["files", "text", entry.drive ?? "", entry.path, entry.etag],
    queryFn: async () => {
      const r = await fetch(downloadUrl(entry.path, true, entry.drive));
      if (!r.ok) throw new Error(String(r.status));
      return r.text();
    },
    enabled: !tooBig,
  });
  if (tooBig) return <p className="text-white/70">{t("files.tooBigToShow")}</p>;
  if (q.isLoading) return <Spinner className="text-white/60" />;
  if (q.isError) return <p className="text-white/70">{t("error.generic")}</p>;
  return (
    <div className="absolute inset-0 overflow-auto bg-[#0d1117] pt-20 pb-[max(1rem,env(safe-area-inset-bottom))]">
      <pre className="mx-auto max-w-4xl px-4 font-mono text-[13px] leading-relaxed whitespace-pre-wrap text-[#e6edf3] sm:px-6">{q.data}</pre>
    </div>
  );
}
