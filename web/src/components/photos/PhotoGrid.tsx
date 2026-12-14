import { useState } from "react";
import { Heart, Play } from "lucide-react";
import { formatDuration, thumb, type Asset } from "@/lib/photos";
import { cn } from "@/components/ui";

export function PhotoGrid({ assets, onOpen, className }: { assets: Asset[]; onOpen: (index: number) => void; className?: string }) {
  return (
    <div className={cn("grid grid-cols-3 gap-0.5 sm:grid-cols-4 sm:gap-1 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-8", className)}>
      {assets.map((a, i) => (
        <Tile key={a.id} asset={a} onClick={() => onOpen(i)} />
      ))}
    </div>
  );
}

function Tile({ asset, onClick }: { asset: Asset; onClick: () => void }) {
  const [loaded, setLoaded] = useState(false);
  return (
    <button onClick={onClick} className="group relative aspect-square overflow-hidden bg-surface-2 sm:rounded-lg">
      <img
        src={thumb(asset.id)}
        alt=""
        loading="lazy"
        decoding="async"
        onLoad={() => setLoaded(true)}
        className={cn("absolute inset-0 size-full object-cover transition duration-300 group-hover:scale-[1.03]", loaded ? "opacity-100" : "opacity-0")}
      />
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
