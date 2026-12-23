import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Check, GalleryVerticalEnd, Heart, Minus, Play, Plus, RectangleHorizontal, Square } from "lucide-react";
import { LiveIcon } from "./LivePhoto";
import { usePhotoSelection } from "./Selection";
import { formatDuration, placeholderUrl, thumb, type Asset } from "@/lib/photos";
import { setPhotoGrid, useGridCols, usePhotoGrid } from "@/lib/photoGrid";
import { useT } from "@/lib/i18n";
import { useIsDesktop } from "@/components/files/FileCollection";
import { cn } from "@/components/ui";
import { useFastScroll } from "@/lib/scrollSpeed";

/** Assigned to an image that leaves the screen before it has loaded: WebKit then drops the request. */
const BLANK = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";

/** Wide layout for photo grids (same breakpoint as the rest of the desktop layout). */
function useWide() {
  return useIsDesktop();
}

/**
 * `eager`: number of leading tiles loaded at once with high priority (the ones on screen
 * when the page opens); the rest load lazily while scrolling.
 */
/**
 * Everything a photo grid needs to look the same everywhere: tiles per row, gap in px
 * (matches the gap classes), thumbnail size, square or original aspect, rounded corners.
 */
export function useTileLook() {
  const wide = useWide();
  const { cols } = useGridCols(wide);
  const { square } = usePhotoGrid();
  const vw = window.innerWidth;
  const sm = vw >= 640;
  const gap = cols > 5 ? (sm ? 4 : 2) : sm ? 6 : 4;
  // Big tiles get the larger preview so they stay sharp (Immich thumbnails are ~250 px).
  const tilePx = ((wide ? Math.min(vw - 320, 1840) : vw) / cols) * (window.devicePixelRatio || 1);
  const size: "thumbnail" | "preview" = tilePx > 520 ? "preview" : "thumbnail";
  return { wide, cols, gap, square, size, rounded: cols <= 10 };
}

/**
 * `eager`: number of leading tiles loaded at once with high priority (the ones on screen
 * when the page opens); the rest load lazily while scrolling.
 */
export function PhotoGrid({ assets, onOpen, className, eager = 0 }: { assets: Asset[]; onOpen: (index: number) => void; className?: string; eager?: number }) {
  const { cols, square, size, rounded } = useTileLook();
  return (
    <div
      className={cn("grid", cols > 5 ? "gap-0.5 sm:gap-1" : "gap-1 sm:gap-1.5", className)}
      style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
    >
      {assets.map((a, i) => (
        <Tile key={a.id} asset={a} eager={i < eager} square={square} size={size} rounded={rounded} onClick={() => onOpen(i)} />
      ))}
    </div>
  );
}

/**
 * `defer`: the tile belongs to the virtual timeline – it only asks for its thumbnail once
 * scrolling has calmed down, and cancels the request when it leaves the screen unfinished.
 */
export function Tile({
  asset,
  onClick,
  eager = false,
  defer = false,
  square,
  size,
  rounded,
}: {
  asset: Asset;
  onClick: () => void;
  eager?: boolean;
  defer?: boolean;
  square: boolean;
  size: "thumbnail" | "preview";
  rounded: boolean;
}) {
  const fast = useFastScroll();
  const [want, setWant] = useState(!defer || eager || !fast);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!want && !fast) setWant(true);
  }, [want, fast]);
  const blur = placeholderUrl(asset.thumbhash);
  // Selection (if the page offers it): tap while selecting, long press, ⌘/Strg/Shift-click, or the circle.
  const sel = usePhotoSelection();
  const picked = !!sel?.selected.has(asset.id);
  const press = useRef<{ timer: number; fired: boolean }>({ timer: 0, fired: false });
  const click = (e: React.MouseEvent) => {
    if (press.current.fired) {
      press.current.fired = false;
      return;
    }
    if (sel && (sel.active || e.metaKey || e.ctrlKey || e.shiftKey)) {
      e.preventDefault();
      sel.toggle(asset.id, asset.owner);
      return;
    }
    onClick();
  };
  const touch = sel
    ? {
        onTouchStart: () => {
          press.current.fired = false;
          press.current.timer = window.setTimeout(() => {
            press.current.fired = true;
            navigator.vibrate?.(10);
            sel.toggle(asset.id, asset.owner);
          }, 450);
        },
        onTouchMove: () => window.clearTimeout(press.current.timer),
        onTouchEnd: () => window.clearTimeout(press.current.timer),
      }
    : {};
  const imgRef = useCallback((el: HTMLImageElement | null) => {
    if (!el) return;
    // Cached thumbnails are complete before React attaches onLoad.
    if (el.complete && el.naturalWidth) setLoaded(true);
    return () => {
      if (!el.complete) el.src = BLANK;
    };
  }, []);
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={click}
      onKeyDown={(e) => e.key === "Enter" && onClick()}
      {...touch}
      className={cn(
        "group relative aspect-square cursor-pointer overflow-hidden bg-cover bg-center outline-none select-none [-webkit-touch-callout:none] focus-visible:ring-2 focus-visible:ring-accent",
        square ? "bg-surface-2" : "bg-transparent",
        rounded && "sm:rounded-lg",
      )}
      style={blur && !loaded && square ? { backgroundImage: `url(${blur})` } : undefined}
    >
      {want && (
        <img
          ref={imgRef}
          src={thumb(asset.id, size)}
          alt=""
          loading={eager || defer ? "eager" : "lazy"}
          fetchPriority={eager ? "high" : "auto"}
          decoding="async"
          draggable={false}
          onLoad={() => setLoaded(true)}
          className={cn(
            "absolute inset-0 size-full transition",
            square ? "object-cover group-hover:scale-[1.03]" : "object-contain",
            loaded ? "opacity-100 duration-150" : "opacity-0 duration-0",
          )}
        />
      )}
      {(asset.type === "VIDEO" || asset.live || asset.stack) && (
        <span className="absolute top-1 right-1 flex items-center gap-1 rounded-full bg-black/45 px-1.5 py-0.5 text-[10.5px] font-semibold text-white backdrop-blur">
          {asset.type === "VIDEO" && (
            <span className="flex items-center gap-0.5">
              <Play className="size-2.5 fill-white" />
              {formatDuration(asset.duration)}
            </span>
          )}
          {asset.live && <LiveIcon className="size-3" />}
          {asset.stack && (
            <span className="flex items-center gap-0.5">
              <GalleryVerticalEnd className="size-3" />
              {asset.stack.count}
            </span>
          )}
        </span>
      )}
      {asset.favorite && <Heart className="absolute bottom-1.5 left-1.5 size-3.5 fill-white text-white drop-shadow" />}
      {picked && <span className="pointer-events-none absolute inset-0 bg-white/25 ring-[3px] ring-accent ring-inset" />}
      {sel && (
        <button
          type="button"
          aria-label="select"
          onClick={(e) => {
            e.stopPropagation();
            sel.toggle(asset.id, asset.owner);
          }}
          className={cn(
            "absolute top-1.5 left-1.5 flex size-6 items-center justify-center rounded-full border-2 transition",
            picked ? "border-accent bg-accent text-white" : "border-white/90 bg-black/15 text-transparent shadow",
            sel.active || picked ? "opacity-100" : "opacity-0 group-hover:opacity-100 [@media(hover:none)]:hidden",
          )}
        >
          <Check className="size-3.5" strokeWidth={3} />
        </button>
      )}
    </div>
  );
}

export function GridSkeleton({ count = 12 }: { count?: number }) {
  const { cols } = useGridCols(useWide());
  return (
    <div className="grid gap-0.5 sm:gap-1" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="aspect-square animate-pulse bg-surface-2 sm:rounded-lg" />
      ))}
    </div>
  );
}

/**
 * Zoom the grid like a photo app: pinch on touch screens, pinch on the trackpad
 * (= Ctrl + wheel in browsers) or Ctrl/⌘ + mouse wheel.
 */
export function GridZoom({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const wide = useWide();
  const { cols, setCols } = useGridCols(wide);
  const latest = useRef({ cols, setCols });
  latest.current = { cols, setCols };

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let start = 0;
    let startCols = 0;
    let acc = 0;
    const dist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const onStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        start = dist(e.touches);
        startCols = latest.current.cols;
      }
    };
    const onMove = (e: TouchEvent) => {
      if (e.touches.length !== 2 || !start) return;
      e.preventDefault();
      // Spread fingers = bigger tiles = fewer columns.
      const scale = dist(e.touches) / start;
      latest.current.setCols(Math.round(startCols / scale));
    };
    const onEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) start = 0;
    };
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      acc += e.deltaY;
      if (Math.abs(acc) < 40) return;
      latest.current.setCols(latest.current.cols + (acc > 0 ? 1 : -1));
      acc = 0;
    };
    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onEnd);
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("wheel", onWheel);
    };
  }, []);

  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}

/** − slider + and the square/original toggle. */
export function GridSizeControl({ className }: { className?: string }) {
  const { t } = useT();
  const wide = useWide();
  const { cols, setCols, range } = useGridCols(wide);
  const { square } = usePhotoGrid();
  const btn = "rounded-lg p-1.5 text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-30";
  return (
    <div className={cn("flex items-center gap-1 rounded-xl border border-line bg-surface px-1 py-0.5", className)}>
      <button className={btn} onClick={() => setCols(cols + 1)} disabled={cols >= range.max} aria-label={t("photos.smaller")} title={t("photos.smaller")}>
        <Minus className="size-4" />
      </button>
      {wide && (
        <input
          type="range"
          min={range.min}
          max={range.max}
          // Right = bigger tiles = fewer columns.
          value={range.max + range.min - cols}
          onChange={(e) => setCols(range.max + range.min - Number(e.target.value))}
          className="w-28 accent-[var(--accent)]"
          aria-label={t("photos.tileSize")}
        />
      )}
      <button className={btn} onClick={() => setCols(cols - 1)} disabled={cols <= range.min} aria-label={t("photos.bigger")} title={t("photos.bigger")}>
        <Plus className="size-4" />
      </button>
      <span className="mx-0.5 h-5 w-px bg-line" />
      <button
        className={btn}
        onClick={() => setPhotoGrid({ square: !square })}
        aria-label={square ? t("photos.aspectOriginal") : t("photos.aspectSquare")}
        title={square ? t("photos.aspectOriginal") : t("photos.aspectSquare")}
      >
        {square ? <RectangleHorizontal className="size-4" /> : <Square className="size-4" />}
      </button>
    </div>
  );
}
