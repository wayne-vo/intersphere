import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useT } from "@/lib/i18n";
import { videoUrl } from "@/lib/photos";
import { cn } from "@/components/ui";

/** Concentric circles, the usual sign for a picture with a moment of video. */
export function LiveIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className={className} aria-hidden>
      <circle cx="12" cy="12" r="2.5" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="6" />
      <circle cx="12" cy="12" r="10" strokeDasharray="1.5 2.6" />
    </svg>
  );
}

const HOLD_MS = 350;

/**
 * A Live Photo in the viewer: press and hold the picture, or tap "LIVE", to play its video over it. The video is
 * only fetched then. `children` draws the picture and puts the video into its zoomable content, so both zoom together.
 */
export function LivePhoto({
  video,
  picture,
  chrome,
  children,
}: {
  video: string;
  /** The picture on screen; the video takes exactly its size. */
  picture: RefObject<HTMLImageElement | null>;
  chrome: boolean;
  children: (video: ReactNode) => ReactNode;
}) {
  const { t } = useT();
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [visible, setVisible] = useState(false);
  const [failed, setFailed] = useState(false);
  const hold = useRef<{ timer: number; x: number; y: number }>({ timer: 0, x: 0, y: 0 });
  useEffect(() => () => window.clearTimeout(hold.current.timer), []);

  const play = () => {
    const el = picture.current;
    if (!el?.clientWidth || size || failed) return;
    setSize({ width: el.clientWidth, height: el.clientHeight });
  };
  const stop = () => {
    setSize(null);
    setVisible(false);
  };

  const start = (el: HTMLVideoElement | null) => {
    if (!el) return;
    // With sound where the browser allows it (a long press does not count as a tap everywhere).
    el.play().catch((err: DOMException) => {
      if (err.name !== "NotAllowedError") return;
      el.muted = true;
      void el.play().catch(() => undefined);
    });
  };

  return (
    <div
      className="contents"
      onTouchStart={(e) => {
        window.clearTimeout(hold.current.timer);
        if (e.touches.length > 1) return;
        hold.current = { timer: window.setTimeout(play, HOLD_MS), x: e.touches[0].clientX, y: e.touches[0].clientY };
      }}
      onTouchMove={(e) => {
        if (Math.hypot(e.touches[0].clientX - hold.current.x, e.touches[0].clientY - hold.current.y) > 10) window.clearTimeout(hold.current.timer);
      }}
      onTouchEnd={() => window.clearTimeout(hold.current.timer)}
      onTouchCancel={() => window.clearTimeout(hold.current.timer)}
      onContextMenu={(e) => window.matchMedia("(hover: none)").matches && e.preventDefault()}
    >
      {children(
        size && (
          <video
            ref={start}
            src={videoUrl(video)}
            playsInline
            style={size}
            onPlaying={() => setVisible(true)}
            onEnded={stop}
            onError={() => (stop(), setFailed(true))}
            className={cn("absolute max-w-none object-cover transition-opacity duration-200", visible ? "opacity-100" : "opacity-0")}
          />
        ),
      )}
      <button
        onClick={(e) => (e.stopPropagation(), play())}
        disabled={failed}
        aria-label={t("photos.live")}
        title={t(failed ? "photos.liveFailed" : "photos.live")}
        className={cn(
          "absolute top-[calc(max(0.75rem,env(safe-area-inset-top))+3.5rem)] left-4 z-10 flex items-center gap-1.5 rounded-full bg-black/50 py-1.5 pr-3 pl-2 text-[12px] font-bold tracking-wide transition-opacity hover:bg-black/70",
          !chrome && "pointer-events-none opacity-0",
        )}
      >
        <LiveIcon className={cn("size-4", size && "animate-pulse")} />
        {failed ? <span className="font-medium tracking-normal">{t("photos.liveFailed")}</span> : "LIVE"}
      </button>
    </div>
  );
}
