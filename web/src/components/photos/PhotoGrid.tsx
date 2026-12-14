import { useCallback, useEffect, useState } from "react";
import { Heart, Play } from "lucide-react";
import { formatDuration, placeholderUrl, thumb, type Asset } from "@/lib/photos";
import { cn } from "@/components/ui";
import { useFastScroll } from "@/lib/scrollSpeed";

/** Assigned to an image that leaves the screen before it has loaded: WebKit then drops the request. */
const BLANK = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";

/**
 * `eager`: number of leading tiles loaded at once with high priority (the ones on screen
 * when the page opens); the rest load lazily while scrolling.
 */
export function PhotoGrid({ assets, onOpen, className, eager = 0 }: { assets: Asset[]; onOpen: (index: number) => void; className?: string; eager?: number }) {
  return (
    <div className={cn("grid grid-cols-3 gap-0.5 sm:grid-cols-4 sm:gap-1 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-8", className)}>
      {assets.map((a, i) => (
        <Tile key={a.id} asset={a} eager={i < eager} onClick={() => onOpen(i)} />
      ))}
    </div>
  );
}

/**
 * `defer`: the tile belongs to the virtual timeline – it only asks for its thumbnail once
 * scrolling has calmed down, and cancels the request when it leaves the screen unfinished.
 */
export function Tile({ asset, onClick, eager = false, defer = false }: { asset: Asset; onClick: () => void; eager?: boolean; defer?: boolean }) {
  const fast = useFastScroll();
  const [want, setWant] = useState(!defer || eager || !fast);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!want && !fast) setWant(true);
  }, [want, fast]);
  const blur = placeholderUrl(asset.thumbhash);
  const imgRef = useCallback((el: HTMLImageElement | null) => {
    if (!el) return;
    // Cached thumbnails are complete before React attaches onLoad.
    if (el.complete && el.naturalWidth) setLoaded(true);
    return () => {
      if (!el.complete) el.src = BLANK;
    };
  }, []);
  return (
    <button
      onClick={onClick}
      className="group relative aspect-square overflow-hidden bg-surface-2 bg-cover bg-center sm:rounded-lg"
      style={blur && !loaded ? { backgroundImage: `url(${blur})` } : undefined}
    >
      {want && (
        <img
          ref={imgRef}
          src={thumb(asset.id)}
          alt=""
          loading={eager || defer ? "eager" : "lazy"}
          fetchPriority={eager ? "high" : "auto"}
          decoding="async"
          draggable={false}
          onLoad={() => setLoaded(true)}
          className={cn(
            "absolute inset-0 size-full object-cover transition group-hover:scale-[1.03]",
            loaded ? "opacity-100 duration-150" : "opacity-0 duration-0",
          )}
        />
      )}
      {asset.type === "VIDEO" && (
        <span className="absolute top-1 right-1 flex items-center gap-0.5 rounded-full bg-black/45 px-1.5 py-0.5 text-[10.5px] font-semibold text-white backdrop-blur">
          <Play className="size-2.5 fill-white" />
          {formatDuration(asset.duration)}
        </span>
      )}
      {asset.favorite && <Heart className="absolute bottom-1.5 left-1.5 size-3.5 fill-white text-white drop-shadow" />}
    </button>
  );
}

export function GridSkeleton({ count = 12 }: { count?: number }) {
  return (
    <div className="grid grid-cols-3 gap-0.5 sm:grid-cols-4 sm:gap-1 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-8">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="aspect-square animate-pulse bg-surface-2 sm:rounded-lg" />
      ))}
    </div>
  );
}
