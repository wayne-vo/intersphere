import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AppWindow, ChevronLeft, ChevronRight, Code2, Download, ExternalLink, Eye, Globe, Info, Link2, SlidersHorizontal, Star, X } from "lucide-react";
import { canOpenAsCode, downloadUrl, fileKind, isHtml, OFFICE_KINDS, previewUrl, type FileEntry, type OpenAs } from "@/lib/files";
import { formatBytes, formatShortDateTime } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { download } from "@/lib/download";
import { PdfView } from "@/components/PdfView";
import { Zoomable, zoomBlocksSwipe } from "@/components/Zoomable";
import { Button, Spinner, cn } from "@/components/ui";
import { PrintButton } from "@/components/PrintButton";
import { printKindOf } from "@/lib/print";
import { confirmLeave } from "@/lib/unsaved";
import { FileTile } from "./FileThumb";
import { isEditableImage, isEditorOpen } from "@/lib/editSave";

const TextEditor = lazy(() => import("./TextEditor"));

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

/** "Open with": the ways a file can be shown or handed on. Shared by the item menu and the viewer. */
export interface OpenWithOption {
  key: string;
  label: string;
  icon: ReactNode;
  /** Shows the file in the viewer this way. */
  as?: OpenAs;
  /** Opens it outside the viewer (Euro-Office, Nextcloud, download). */
  run?: () => void;
}

export function openWithOptions(
  e: FileEntry,
  t: ReturnType<typeof useT>["t"],
  extra: { onOpenOffice?: (e: FileEntry) => void; officeEnabled?: boolean; nextcloudUrl?: string },
): OpenWithOption[] {
  const kind = fileKind(e);
  const out: OpenWithOption[] = [];
  // Text and Markdown already open in the code editor: no separate "viewer" entry for them.
  const viewable = isViewable(e) && kind !== "text" && kind !== "markdown";
  if (viewable) out.push({ key: "default", label: t("openWith.viewer"), icon: <Eye />, as: "default" });
  if (isHtml(e)) out.push({ key: "web", label: t("openWith.web"), icon: <Globe />, as: "web" });
  if (canOpenAsCode(e)) out.push({ key: "code", label: t("openWith.code"), icon: <Code2 />, as: "code" });
  if (!e.drive && OFFICE_KINDS.includes(kind) && extra.officeEnabled && extra.onOpenOffice)
    out.push({ key: "office", label: t("openWith.office"), icon: <AppWindow />, run: () => extra.onOpenOffice!(e) });
  if (!e.drive && e.fileId && extra.nextcloudUrl)
    out.push({
      key: "nextcloud",
      label: t("openWith.nextcloud"),
      icon: <ExternalLink />,
      run: () => window.open(`${extra.nextcloudUrl}/f/${e.fileId}`, "_blank", "noopener"),
    });
  out.push({ key: "download", label: t("files.download"), icon: <Download />, run: () => download({ url: downloadUrl(e.path, false, e.drive), name: e.name }) });
  return out;
}

/** Files the viewer can show itself. Everything else is opened another way. */
export function isViewable(e: FileEntry) {
  return ["image", "video", "audio", "pdf", "text", "markdown"].includes(fileKind(e));
}

export function Viewer({
  items,
  index,
  onIndex,
  onClose: close,
  actions,
  openAs = "default",
  officeEnabled,
}: {
  items: FileEntry[];
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
  actions: ViewerActions;
  /** How to show the file the viewer was opened on ("Open with"). Other files show their usual way. */
  openAs?: OpenAs;
  officeEnabled?: boolean;
}) {
  const { t, locale } = useT();
  const entry = items[index];
  const [chrome, setChrome] = useState(true);
  // "Open with" choice, remembered for the file it was made on only.
  const [mode, setMode] = useState<{ path: string; as: OpenAs } | null>(() => (entry && openAs !== "default" ? { path: entry.path, as: openAs } : null));
  const [openWith, setOpenWith] = useState(false);
  const touch = useRef<{ x: number; y: number } | null>(null);

  // The text editor may hold unsaved changes: ask before leaving the file.
  const onClose = useCallback(() => confirmLeave(t("textEditor.discard")) && close(), [close, t]);
  const prev = useCallback(() => index > 0 && confirmLeave(t("textEditor.discard")) && onIndex(index - 1), [index, onIndex, t]);
  const next = useCallback(() => index < items.length - 1 && confirmLeave(t("textEditor.discard")) && onIndex(index + 1), [index, items.length, onIndex, t]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isEditorOpen()) return;
      if (openWith) {
        if (e.key === "Escape") setOpenWith(false);
        return;
      }
      // Keys typed in the editor (arrows, Escape for its search bar) belong to the editor.
      const target = e.target as HTMLElement | null;
      if (target?.closest?.(".cm-editor, input, textarea")) return;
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
  }, [onClose, prev, next, openWith]);

  if (!entry) return null;
  const as: OpenAs = mode?.path === entry.path ? mode.as : "default";
  const kind = as === "default" ? fileKind(entry) : "text";
  const swipeable = kind === "image" || kind === "video" || kind === "audio";
  const withOptions = openWithOptions(entry, t, { onOpenOffice: actions.onOpenOffice, officeEnabled, nextcloudUrl: actions.nextcloudUrl });
  const chooseOpenWith = (o: OpenWithOption) => {
    setOpenWith(false);
    if (o.run) return o.run();
    if (o.as && o.as !== as && confirmLeave(t("textEditor.discard"))) setMode({ path: entry.path, as: o.as });
  };
  const btn = "rounded-full p-2 hover:bg-white/10";
  // The phone tool bar floats over pictures; under videos and documents it takes its own row (never covers video controls).
  const floating = kind === "image" || kind === "audio";

  const tools = (
    <>
      {withOptions.length > 1 && (
        <button onClick={() => setOpenWith(true)} className={btn} aria-label={t("openWith.title")} title={t("openWith.title")}>
          <AppWindow className="size-5" />
        </button>
      )}
      {actions.onFavorite && !entry.drive && (
        <button onClick={() => actions.onFavorite!(entry)} className={btn} aria-label={t("files.favorite")}>
          <Star className={cn("size-5", entry.favorite && "fill-amber-400 text-amber-400")} />
        </button>
      )}
      {actions.onEdit && isEditableImage(entry) && (
        <button onClick={() => actions.onEdit!(entry)} className={btn} aria-label={t("editor.edit")} title={t("editor.edit")}>
          <SlidersHorizontal className="size-5" />
        </button>
      )}
      {actions.onShare && !entry.drive && (
        <button onClick={() => actions.onShare!(entry)} className={btn} aria-label={t("share.link")} title={t("share.link")}>
          <Link2 className="size-5" />
        </button>
      )}
      <PrintButton url={downloadUrl(entry.path, true, entry.drive)} kind={printKindOf(kind) ?? undefined} title={entry.name} className={btn} />
      <button onClick={() => download({ url: downloadUrl(entry.path, false, entry.drive), name: entry.name })} className={btn} aria-label={t("files.download")}>
        <Download className="size-5" />
      </button>
      {actions.onDetails && (
        <button onClick={() => actions.onDetails!(entry)} className={cn(btn, "hidden sm:block")} aria-label={t("files.details")}>
          <Info className="size-5" />
        </button>
      )}
    </>
  );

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
      {/* Top bar: close, name and info. On phones the tools sit in their own bar at the bottom. */}
      <div
        className={cn(
          "absolute inset-x-0 top-0 z-10 flex items-center gap-2 bg-gradient-to-b from-black/80 to-transparent px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-6 transition-opacity",
          !chrome && "pointer-events-none opacity-0",
        )}
      >
        <button onClick={onClose} className="shrink-0 rounded-full bg-white/10 p-2 hover:bg-white/20 md:bg-transparent md:hover:bg-white/10" aria-label={t("common.close")}>
          <X className="size-6" />
        </button>
        <div className="min-w-0 flex-1">
          <FileName name={entry.name} />
          <div className="truncate text-[12px] text-white/60">
            {formatBytes(entry.size, locale)} · {formatShortDateTime(entry.mtime, locale)}
          </div>
        </div>
        {items.length > 1 && (
          <div className="shrink-0 rounded-full bg-white/10 px-2.5 py-1 text-[12px] font-medium tabular-nums text-white/85">
            {index + 1} / {items.length}
          </div>
        )}
        <div className="hidden items-center gap-1 md:flex">{tools}</div>
      </div>

      {/* Content */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center" onClick={() => swipeable && setChrome((c) => !c)}>
        <Content
          key={`${entry.path}:${entry.etag}:${as}`}
          entry={entry}
          as={as}
          actions={actions}
          onTap={() => setChrome((c) => !c)}
          onCode={canOpenAsCode(entry) ? () => setMode({ path: entry.path, as: "code" }) : undefined}
        />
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

      {/* Bottom tool bar (phones). Floats over pictures, takes its own row under videos and documents. */}
      <div
        className={cn(
          "z-10 flex shrink-0 items-center justify-around px-4 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] transition-opacity md:hidden [&>button]:p-2.5",
          floating ? "absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent pt-6" : "border-t border-white/10 bg-black",
          !chrome && floating && "pointer-events-none opacity-0",
        )}
      >
        {tools}
      </div>

      {openWith && (
        <div className="absolute inset-0 z-20 flex items-end justify-center bg-black/60 md:items-start md:justify-end md:p-3 md:pt-16" onClick={() => setOpenWith(false)}>
          <div
            role="menu"
            aria-label={t("openWith.title")}
            className="w-full overflow-hidden rounded-t-3xl border border-white/10 bg-neutral-900 pb-[env(safe-area-inset-bottom)] shadow-2xl md:w-64 md:rounded-2xl md:pb-0"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 pt-3 pb-2 text-[12px] font-semibold tracking-wide text-white/50 uppercase">{t("openWith.title")}</div>
            {withOptions.map((o) => {
              const current = o.as === as || (as === "default" && o.as === "code" && (fileKind(entry) === "text" || fileKind(entry) === "markdown"));
              return (
                <button
                  key={o.key}
                  role="menuitem"
                  onClick={() => chooseOpenWith(o)}
                  className="flex h-12 w-full items-center gap-3 border-t border-white/10 px-4 text-left text-[15px] hover:bg-white/10 [&>svg]:size-[18px] [&>svg]:text-white/60"
                >
                  {o.icon}
                  <span className="flex-1">{o.label}</span>
                  {current && <span className="size-2 rounded-full bg-accent" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}

function Content({
  entry,
  as,
  actions,
  onTap,
  onCode,
}: {
  entry: FileEntry;
  as: OpenAs;
  actions: ViewerActions;
  onTap: () => void;
  onCode?: () => void;
}) {
  const { t } = useT();
  const kind = fileKind(entry);

  if (as !== "default")
    return (
      <Suspense fallback={<Spinner className="text-white/60" />}>
        <TextEditor entry={entry} initialView={as === "web" ? "preview" : "code"} />
      </Suspense>
    );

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
  if (kind === "text" || kind === "markdown")
    return (
      <Suspense fallback={<Spinner className="text-white/60" />}>
        <TextEditor entry={entry} />
      </Suspense>
    );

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
        {onCode && (
          <Button icon={<Code2 className="size-4" />} onClick={onCode}>
            {t("openWith.code")}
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

/** File name on one line, shortened in the middle so the end and the extension stay visible. */
function FileName({ name }: { name: string }) {
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 && name.length - dot <= 8 ? name.slice(dot) : "";
  const stem = ext ? name.slice(0, dot) : name;
  const keep = Math.min(6, Math.max(0, stem.length - 6));
  const head = stem.slice(0, stem.length - keep);
  const tail = stem.slice(stem.length - keep) + ext;
  return (
    <div className="flex min-w-0 text-[15px] font-semibold" title={name}>
      <span className="min-w-0 truncate">{head}</span>
      <span className="shrink-0 whitespace-pre">{tail}</span>
    </div>
  );
}
