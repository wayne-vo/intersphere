import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, Pause, Play, Shuffle, X } from "lucide-react";
import { dateText } from "@/lib/intl";
import { useT } from "@/lib/i18n";
import { thumb, videoUrl, type Asset } from "@/lib/photos";
import { cn } from "@/components/ui";

const SPEEDS = [3, 5, 10];
const KEY = "intersphere.photos.slideshow";

function readSettings(): { seconds: number; shuffle: boolean } {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? "{}") as { seconds?: number; shuffle?: boolean };
    return { seconds: SPEEDS.includes(s.seconds ?? 0) ? s.seconds! : 5, shuffle: !!s.shuffle };
  } catch {
    return { seconds: 5, shuffle: false };
  }
}

/** Computers show the slideshow on the whole screen. Must be called right in the click (browsers insist). */
export function enterFullscreen() {
  if (window.matchMedia("(hover: hover)").matches && document.fullscreenEnabled && !document.fullscreenElement) void document.documentElement.requestFullscreen().catch(() => undefined);
}

/** Every index once, starting with `start`; the rest in order or shuffled. */
function playOrder(n: number, start: number, shuffle: boolean) {
  const rest = Array.from({ length: n - 1 }, (_, i) => (start + 1 + i) % n);
  if (shuffle)
    for (let i = rest.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [rest[i], rest[j]] = [rest[j], rest[i]];
    }
  return [start, ...rest];
}

/**
 * Plays photos one after the other with a soft crossfade, videos to their end, and starts over at the last one.
 * A photo's time only starts once it is on screen, so a slow connection never skips one. A tap or a mouse move
 * brings up the controls; the screen stays awake meanwhile. `onClose` gets the index shown last.
 */
export function Slideshow({ assets, start, onClose }: { assets: Asset[]; start: number; onClose: (index: number) => void }) {
  const { t, locale } = useT();
  const [settings, setSettings] = useState(readSettings);
  const [order, setOrder] = useState(() => playOrder(assets.length, start, settings.shuffle));
  const [pos, setPos] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [ready, setReady] = useState<string | null>(null);
  const [controls, setControls] = useState(true);
  const index = order[pos % order.length];
  const asset = assets[index];
  const upcoming = assets[order[(pos + 1) % order.length]];
  // The picture before stays underneath until the new one has faded in.
  const [below, setBelow] = useState<Asset | null>(null);

  const step = useCallback(
    (by: number) => {
      setBelow(asset);
      setPos((p) => (p + by + order.length) % order.length);
    },
    [asset, order.length],
  );
  const close = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    onClose(index);
  }, [onClose, index]);

  useEffect(() => {
    if (!playing || asset.type === "VIDEO" || ready !== asset.id) return;
    const h = window.setTimeout(() => step(1), settings.seconds * 1000);
    return () => window.clearTimeout(h);
  }, [playing, asset, ready, settings.seconds, step]);

  useEffect(() => {
    if (upcoming?.type === "IMAGE") new Image().src = thumb(upcoming.id, "preview");
  }, [upcoming]);

  const hide = useRef(0);
  const wake = useCallback(() => {
    setControls(true);
    window.clearTimeout(hide.current);
    hide.current = window.setTimeout(() => setControls(false), 3000);
  }, []);
  useEffect(() => {
    wake();
    return () => window.clearTimeout(hide.current);
  }, [wake]);

  // Before the viewer underneath, which listens to the same keys.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const act = { Escape: close, ArrowLeft: () => step(-1), ArrowRight: () => step(1), " ": () => setPlaying((p) => !p) }[e.key];
      if (!act) return;
      e.preventDefault();
      e.stopPropagation();
      act();
    };
    // Escape in full screen only leaves full screen, without a key event: that ends the slideshow too.
    const onFullscreen = () => !document.fullscreenElement && close();
    window.addEventListener("keydown", onKey, true);
    document.addEventListener("fullscreenchange", onFullscreen);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.removeEventListener("fullscreenchange", onFullscreen);
    };
  }, [close, step]);

  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    let gone = false;
    const ask = async () => {
      if (document.visibilityState !== "visible") return;
      const l = await navigator.wakeLock?.request("screen").catch(() => null);
      if (gone) void l?.release();
      else lock = l ?? null;
    };
    void ask();
    // The browser drops the lock when the app goes to the background.
    document.addEventListener("visibilitychange", ask);
    return () => {
      gone = true;
      document.removeEventListener("visibilitychange", ask);
      void lock?.release();
    };
  }, []);

  const change = (patch: Partial<typeof settings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      /* private mode */
    }
    if (patch.shuffle !== undefined) {
      setOrder(playOrder(assets.length, index, patch.shuffle));
      setPos(0);
    }
    wake();
  };

  const date = useMemo(() => dateText(new Date(asset.createdAt), locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }), [asset.createdAt, locale]);
  const round = "flex size-11 items-center justify-center rounded-full [&>svg]:size-5";
  const quiet = "bg-white/10 hover:bg-white/20";
  const layer = "absolute inset-0 size-full object-contain";

  return createPortal(
    <div
      className={cn("fixed inset-0 z-[65] bg-black text-white select-none", !controls && "cursor-none")}
      role="dialog"
      aria-modal="true"
      aria-label={t("slideshow.title")}
      // The viewer underneath reacts to swipes and taps of its children: keep them here.
      onTouchStart={(e) => e.stopPropagation()}
      onTouchEnd={(e) => e.stopPropagation()}
      onPointerMove={(e) => e.pointerType === "mouse" && wake()}
      onClick={(e) => {
        e.stopPropagation();
        if (controls) setControls(false);
        else wake();
      }}
    >
      {below && below.id !== asset.id && <img key={"b" + below.id} src={thumb(below.id, "preview")} alt="" className={cn(layer, "transition-opacity duration-700", ready === asset.id && "opacity-0")} />}
      {asset.type === "VIDEO" ? (
        <SlideVideo key={asset.id} asset={asset} playing={playing} className={layer} onReady={() => setReady(asset.id)} onEnded={() => step(1)} />
      ) : (
        <img
          key={asset.id}
          src={thumb(asset.id, "preview")}
          alt=""
          onLoad={() => setReady(asset.id)}
          onError={() => setReady(asset.id)}
          className={cn(layer, "transition-opacity duration-700", ready === asset.id ? "opacity-100" : "opacity-0")}
        />
      )}

      <div
        className={cn("absolute inset-0 transition-opacity duration-300 [&_button]:transition", controls ? "opacity-100" : "pointer-events-none opacity-0")}
      >
        <div className="absolute inset-x-0 top-0 flex items-center gap-3 px-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
          <button onClick={(e) => (e.stopPropagation(), close())} className={cn(round, "bg-black/50")} aria-label={t("common.close")}>
            <X />
          </button>
          <span className="rounded-full bg-black/50 px-3 py-1.5 text-[14px] font-semibold">{date}</span>
        </div>
        <div className="absolute inset-x-0 bottom-0 flex justify-center px-3 pb-[max(1rem,env(safe-area-inset-bottom))]" onClick={(e) => (e.stopPropagation(), wake())}>
          <div className="flex flex-wrap items-center justify-center gap-2 rounded-3xl bg-[#16181f] p-2">
            <button onClick={() => step(-1)} className={cn(round, quiet)} aria-label="previous">
              <ChevronLeft />
            </button>
            <button onClick={() => setPlaying((p) => !p)} className={cn(round, "bg-white text-black hover:bg-white/85")} aria-label={t(playing ? "slideshow.pause" : "slideshow.play")}>
              {playing ? <Pause className="fill-current" /> : <Play className="fill-current" />}
            </button>
            <button onClick={() => step(1)} className={cn(round, quiet)} aria-label="next">
              <ChevronRight />
            </button>
            <button
              onClick={() => change({ shuffle: !settings.shuffle })}
              className={cn(round, settings.shuffle ? "bg-accent" : quiet)}
              aria-label={t("slideshow.shuffle")}
              aria-pressed={settings.shuffle}
              title={t("slideshow.shuffle")}
            >
              <Shuffle />
            </button>
            <button
              onClick={() => change({ seconds: SPEEDS[(SPEEDS.indexOf(settings.seconds) + 1) % SPEEDS.length] })}
              className="h-11 min-w-20 rounded-full bg-white/10 px-3 text-[14px] font-semibold tabular-nums hover:bg-white/20"
              aria-label={t("slideshow.interval")}
              title={t("slideshow.interval")}
            >
              {t("slideshow.seconds", { n: settings.seconds })}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function SlideVideo({ asset, playing, className, onReady, onEnded }: { asset: Asset; playing: boolean; className: string; onReady: () => void; onEnded: () => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  // A video this browser cannot play: its poster stays for a moment, then it goes on.
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!failed || !playing) return;
    const h = window.setTimeout(onEnded, 3000);
    return () => window.clearTimeout(h);
  }, [failed, playing, onEnded]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!playing) return el.pause();
    el.play().catch((err: DOMException) => {
      if (err.name !== "NotAllowedError") return;
      // Sound needs a tap in some browsers; the slideshow goes on without.
      el.muted = true;
      void el.play().catch(() => undefined);
    });
  }, [playing]);
  return <video ref={ref} src={videoUrl(asset.id)} poster={thumb(asset.id, "preview")} playsInline onLoadedData={onReady} onEnded={onEnded} onError={() => (onReady(), setFailed(true))} className={className} />;
}
