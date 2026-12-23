import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Camera, ChevronLeft, ChevronRight, CirclePlay, Download, ExternalLink, Heart, Info, MapPin, SlidersHorizontal, Users, X } from "lucide-react";
import { api, useMe } from "@/lib/api";
import { formatBytes } from "@/lib/format";
import { errorMessage, useT } from "@/lib/i18n";
import { download } from "@/lib/download";
import { original, thumb, useAssetInfo, useIsMine, usePhotoUsers, videoUrl, type Asset, type AssetInfo } from "@/lib/photos";
import { ImageEditor } from "@/components/editor";
import { isEditorOpen, photoSources, savePhoto } from "@/lib/editSave";
import { LivePhoto } from "./LivePhoto";
import { usePhotoSelection } from "./Selection";
import { IntelBar, IntelLayer, IntelSheet, hasTextSelection, usePhotoIntel, type PhotoIntel } from "./PhotoIntel";
import { DetailsActions, EditDetailsDialog } from "./EditDetails";
import { dateText } from "@/lib/intl";
import { Slideshow, enterFullscreen } from "./Slideshow";
import { StackStrip } from "./StackStrip";
import { Spinner, cn } from "@/components/ui";
import { Zoomable, zoomBlocksSwipe } from "@/components/Zoomable";

/** `tools` replaces editing and favourite where they make no sense (trash): only these, download and info are offered. */
export function PhotoViewer({
  assets,
  index,
  onIndex,
  onClose,
  tools: ownTools,
}: {
  assets: Asset[];
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
  tools?: (asset: Asset) => React.ReactNode;
}) {
  const { t, locale } = useT();
  const { services } = useMe();
  const qc = useQueryClient();
  const top = assets[index];
  // A photo picked from the stack below; it belongs to the photo it was opened from.
  const [picked, setPicked] = useState<{ of: string; asset: Asset } | null>(null);
  const asset = picked && picked.of === top?.id ? picked.asset : top;
  const [slideshow, setSlideshow] = useState(false);
  const [chrome, setChrome] = useState(true);
  const [showInfo, setShowInfo] = useState(false);
  const [fav, setFav] = useState<Record<string, boolean>>({});
  const [editing, setEditing] = useState<AssetInfo | null>(null);
  const [openingEditor, setOpeningEditor] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [details, setDetails] = useState<string | null>(null);
  const isMine = useIsMine();
  const people = usePhotoUsers().data;
  const intel = usePhotoIntel(asset);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const info = useAssetInfo(showInfo ? asset?.id : null);
  // The info panel next to the grid shows the photo viewed last.
  const setFocus = usePhotoSelection()?.setFocus;
  useEffect(() => {
    if (asset?.id) setFocus?.(asset.id);
  }, [asset?.id, setFocus]);

  const leaveIntel = useRef<() => boolean>(null);
  leaveIntel.current = () => (intel.busy ? (intel.leave(), true) : false);
  const prev = useCallback(() => index > 0 && onIndex(index - 1), [index, onIndex]);
  const next = useCallback(() => index < assets.length - 1 && onIndex(index + 1), [index, assets.length, onIndex]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A dialog on top of the photo (editing its details, …) has the keyboard.
      if (isEditorOpen() || document.querySelectorAll("[role=dialog]").length > 1) return;
      if (e.key === "Escape") {
        // First closes what lies over the photo (text, cut-out), then the photo.
        if (leaveIntel.current?.()) return;
        onClose();
      } else if (e.key === "ArrowLeft") prev();
      else if (e.key === "ArrowRight") next();
    };
    // Capture phase: runs before the dialog's own Escape handler has closed it.
    window.addEventListener("keydown", onKey, true);
    const o = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = o;
    };
  }, [onClose, prev, next]);

  // Preload neighbours.
  useEffect(() => {
    for (const n of [assets[index - 1], assets[index + 1]]) if (n && n.type === "IMAGE") new Image().src = thumb(n.id, "preview");
  }, [assets, index]);

  if (!asset) return null;
  const mine = isMine(asset.owner);
  const ownerName = mine ? null : people?.users.find((u) => u.id === asset.owner)?.name;
  const isFav = fav[asset.id] ?? asset.favorite;

  async function toggleFav() {
    const value = !isFav;
    setFav((f) => ({ ...f, [asset.id]: value }));
    try {
      await api("/photos/favorite", { method: "PUT", body: { ids: [asset.id], favorite: value } });
      void qc.invalidateQueries({ queryKey: ["photos"] });
    } catch {
      setFav((f) => ({ ...f, [asset.id]: !value }));
    }
  }

  // Wall-clock time where the photo was taken, written as if it were UTC – so it is shown as UTC, too.
  const date = new Date(asset.createdAt);
  const btn = "rounded-full p-2 hover:bg-white/10";

  const tools = (
    <>
      {ownTools?.(asset)}
      {!ownTools && asset.type === "IMAGE" && mine && (
        <button onClick={() => void openEditor()} disabled={openingEditor} className={btn} aria-label={t("editor.edit")} title={t("editor.edit")}>
          {openingEditor ? <Spinner className="size-5" /> : <SlidersHorizontal className="size-5" />}
        </button>
      )}
      {!ownTools && mine && (
        <button onClick={toggleFav} className={btn} aria-label={t("files.favorite")}>
          <Heart className={cn("size-5", isFav && "fill-rose-500 text-rose-500")} />
        </button>
      )}
      {assets.length > 1 && (
        <button onClick={() => (enterFullscreen(), setSlideshow(true))} className={btn} aria-label={t("slideshow.title")} title={t("slideshow.title")}>
          <CirclePlay className="size-5" />
        </button>
      )}
      <button onClick={() => download({ url: original(asset.id) })} className={btn} aria-label={t("files.download")}>
        <Download className="size-5" />
      </button>
      <button onClick={() => setShowInfo((s) => !s)} className={cn(btn, showInfo && "bg-white/15")} aria-label={t("files.details")}>
        <Info className="size-5" />
      </button>
    </>
  );

  async function openEditor() {
    setOpeningEditor(true);
    try {
      const info = await api<AssetInfo>(`/photos/assets/${asset.id}`);
      setEditing({ ...info, favorite: isFav });
    } catch (err) {
      alert(errorMessage(t, err));
    } finally {
      setOpeningEditor(false);
    }
  }

  const viewer = createPortal(
    <div
      className="fixed inset-0 z-[60] flex bg-black text-white"
      role="dialog"
      aria-modal="true"
      onTouchStart={(e) => (touch.current = zoomBlocksSwipe() || e.touches.length > 1 ? null : { x: e.touches[0].clientX, y: e.touches[0].clientY })}
      onTouchEnd={(e) => {
        const s = touch.current;
        touch.current = null;
        if (!s || zoomBlocksSwipe() || hasTextSelection()) return;
        const dx = e.changedTouches[0].clientX - s.x;
        const dy = e.changedTouches[0].clientY - s.y;
        if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) (dx < 0 ? next : prev)();
        else if (dy > 120 && Math.abs(dy) > Math.abs(dx) * 1.5) onClose();
        else if (dy < -100 && Math.abs(dy) > Math.abs(dx) * 1.5) setShowInfo(true);
      }}
    >
      <div className="relative flex min-w-0 flex-1 flex-col">
        {/* Top bar: close, date and position. On phones the tools sit in their own bar at the bottom. */}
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
            <div className="truncate text-[15px] font-semibold">{dateText(date, locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}</div>
            <div className="truncate text-[12px] text-white/60">
              {dateText(date, locale, { hour: "2-digit", minute: "2-digit", timeZone: "UTC" })}
              {ownerName && ` · ${t("photos.from", { name: ownerName })}`}
            </div>
          </div>
          {assets.length > 1 && (
            <div className="shrink-0 rounded-full bg-white/10 px-2.5 py-1 text-[12px] font-medium tabular-nums text-white/85">
              {(index + 1).toLocaleString(locale)} / {assets.length.toLocaleString(locale)}
            </div>
          )}
          <div className="hidden items-center gap-1 md:flex">{tools}</div>
        </div>

        <div className="relative flex min-h-0 flex-1 items-center justify-center" onClick={() => setChrome((c) => !c)}>
          {asset.type === "VIDEO" ? (
            <video key={asset.id} src={videoUrl(asset.id)} poster={thumb(asset.id, "preview")} controls autoPlay playsInline className="max-h-full max-w-full" onClick={(e) => e.stopPropagation()} />
          ) : (
            <Photo key={asset.id} id={asset.id} live={asset.live} chrome={chrome} intel={intel} onTap={() => (intel.busy ? intel.leave() : setChrome((c) => !c))} />
          )}
          {index > 0 && (
            <button
              onClick={(e) => (e.stopPropagation(), prev())}
              className={cn("absolute left-3 hidden rounded-full bg-white/10 p-2.5 backdrop-blur hover:bg-white/20 md:block", !chrome && "opacity-0")}
              aria-label="previous"
            >
              <ChevronLeft className="size-6" />
            </button>
          )}
          {index < assets.length - 1 && (
            <button
              onClick={(e) => (e.stopPropagation(), next())}
              className={cn("absolute right-3 hidden rounded-full bg-white/10 p-2.5 backdrop-blur hover:bg-white/20 md:block", !chrome && "opacity-0")}
              aria-label="next"
            >
              <ChevronRight className="size-6" />
            </button>
          )}
          <IntelBar intel={intel} visible={chrome} aboveTools={!top.stack} />
        </div>

        {top.stack && <StackStrip id={top.stack.id} current={asset.id} hidden={!chrome} onPick={(a) => setPicked({ of: top.id, asset: a })} />}

        {/* Bottom tool bar (phones). Floats over photos, takes its own row under videos so it never covers their controls. */}
        <div
          className={cn(
            "z-10 flex shrink-0 items-center justify-around px-4 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] transition-opacity md:hidden [&>button]:p-2.5",
            asset.type === "VIDEO" ? "border-t border-white/10 bg-black" : "absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent pt-6",
            !chrome && asset.type !== "VIDEO" && "pointer-events-none opacity-0",
          )}
        >
          {tools}
        </div>
      </div>

      {showInfo && (
        <aside className="absolute inset-x-0 bottom-0 z-20 max-h-[60vh] overflow-y-auto rounded-t-[28px] bg-[#16181f] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] md:static md:max-h-none md:w-[340px] md:rounded-none md:border-l md:border-white/10">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-display text-lg font-bold">{t("photos.info")}</h2>
            <button onClick={() => setShowInfo(false)} className="rounded-full p-1.5 text-white/60 hover:bg-white/10" aria-label={t("common.close")}>
              <X className="size-5" />
            </button>
          </div>
          {info.isLoading ? (
            <Spinner className="text-white/60" />
          ) : info.data ? (
            <div className="space-y-4 text-[14px]">
              {info.data.description && <p className="text-white/80">{info.data.description}</p>}
              <InfoRow icon={<Info className="size-4" />} title={info.data.fileName}>
                {[info.data.width && info.data.height ? `${info.data.width} × ${info.data.height}` : null, info.data.size ? formatBytes(info.data.size, locale) : null]
                  .filter(Boolean)
                  .join(" · ")}
              </InfoRow>
              {info.data.camera && (
                <InfoRow icon={<Camera className="size-4" />} title={info.data.camera}>
                  {[info.data.lens, info.data.exposure].filter(Boolean).join(" · ")}
                </InfoRow>
              )}
              {info.data.place && <InfoRow icon={<MapPin className="size-4" />} title={info.data.place} />}
              {info.data.people.length > 0 && <InfoRow icon={<Users className="size-4" />} title={info.data.people.map((p) => p.name).join(", ")} />}
              <DetailsActions dark id={asset.id} onEdit={mine ? () => setDetails(asset.id) : undefined} />
              {services.immich.url && (
                <a href={`${services.immich.url}/photos/${asset.id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[var(--svc-immich)]">
                  <ExternalLink className="size-4" /> {t("soon.openIn", { service: "Immich" })}
                </a>
              )}
            </div>
          ) : null}
        </aside>
      )}
      {slideshow && (
        <Slideshow
          assets={assets}
          start={index}
          onClose={(i) => {
            setSlideshow(false);
            onIndex(i);
          }}
        />
      )}
      {notice && (
        <div className="pointer-events-none absolute inset-x-0 bottom-[calc(max(0.5rem,env(safe-area-inset-bottom))+4rem)] z-30 md:bottom-[max(1.5rem,env(safe-area-inset-bottom))] flex justify-center">
          <div className="rounded-full bg-white/15 px-4 py-2 text-[13.5px] font-medium backdrop-blur">{notice}</div>
        </div>
      )}
      {editing && (
        <ImageEditor
          urls={photoSources(editing)}
          name={editing.fileName}
          mime={editing.mime ?? "image/jpeg"}
          options={[
            { key: "replace", label: t("editor.save.photoReplace"), hint: t("editor.save.photoReplaceHint") },
            { key: "copy", label: t("editor.save.photoCopy"), hint: t("editor.save.photoCopyHint") },
          ]}
          onClose={() => setEditing(null)}
          onSave={async (key, file) => {
            try {
              await savePhoto(editing, file, key === "replace");
            } catch (err) {
              throw new Error(errorMessage(t, err));
            }
            void qc.invalidateQueries({ queryKey: ["photos"] });
            if (key === "replace") onClose();
            else {
              setNotice(t("editor.savedPhoto"));
              setTimeout(() => setNotice(null), 3000);
            }
          }}
        />
      )}
    </div>,
    document.body,
  );
  return (
    <>
      {viewer}
      {/* Outside the viewer's element: its swipe handlers would otherwise get the dialog's touches. */}
      <IntelSheet intel={intel} />
      {details && <EditDetailsDialog ids={[details]} onClose={() => setDetails(null)} />}
    </>
  );
}

function Photo({ id, live, chrome, intel, onTap }: { id: string; live?: string; chrome: boolean; intel: PhotoIntel; onTap: () => void }) {
  const picture = useRef<HTMLImageElement>(null);
  const [loaded, setLoaded] = useState(false);
  const [sharp, setSharp] = useState(false);
  const [sharpOk, setSharpOk] = useState(false);
  const zoomable = (video?: React.ReactNode) => (
    <Zoomable onTap={onTap} onZoomChange={(s) => s > 1.6 && setSharp(true)}>
      {/* Small thumbnail first (usually cached from the grid), sharp preview on top. */}
      <img src={thumb(id)} alt="" className={cn("absolute max-h-full max-w-full object-contain blur-sm", loaded && "hidden")} draggable={false} />
      <img
        ref={picture}
        src={thumb(id, "preview")}
        alt=""
        onLoad={() => setLoaded(true)}
        className={cn("relative max-h-full max-w-full object-contain transition-opacity select-none", loaded ? "opacity-100" : "opacity-0")}
        draggable={false}
      />
      {/* Zoomed in: full resolution (Immich "fullsize", converted to a web format). Older Immich versions lack it – then the preview stays. */}
      {sharp && (
        <img
          src={thumb(id, "fullsize")}
          alt=""
          onLoad={() => setSharpOk(true)}
          className={cn("absolute max-h-full max-w-full object-contain select-none", !sharpOk && "invisible")}
          draggable={false}
        />
      )}
      {loaded && <IntelLayer intel={intel} image={picture} />}
      {video}
    </Zoomable>
  );
  if (!live) return zoomable();
  return (
    <LivePhoto video={live} picture={picture} chrome={chrome}>
      {zoomable}
    </LivePhoto>
  );
}

function InfoRow({ icon, title, children }: { icon: React.ReactNode; title: string; children?: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <span className="mt-0.5 text-white/50">{icon}</span>
      <div className="min-w-0">
        <div className="break-words font-medium">{title}</div>
        {children && <div className="text-[12.5px] text-white/55">{children}</div>}
      </div>
    </div>
  );
}
