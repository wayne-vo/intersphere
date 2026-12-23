import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { Download, Pause, Play, RotateCcw, SlidersHorizontal, X } from "lucide-react";
import { api } from "@/lib/api";
import { drawFilm, type FilmTexts } from "@/lib/film/draw";
import { LiveMedia } from "@/lib/film/media";
import { planFilm, type Box, type Film } from "@/lib/film/plan";
import { useFilmSettings } from "@/lib/film/settings";
import { defaultSong, isOwnSong } from "@/lib/film/songs";
import { loadSong, Player, releaseSound, unlockSound } from "@/lib/film/sound";
import { useT } from "@/lib/i18n";
import { formatDuration, thumb, type Asset } from "@/lib/photos";
import { useWakeLock } from "@/lib/wakeLock";
import { Spinner, cn } from "@/components/ui";
import { FilmOptions } from "./FilmOptions";
import { SaveFilm } from "./SaveFilm";

/** Sharp enough for photos of 1440 pixels, and phones still draw it 60 times a second. */
const MAX_CANVAS = 1920;

/**
 * A review as a film with music. The song is the clock: when a picture is not there in time, the music waits.
 * `unlockSound()` must have been called in the click that opens it.
 */
export function FilmPlayer({ id, pool, title: ownTitle, subtitle, onClose }: { id: string; pool: Asset[]; title: string; subtitle: string; onClose: () => void }) {
  const { t } = useT();
  const { settings, song, ready: known, change, isOut, leaveOut } = useFilmSettings(id);
  const title = settings.title ?? ownTitle;

  // An own song that is gone or cannot be read: the film plays with one of ours.
  const [broken, setBroken] = useState<string | null>(null);
  const music = broken === song.id ? defaultSong(settings.mood, id) : song;
  const loaded = useQuery({ enabled: known, queryKey: ["film", "song", music.id], queryFn: () => loadSong(music), staleTime: Infinity, gcTime: 0, retry: false });
  useEffect(() => {
    if (loaded.isError && isOwnSong(music.id)) setBroken(music.id);
  }, [loaded.isError, music.id]);
  const ids = useMemo(() => pool.filter((a) => a.type === "IMAGE").map((a) => a.id), [pool]);
  const faces = useQuery({
    queryKey: ["photos", "faces", ids],
    queryFn: () => api<Record<string, Box>>("/photos/reviews/faces", { body: { ids: ids.slice(0, 100) } }),
    staleTime: Infinity,
    retry: false,
  });

  const [wide, setWide] = useState(() => window.innerWidth >= window.innerHeight);
  const chosen = useMemo(() => pool.filter((a) => !isOut(a.id)), [pool, isOut]);
  const plan = useCallback(
    (wide: boolean): Film | null =>
      loaded.data && chosen.length && !faces.isLoading
        ? planFilm({
            pool: chosen,
            faces: faces.data ?? {},
            mood: settings.mood,
            length: settings.length,
            beats: loaded.data.beats,
            songLength: loaded.data.buffer.duration,
            rises: !!music.rises,
            wide,
          })
        : null,
    [loaded.data, chosen, faces.isLoading, faces.data, settings.mood, settings.length, music.rises],
  );
  const film = useMemo(() => plan(wide), [plan, wide]);
  const texts = useMemo((): FilmTexts => ({ title, subtitle, credit: music.credit ? [t("film.musicBy"), music.credit] : [] }), [title, subtitle, music.credit, t]);

  const [playing, setPlaying] = useState(true);
  const [waiting, setWaiting] = useState(true);
  const [ended, setEnded] = useState(false);
  const [sheet, setSheet] = useState<"options" | "save" | null>(null);
  const [controls, setControls] = useState(false);
  const running = playing && !sheet;
  useWakeLock(running || sheet === "save");

  const canvas = useRef<HTMLCanvasElement>(null);
  const bar = useRef<HTMLInputElement>(null);
  const clock = useRef<HTMLSpanElement>(null);
  const player = useRef<Player>(null);
  player.current ??= new Player();
  const at = useRef(0);

  // Changed film: from the beginning, so that the change can be seen. Turning the phone goes on where it was.
  useEffect(() => {
    at.current = 0;
    setEnded(false);
  }, [plan]);

  const media = useRef<LiveMedia | null>(null);
  useEffect(
    () => () => {
      media.current?.close();
      media.current = null;
    },
    [],
  );

  useEffect(() => {
    if (!film || !loaded.data) return;
    if (media.current) media.current.setFilm(film);
    else media.current = new LiveMedia(film);
    const m = media.current;
    const p = player.current!;
    const { buffer } = loaded.data;
    const c = canvas.current!.getContext("2d", { alpha: false })!;
    let handle = 0;
    let starting = false;
    let stopped = false;
    let lastWait = false;
    const frame = () => {
      handle = requestAnimationFrame(frame);
      if (p.playing) at.current = p.time();
      if (at.current >= film.duration) {
        at.current = film.duration;
        p.pause();
        setPlaying(false);
        setEnded(true);
        setControls(true);
      }
      const ready = m.update(at.current, p.playing);
      if (ready !== !lastWait) {
        lastWait = !ready;
        setWaiting(!ready);
      }
      if (!ready) p.pause();
      else if (running && !p.playing && !starting && at.current < film.duration) {
        starting = true;
        void p.play(film, buffer, at.current).then((ok) => {
          starting = false;
          if (stopped) p.pause();
          else if (!ok) {
            // The browser wants a tap for the sound.
            setPlaying(false);
            setControls(true);
          }
        });
      }
      // The very first moment is black: standing still, the title says more.
      if (ready) drawFilm(c, film, running || at.current ? at.current : 2, texts, m.picture);
      if (bar.current && document.activeElement !== bar.current) bar.current.value = String(at.current);
      if (clock.current) clock.current.textContent = formatDuration(at.current) || "0:00";
    };
    handle = requestAnimationFrame(frame);
    setWaiting(false);
    return () => {
      stopped = true;
      cancelAnimationFrame(handle);
      if (p.playing) at.current = p.time();
      p.pause();
    };
  }, [film, loaded.data, texts, running]);

  useEffect(() => {
    const fit = () => {
      const el = canvas.current;
      if (!el) return;
      const { innerWidth: w, innerHeight: h } = window;
      const k = Math.min(window.devicePixelRatio || 1, MAX_CANVAS / Math.max(w, h));
      el.width = Math.round(w * k);
      el.height = Math.round(h * k);
      setWide(w >= h);
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  const close = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    releaseSound();
    onClose();
  }, [onClose]);

  const hide = useRef(0);
  const wake = useCallback(() => {
    setControls(true);
    window.clearTimeout(hide.current);
    hide.current = window.setTimeout(() => setControls(false), 3000);
  }, []);
  useEffect(() => () => window.clearTimeout(hide.current), []);
  const shown = controls || !playing;

  const seek = useCallback((to: number) => {
    player.current!.pause();
    at.current = Math.max(0, to);
    setEnded(false);
  }, []);
  const toggle = useCallback(() => {
    unlockSound();
    if (ended) seek(0);
    setPlaying((x) => !x);
    wake();
  }, [ended, seek, wake]);

  useEffect(() => {
    if (sheet) return;
    const onKey = (e: KeyboardEvent) => {
      const act = { Escape: close, " ": toggle, ArrowLeft: () => seek(at.current - 5), ArrowRight: () => seek(Math.min(at.current + 5, (film?.duration ?? 5) - 0.1)) }[e.key];
      if (!act) return;
      e.preventDefault();
      e.stopPropagation();
      act();
    };
    // Escape in full screen only leaves full screen, without a key event.
    const onFullscreen = () => !document.fullscreenElement && close();
    window.addEventListener("keydown", onKey, true);
    document.addEventListener("fullscreenchange", onFullscreen);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.removeEventListener("fullscreenchange", onFullscreen);
    };
  }, [sheet, close, toggle, seek, film]);

  // Another app in front: the pictures would stand still while the music goes on.
  useEffect(() => {
    const onHide = () => document.hidden && setPlaying(false);
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, []);

  const round = "flex size-11 shrink-0 items-center justify-center rounded-full transition [&>svg]:size-5";
  const failed = loaded.isError && !isOwnSong(music.id);
  return (
    <>
      {createPortal(
        <div
          className={cn("fixed inset-0 z-[65] bg-black text-white select-none", !shown && "cursor-none")}
          role="dialog"
          aria-modal="true"
          aria-label={title || t("film.title")}
          onPointerMove={(e) => e.pointerType === "mouse" && wake()}
          onClick={() => (shown && playing ? setControls(false) : wake())}
        >
          {!film && pool[0] && <img src={thumb(pool[0].id, "preview")} alt="" className="absolute inset-0 size-full object-cover opacity-40" />}
          <canvas ref={canvas} className={cn("absolute inset-0 size-full", !film && "opacity-0")} />
          {failed ? (
            <div className="absolute inset-0 flex items-center justify-center px-8 text-center text-[15px]">{t("film.failed")}</div>
          ) : (
            (!film || waiting) && (
              <div className="absolute inset-0 flex items-center justify-center">
                <Spinner className="size-8" />
              </div>
            )
          )}

          <div className={cn("absolute inset-0 transition-opacity duration-300", shown ? "opacity-100" : "pointer-events-none opacity-0")}>
            <div className="absolute inset-x-0 top-0 flex items-center gap-3 px-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
              <button onClick={(e) => (e.stopPropagation(), close())} className={cn(round, "bg-black/50")} aria-label={t("common.close")}>
                <X />
              </button>
              <span className="min-w-0 truncate rounded-full bg-black/50 px-3 py-1.5 text-[13.5px] font-medium">♪ {music.title}</span>
            </div>
            <div className="absolute inset-x-0 bottom-0 flex justify-center px-3 pb-[max(1rem,env(safe-area-inset-bottom))]" onClick={(e) => (e.stopPropagation(), wake())}>
              <div className="w-full max-w-xl rounded-3xl bg-[#16181f] p-2.5">
                <div className="flex items-center gap-3 px-2 text-[12.5px] tabular-nums">
                  <span ref={clock} className="w-9">
                    0:00
                  </span>
                  <input
                    ref={bar}
                    type="range"
                    min={0}
                    max={film?.duration ?? 1}
                    step={0.1}
                    defaultValue={0}
                    disabled={!film}
                    aria-label={t("film.position")}
                    onChange={(e) => seek(Math.min(Number(e.target.value), (film?.duration ?? 1) - 0.1))}
                    onPointerUp={(e) => e.currentTarget.blur()}
                    className="h-8 min-w-0 flex-1 accent-white"
                  />
                  <span className="w-9 text-right">{film ? formatDuration(film.duration) : ""}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <button onClick={() => setSheet("options")} className="flex h-11 min-w-0 flex-1 items-center justify-center gap-2 rounded-full bg-white/10 px-3 text-[14px] font-semibold hover:bg-white/20">
                    <SlidersHorizontal className="size-4.5 shrink-0" />
                    <span className="truncate">{t("film.adjust")}</span>
                  </button>
                  <button onClick={toggle} disabled={!film} className={cn(round, "bg-white text-black hover:bg-white/85")} aria-label={t(ended ? "film.again" : playing ? "slideshow.pause" : "slideshow.play")}>
                    {ended ? <RotateCcw /> : playing ? <Pause className="fill-current" /> : <Play className="fill-current" />}
                  </button>
                  <button
                    onClick={() => setSheet("save")}
                    disabled={!film}
                    className="flex h-11 min-w-0 flex-1 items-center justify-center gap-2 rounded-full bg-white/10 px-3 text-[14px] font-semibold hover:bg-white/20 disabled:opacity-50"
                  >
                    <Download className="size-4.5 shrink-0" />
                    <span className="truncate">{t("film.saveShort")}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>,
        document.body,
      )}
      {sheet === "options" && (
        <FilmOptions
          settings={settings}
          song={song}
          songFailed={broken === song.id}
          ownTitle={ownTitle}
          film={film}
          onChange={change}
          onLeaveOut={chosen.length > 1 ? leaveOut : undefined}
          onClose={() => {
            unlockSound();
            setSheet(null);
            setPlaying(true);
          }}
        />
      )}
      {sheet === "save" && loaded.data && <SaveFilm plan={plan} song={loaded.data.buffer} texts={texts} name={[title, subtitle].filter(Boolean).join(" ")} wide={wide} onClose={() => setSheet(null)} />}
    </>
  );
}
