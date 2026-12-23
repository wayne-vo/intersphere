import { dateText } from "@/lib/intl";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarHeart, Check, CheckCircle2, Focus, Heart, Layers, RotateCcw, Smartphone, Shuffle, Trash2, Undo2, X } from "lucide-react";
import { api, useConnections } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { errorMessage, useT, type MessageKey } from "@/lib/i18n";
import { formatDuration, placeholderUrl, thumb, useAssetInfo, useOwnBucket, useOwnBuckets, useMemories, videoUrl, type Asset } from "@/lib/photos";
import { RANDOM_SIZE, clearRefused, decide, loadPile, monthName, openIn, saveDecisions, useSortState, type Decision } from "@/lib/photoSort";
import { Button, Card, Notice, Spinner, cn } from "@/components/ui";
import { PhotoViewer } from "@/components/photos/PhotoViewer";
import { ComingSoonPage } from "@/pages/ComingSoon";

/**
 * "Aussortieren": a pile of photos, one at a time. Swipe left = Immich trash, right = keep; buttons and
 * arrow keys do the same. Runs full screen outside the Shell. The address says which pile
 * (see loadPile in lib/photoSort.ts); without one the overview with all months is shown.
 */
export function SortPage() {
  const { data, isLoading } = useConnections();
  const [params] = useSearchParams();

  // The page behind must not scroll.
  useEffect(() => {
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => void (document.body.style.overflow = before);
  }, []);

  const pile = ["month", "album", "folder", "pile"].some((k) => params.get(k));
  return (
    <div className="fixed inset-0 z-40 flex flex-col overflow-hidden bg-bg text-fg">
      {isLoading ? (
        <Centered>
          <Spinner />
        </Centered>
      ) : !data?.find((c) => c.service === "immich" && c.connected) ? (
        <div className="p-6">
          <ComingSoonPage service="immich" />
        </div>
      ) : pile ? (
        <PileView key={params.toString()} params={params} />
      ) : (
        <Overview />
      )}
    </div>
  );
}

function useClose() {
  const navigate = useNavigate();
  return useCallback(() => (window.history.length > 1 ? navigate(-1) : navigate("/photos")), [navigate]);
}

const Centered = ({ children }: { children: ReactNode }) => <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-5 p-6 text-center">{children}</div>;

function useProgress() {
  return useQuery({ queryKey: ["photos", "sort-progress"], queryFn: () => api<Record<string, number>>("/photos/sort/progress"), staleTime: 0 });
}

function TopBar({ title, subtitle, onClose, right }: { title: ReactNode; subtitle?: ReactNode; onClose: () => void; right?: ReactNode }) {
  const { t } = useT();
  return (
    <header className="pt-top shrink-0">
      <div className="mx-auto grid max-w-5xl grid-cols-[1fr_auto_1fr] items-center gap-2 px-4 py-2.5">
        <button
          onClick={onClose}
          aria-label={t("common.close")}
          className="flex size-10 items-center justify-center rounded-full border border-line bg-surface text-muted transition hover:text-fg active:scale-95"
        >
          <X className="size-5" />
        </button>
        <div className="min-w-0 text-center">
          <h1 className="truncate font-display text-[17px] leading-tight font-extrabold tracking-tight">{title}</h1>
          {subtitle && <div className="truncate text-[12.5px] font-medium text-subtle tabular-nums">{subtitle}</div>}
        </div>
        <div className="flex justify-end">{right}</div>
      </div>
    </header>
  );
}

// ---- Overview ----------------------------------------------------------------------------------

function Overview() {
  const { t, locale } = useT();
  const navigate = useNavigate();
  const close = useClose();
  const buckets = useOwnBuckets();
  const progress = useProgress();
  const memories = useMemories();
  const months = useMemo(() => (buckets.data ?? []).map((b) => ({ ...b, open: openIn(b, progress.data ?? {}) })), [buckets.data, progress.data]);
  const years = useMemo(() => {
    const map = new Map<string, typeof months>();
    for (const m of months) map.set(m.bucket.slice(0, 4), [...(map.get(m.bucket.slice(0, 4)) ?? []), m]);
    return [...map];
  }, [months]);
  const total = months.reduce((n, m) => n + m.count, 0);
  const open = months.reduce((n, m) => n + m.open, 0);
  const next = months.find((m) => m.open > 0);
  const remembered = memories.data?.reduce((n, m) => n + m.assets.length, 0) ?? 0;
  const error = buckets.error ?? progress.error;
  const go = (search: string) => navigate(`/photos/sort?${search}`);

  return (
    <>
      <TopBar title={t("sort.title")} subtitle={total ? t("sort.progress", { done: formatNumber(total - open, locale), total: formatNumber(total, locale) }) : undefined} onClose={close} />
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto max-w-3xl space-y-3 px-4 pt-2 pb-[max(2rem,env(safe-area-inset-bottom))] animate-fade-up">
          {error ? (
            <Notice tone="danger">{errorMessage(t, error)}</Notice>
          ) : !buckets.data || !progress.data ? (
            <Spinner className="mx-auto my-16" />
          ) : !total ? (
            <Card className="px-6 py-14 text-center text-[14.5px] text-muted">{t("photos.empty")}</Card>
          ) : (
            <>
              {next ? (
                <Hero bucket={next.bucket} open={next.open} onStart={() => go(`month=${encodeURIComponent(next.bucket)}`)} />
              ) : (
                <Card className="flex items-center gap-3 p-5 font-display text-[18px] font-bold">
                  <CheckCircle2 className="size-6 text-success" />
                  {t("sort.allDone")}
                </Card>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                {open > 0 && <PileButton icon={<Shuffle />} title={t("sort.random")} hint={t("sort.randomHint", { n: Math.min(RANDOM_SIZE, open) })} onClick={() => go("pile=random")} />}
                {remembered > 0 && <PileButton icon={<CalendarHeart />} title={t("sort.memories")} hint={t("sort.memoriesHint", { n: remembered })} onClick={() => go("pile=memories")} />}
                <PileButton icon={<Smartphone />} title={t("sort.screenshots")} hint={t("sort.screenshotsHint")} onClick={() => go("pile=screenshots")} />
                <PileButton icon={<Focus />} title={t("sort.blurry")} hint={t("sort.blurryHint")} onClick={() => go("pile=blurry")} />
              </div>
              {years.map(([year, list]) => (
                <section key={year} className="pt-4">
                  <h2 className="mb-2.5 font-display text-[22px] font-extrabold tracking-tight">{year}</h2>
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                    {list.map((m) => (
                      <button
                        key={m.bucket}
                        onClick={() => go(`month=${encodeURIComponent(m.bucket)}`)}
                        className="relative min-w-0 overflow-hidden rounded-2xl border border-line bg-surface px-3 pt-2.5 pb-3.5 text-left transition hover:border-line-strong active:scale-[0.97]"
                      >
                        <span className="flex items-center justify-between gap-1">
                          <span className="truncate text-[14.5px] font-semibold">{dateText(new Date(m.bucket), locale, { month: "short", timeZone: "UTC" })}</span>
                          {m.open === 0 && <Check className="size-4 shrink-0 text-success" strokeWidth={3} />}
                        </span>
                        <span className="block truncate text-[12px] text-subtle tabular-nums">{t("sort.open", { n: formatNumber(m.open, locale) })}</span>
                        <span className="absolute inset-x-0 bottom-0 h-1 bg-surface-2">
                          <span className={cn("block h-full", m.open === 0 ? "bg-success" : "bg-accent-gradient")} style={{ width: `${((m.count - m.open) / Math.max(1, m.count)) * 100}%` }} />
                        </span>
                      </button>
                    ))}
                  </div>
                </section>
              ))}
            </>
          )}
        </div>
      </div>
    </>
  );
}

/** The newest month with open photos, its first pictures as a fanned pile. */
function Hero({ bucket, open, onStart }: { bucket: string; open: number; onStart: () => void }) {
  const { t, locale } = useT();
  const photos = useOwnBucket(bucket).data?.filter((a) => a.type === "IMAGE").slice(0, 3) ?? [];
  const fan = ["rotate-[-3deg]", "translate-x-5 rotate-[7deg]", "-translate-x-5 rotate-[-12deg]"];
  return (
    <button onClick={onStart} className="group flex w-full items-center gap-4 overflow-hidden rounded-[28px] border border-line bg-surface p-5 text-left shadow-card sm:p-7">
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-semibold text-subtle">{t("sort.continue")}</span>
        <span className="block font-display text-[25px] leading-[1.1] font-extrabold tracking-tight sm:text-[34px]">{monthName(bucket, locale)}</span>
        <span className="mt-1 block text-[13.5px] text-muted tabular-nums">{t("sort.open", { n: formatNumber(open, locale) })}</span>
        <span className="bg-accent-gradient mt-4 inline-flex h-11 items-center gap-2 rounded-2xl px-5 text-[15px] font-semibold text-accent-fg transition group-hover:brightness-110 group-active:scale-[0.98]">
          <Layers className="size-4" />
          {t("sort.start")}
        </span>
      </span>
      <span className="relative mr-4 h-40 w-28 shrink-0 sm:mr-8 sm:h-52 sm:w-38">
        {photos
          .map((a, i) => (
            <img
              key={a.id}
              src={thumb(a.id)}
              alt=""
              className={cn("absolute inset-0 size-full rounded-2xl border-[3px] border-surface object-cover shadow-float transition duration-300", fan[i], i === 1 && "group-hover:rotate-[12deg]", i === 2 && "group-hover:rotate-[-17deg]")}
            />
          ))
          .reverse()}
      </span>
    </button>
  );
}

function PileButton({ icon, title, hint, onClick }: { icon: ReactNode; title: string; hint: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex min-w-0 items-center gap-3 rounded-3xl border border-line bg-surface p-4 text-left shadow-card transition hover:border-line-strong active:scale-[0.98]">
      <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-accent-soft text-accent [&>svg]:size-5">{icon}</span>
      <span className="min-w-0">
        <span className="block truncate text-[15px] font-semibold">{title}</span>
        <span className="block truncate text-[12.5px] text-subtle">{hint}</span>
      </span>
    </button>
  );
}

// ---- Pile --------------------------------------------------------------------------------------

const PILE_TITLES: Record<string, MessageKey> = { random: "sort.random", memories: "sort.memories", screenshots: "sort.screenshots", blurry: "sort.blurry" };

function PileView({ params }: { params: URLSearchParams }) {
  const { t, locale } = useT();
  const navigate = useNavigate();
  const close = useClose();
  const [checked, setChecked] = useState<{ n: number; total: number } | null>(null);
  // Loaded once and then left alone: the pile must not change under the finger.
  const pile = useQuery({ queryKey: ["sort-pile", params.toString()], queryFn: () => loadPile(params, (n, total) => setChecked({ n, total })), staleTime: Infinity, gcTime: 0, refetchOnWindowFocus: false, refetchOnReconnect: false });
  const month = params.get("month");
  const title = month ? monthName(month, locale) : (pile.data?.name ?? t(PILE_TITLES[params.get("pile") ?? ""] ?? "sort.title"));

  if (pile.data?.assets.length) return <Sorter assets={pile.data.assets} title={title} params={params} onClose={close} />;
  return (
    <>
      <TopBar title={title} onClose={close} />
      <Centered>
        {pile.isError ? (
          <>
            <Notice tone="danger">{errorMessage(t, pile.error)}</Notice>
            <Button onClick={() => void pile.refetch()}>{t("common.retry")}</Button>
          </>
        ) : !pile.data ? (
          <>
            <Spinner />
            {checked && <p className="text-[14px] text-muted tabular-nums">{t("sort.measuring", { n: formatNumber(checked.n, locale), total: formatNumber(checked.total, locale) })}</p>}
          </>
        ) : pile.data.kept > 0 ? (
          <>
            <CheckCircle2 className="size-14 text-success" strokeWidth={1.6} />
            <p className="font-display text-[20px] font-bold">{t("sort.nothing")}</p>
            <Button
              size="lg"
              icon={<RotateCcw className="size-4" />}
              onClick={() => {
                const again = new URLSearchParams(params);
                again.set("all", "1");
                navigate(`/photos/sort?${again}`, { replace: true });
              }}
            >
              {t("sort.again")}
            </Button>
          </>
        ) : (
          <p className="text-[15px] text-muted">{t("sort.emptyDeck")}</p>
        )}
      </Centered>
    </>
  );
}

function Sorter({ assets, title, params, onClose }: { assets: Asset[]; title: string; params: URLSearchParams; onClose: () => void }) {
  const { t, locale } = useT();
  const [index, setIndex] = useState(0);
  const [decisions, setDecisions] = useState<ReadonlyMap<string, Decision>>(new Map());
  const [summary, setSummary] = useState(false);
  const [viewing, setViewing] = useState(false);
  const deck = useRef<DeckHandle>(null);
  const qc = useQueryClient();
  // Leaving the pile (overview, next month, back to the photos): every photo list is out of date.
  useEffect(
    () => () => {
      clearRefused();
      void saveDecisions().then(() => qc.invalidateQueries({ queryKey: ["photos"] }));
    },
    [qc],
  );
  const asset = assets[index] as Asset | undefined;
  const done = !asset;
  const showSummary = done || summary;

  const set = useCallback((a: Asset, d: Decision | null) => {
    decide(a, d);
    setDecisions((m) => {
      const next = new Map(m);
      if (d) next.set(a.id, d);
      else next.delete(a.id);
      return next;
    });
  }, []);

  const swipe = useCallback(
    (d: Decision) => {
      if (!asset) return;
      deck.current?.fly(d);
      set(asset, d);
      setIndex(index + 1);
    },
    [asset, index, set],
  );
  const undo = useCallback(() => {
    const last = assets[index - 1];
    if (!last) return;
    deck.current?.returnFrom(decisions.get(last.id) ?? "keep");
    set(last, null);
    setIndex(index - 1);
    setSummary(false);
  }, [assets, index, decisions, set]);

  useEffect(() => {
    if (viewing) return;
    const onKey = (e: KeyboardEvent) => {
      const undoKey = e.key === "ArrowUp" || e.key.toLowerCase() === "z";
      // Holding a key down must not run through the whole pile.
      if (e.repeat || (e.altKey && !undoKey) || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() !== "z")) return;
      if (e.key === "Escape") {
        if (summary && !done) setSummary(false);
        else onClose();
      } else if (undoKey) undo();
      else if (showSummary) return;
      else if (e.key === "ArrowLeft" || e.key === "Delete") swipe("trash");
      else if (e.key === "ArrowRight") swipe("keep");
      else if (e.key === " " && !(e.target instanceof HTMLButtonElement)) setViewing(true);
      else return;
      e.preventDefault();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [viewing, summary, done, showSummary, swipe, undo, onClose]);

  const trashed = assets.filter((a) => decisions.get(a.id) === "trash").length;
  return (
    <>
      <TopBar
        title={title}
        subtitle={done ? undefined : t("sort.left", { n: formatNumber(assets.length - index, locale) })}
        onClose={onClose}
        right={
          !showSummary &&
          trashed > 0 && (
            <button
              onClick={() => setSummary(true)}
              aria-label={`${t("sort.trashed")}: ${trashed}`}
              className="flex h-10 items-center gap-1.5 rounded-full bg-danger-soft px-3.5 text-[14px] font-bold text-danger tabular-nums transition active:scale-95"
            >
              <Trash2 className="size-4" />
              {formatNumber(trashed, locale)}
            </button>
          )
        }
      />
      <div className="mx-auto w-full max-w-5xl shrink-0 px-4">
        <div className="h-1 overflow-hidden rounded-full bg-line">
          <div className="bg-accent-gradient h-full rounded-full transition-[width] duration-300" style={{ width: `${(index / assets.length) * 100}%` }} />
        </div>
      </div>
      <SaveState />
      {showSummary ? (
        <Summary assets={assets.slice(0, index)} decisions={decisions} set={set} done={done} params={params} onResume={() => setSummary(false)} onUndo={undo} onClose={onClose} />
      ) : (
        <Deck ref={deck} assets={assets} index={index} onSwipe={swipe} onUndo={undo} onOpen={() => setViewing(true)} />
      )}
      {viewing && asset && <PhotoViewer assets={[asset]} index={0} onIndex={() => undefined} onClose={() => setViewing(false)} />}
    </>
  );
}

/** Only speaks up when something went wrong. */
function SaveState() {
  const { t } = useT();
  const { failed, waiting, refused } = useSortState();
  if (!failed && !refused.size) return null;
  return (
    <div className="mx-auto w-full max-w-lg shrink-0 space-y-2 px-4 pt-3">
      {failed && (
        <div className="flex items-center justify-between gap-3 rounded-2xl bg-danger-soft py-1.5 pr-1.5 pl-3.5 text-[13.5px] font-medium">
          {t("sort.notSaved", { n: waiting })}
          <Button size="sm" onClick={() => void saveDecisions()}>
            {t("common.retry")}
          </Button>
        </div>
      )}
      {refused.size > 0 && <Notice tone="danger">{t("sort.refused", { n: refused.size })}</Notice>}
    </div>
  );
}

// ---- The cards ---------------------------------------------------------------------------------

type DeckHandle = {
  /** The top card leaves the screen (a copy of it, so the next card can be grabbed at once). */
  fly: (d: Decision) => void;
  /** The next top card comes back in from the side it left to. */
  returnFrom: (d: Decision) => void;
};

const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
/** Room under the top card where the pile peeks out. */
const PEEK = 26;

function Deck({ ref, assets, index, onSwipe, onUndo, onOpen }: { ref: React.Ref<DeckHandle>; assets: Asset[]; index: number; onSwipe: (d: Decision) => void; onUndo: () => void; onOpen: () => void }) {
  const { t, locale } = useT();
  const root = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const back = useRef<Decision | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const asset = assets[index];
  const drag = useRef<{ id: number; x: number; y: number; dx: number; dy: number; at: number; lift: number; trail: { x: number; t: number }[] } | null>(null);

  useLayoutEffect(() => {
    const el = stage.current!;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight - PEEK });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // iOS: a swipe from the screen edge would leave the page instead of moving the card.
  useEffect(() => {
    const el = stage.current!;
    const onStart = (e: TouchEvent) => {
      const x = e.touches[0].clientX;
      if (e.cancelable && (x < 28 || x > window.innerWidth - 28)) e.preventDefault();
    };
    el.addEventListener("touchstart", onStart, { passive: false });
    return () => el.removeEventListener("touchstart", onStart);
  }, []);

  /** Moves the card; labels, buttons and the pile below follow through --keep / --trash (0 to 1). */
  const place = useCallback((dx: number, dy: number, lift: number) => {
    const p = Math.min(1, Math.abs(dx) / 110);
    if (top.current) top.current.style.transform = dx || dy ? `translate3d(${dx}px, ${dy}px, 0) rotate(${(dx / 22) * lift}deg)` : "";
    root.current?.style.setProperty("--keep", String(dx > 0 ? p : 0));
    root.current?.style.setProperty("--trash", String(dx < 0 ? p : 0));
  }, []);

  const fly = useCallback(
    (d: Decision) => {
      const card = top.current;
      const layer = stage.current;
      if (!card || !layer) return;
      const g = drag.current;
      const dir = d === "keep" ? 1 : -1;
      const ghost = card.cloneNode(true) as HTMLElement;
      ghost.style.setProperty("--keep", d === "keep" ? "1" : "0");
      ghost.style.setProperty("--trash", d === "trash" ? "1" : "0");
      ghost.style.zIndex = "20";
      ghost.style.pointerEvents = "none";
      ghost.style.transition = "none";
      ghost.setAttribute("aria-hidden", "true");
      layer.appendChild(ghost);
      const away = window.innerWidth / 2 + card.offsetWidth;
      const move = ghost.animate(
        [
          { transform: card.style.transform || "none" },
          { transform: `translate3d(${dir * away}px, ${(g?.dy ?? 0) * 1.6 + 30}px, 0) rotate(${dir * 24 * (g?.lift ?? 1)}deg)` },
        ],
        { duration: calm() ? 1 : g ? 300 : 420, easing: g ? "cubic-bezier(.2,.6,.4,1)" : "cubic-bezier(.5,0,.6,1)", fill: "forwards" },
      );
      move.onfinish = move.oncancel = () => ghost.remove();
      drag.current = null;
      place(0, 0, 1);
      const button = root.current?.querySelector(`[data-button=${d}]`);
      if (!calm()) button?.animate([{ transform: "scale(1.18)" }, { transform: "scale(1)" }], { duration: 320, easing: "ease-out" });
    },
    [place],
  );

  useLayoutEffect(() => {
    const handle: DeckHandle = { fly, returnFrom: (d) => (back.current = d) };
    if (typeof ref === "function") return ref(handle);
    if (ref) ref.current = handle;
  }, [ref, fly]);

  useLayoutEffect(() => {
    const from = back.current;
    back.current = null;
    if (!from || !top.current || calm()) return;
    const dir = from === "keep" ? 1 : -1;
    top.current.animate([{ transform: `translate3d(${dir * window.innerWidth}px, 40px, 0) rotate(${dir * 20}deg)` }, { transform: "none" }], { duration: 380, easing: "cubic-bezier(.2,.8,.3,1)" });
  }, [index]);

  // Sharp pictures of the photos right behind the visible pile.
  useEffect(() => {
    for (const a of assets.slice(index + 3, index + 6)) new Image().src = thumb(a.id, "preview");
  }, [assets, index]);

  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current || !e.isPrimary || e.button !== 0) return;
    const r = e.currentTarget.getBoundingClientRect();
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.style.transition = "none";
    // Held at the lower half the card tips the other way, like a real one.
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, dy: 0, at: e.timeStamp, lift: e.clientY > r.top + r.height * 0.6 ? -1 : 1, trail: [] };
  };
  const move = (e: ReactPointerEvent) => {
    const g = drag.current;
    if (!g || g.id !== e.pointerId) return;
    g.dx = e.clientX - g.x;
    g.dy = e.clientY - g.y;
    g.trail = [...g.trail.filter((p) => e.timeStamp - p.t < 90), { x: e.clientX, t: e.timeStamp }];
    place(g.dx, g.dy, g.lift);
  };
  const up = (e: ReactPointerEvent<HTMLDivElement>, cancelled = false) => {
    const g = drag.current;
    if (!g || g.id !== e.pointerId) return;
    const first = g.trail.find((p) => e.timeStamp - p.t < 90);
    const speed = first && e.timeStamp > first.t ? (e.clientX - first.x) / (e.timeStamp - first.t) : 0;
    const far = Math.abs(g.dx) > Math.min(120, size.w * 0.28);
    const flick = Math.abs(g.dx) > 36 && Math.abs(speed) > 0.45 && Math.abs(g.dx) > Math.abs(g.dy) * 0.8;
    const sameWay = Math.sign(speed) === Math.sign(g.dx) || Math.abs(speed) < 0.2;
    if (!cancelled && (far || flick) && sameWay) {
      onSwipe(g.dx > 0 ? "keep" : "trash");
      return;
    }
    e.currentTarget.style.transition = "";
    drag.current = null;
    place(0, 0, 1);
    if (!cancelled && Math.hypot(g.dx, g.dy) < 8 && e.timeStamp - g.at < 400) onOpen();
  };

  const box = fit(asset.ratio, size.w, size.h);
  const pile = assets.slice(index, index + 3);
  return (
    <div ref={root} className="mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col" style={{ "--keep": 0, "--trash": 0 } as CSSProperties}>
      <div ref={stage} className="relative mx-4 mt-4 min-h-0 flex-1 touch-none select-none">
        {size.w > 0 &&
          pile
            .map((a, i) => {
              const isTop = i === 0;
              return (
                <div
                  key={a.id}
                  ref={isTop ? top : undefined}
                  onPointerDown={isTop ? down : undefined}
                  onPointerMove={isTop ? move : undefined}
                  onPointerUp={isTop ? up : undefined}
                  onPointerCancel={isTop ? (e) => up(e, true) : undefined}
                  className={cn(
                    "absolute origin-bottom overflow-hidden rounded-[26px] bg-surface-2 shadow-float ring-1 ring-line-strong transition-[transform,width,height,left,top] duration-300 ease-out",
                    isTop && "cursor-grab active:cursor-grabbing",
                  )}
                  style={{
                    width: box.w,
                    height: box.h,
                    left: (size.w - box.w) / 2,
                    top: (size.h - box.h) / 2,
                    zIndex: 10 - i,
                    // The pile takes the top card's shape; a photo grows into its own when its turn comes.
                    transform: isTop ? undefined : `translateY(${i * 12}px) scale(${1 - i * 0.055})`,
                  }}
                >
                  <CardPicture asset={a} live={isTop} />
                  <div className="pointer-events-none absolute inset-0 bg-bg transition-opacity duration-300" style={{ opacity: i * 0.38 }} />
                  {isTop && (
                    <>
                      <Stamp side="keep" />
                      <Stamp side="trash" />
                    </>
                  )}
                </div>
              );
            })
            .reverse()}
      </div>
      <Caption asset={asset} />
      <div className="flex shrink-0 items-start justify-center gap-7 px-4 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:gap-10">
        <RoundButton kind="trash" label={t("sort.trash")} hint="←" onClick={() => onSwipe("trash")}>
          <Trash2 className="size-7" />
        </RoundButton>
        <RoundButton kind="undo" label={t("sort.undo")} hint="↑" onClick={onUndo} disabled={index === 0}>
          <Undo2 className="size-5" />
        </RoundButton>
        <RoundButton kind="keep" label={t("sort.keep")} hint="→" onClick={() => onSwipe("keep")}>
          <Check className="size-8" strokeWidth={2.6} />
        </RoundButton>
      </div>
      <span className="sr-only" aria-live="polite">
        {t("sort.left", { n: formatNumber(assets.length - index, locale) })}
      </span>
    </div>
  );
}

/** Largest size with this aspect ratio inside w × h: the whole photo is visible, nothing cropped. */
function fit(ratio: number, w: number, h: number) {
  const r = Math.min(3, Math.max(0.4, ratio || 1));
  return w / h > r ? { w: Math.round(h * r), h } : { w, h: Math.round(w / r) };
}

function CardPicture({ asset, live }: { asset: Asset; live: boolean }) {
  const [sharp, setSharp] = useState(false);
  const blur = placeholderUrl(asset.thumbhash);
  const img = "absolute inset-0 size-full object-cover";
  return (
    <div className="absolute inset-0 bg-cover bg-center" style={blur ? { backgroundImage: `url(${blur})` } : undefined}>
      {!sharp && <img src={thumb(asset.id)} alt="" draggable={false} className={img} />}
      <img src={thumb(asset.id, "preview")} alt="" draggable={false} onLoad={() => setSharp(true)} className={cn(img, "transition-opacity duration-200", !sharp && "opacity-0")} />
      {asset.type === "VIDEO" && (
        <>
          {live && <video src={videoUrl(asset.id)} poster={thumb(asset.id, "preview")} muted autoPlay loop playsInline className={img} />}
          <span className="absolute right-3 bottom-3 rounded-full bg-black/60 px-2.5 py-1 text-[12px] font-semibold text-white tabular-nums">▶ {formatDuration(asset.duration)}</span>
        </>
      )}
    </div>
  );
}

/** Label that shows up on the card while it is dragged. */
function Stamp({ side }: { side: Decision }) {
  const { t } = useT();
  const keep = side === "keep";
  return (
    <div
      className={cn(
        "pointer-events-none absolute top-5 flex items-center gap-2 rounded-2xl px-4 py-2.5 font-display text-[19px] font-extrabold tracking-tight text-white shadow-float",
        keep ? "left-5 bg-[var(--sort-keep)]" : "right-5 bg-[var(--sort-trash)]",
      )}
      style={{ opacity: `var(--${side})`, transform: `rotate(${keep ? -8 : 8}deg) scale(calc(0.7 + 0.3 * var(--${side})))` }}
    >
      {keep ? <Check className="size-5" strokeWidth={3.2} /> : <Trash2 className="size-5" strokeWidth={2.4} />}
      {t(keep ? "sort.keep" : "sort.trash")}
    </div>
  );
}

/** Date and place under the photo. */
function Caption({ asset }: { asset: Asset }) {
  const { locale } = useT();
  // The place needs its own request: only for photos looked at for a moment, not while racing through.
  const [settled, setSettled] = useState<string | null>(null);
  useEffect(() => {
    const h = setTimeout(() => setSettled(asset.id), 350);
    return () => clearTimeout(h);
  }, [asset.id]);
  const info = useAssetInfo(settled === asset.id ? asset.id : null);
  const date = dateText(new Date(asset.createdAt), locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const place = info.data?.place?.split(", ")[0];
  return (
    <div className="flex h-9 shrink-0 items-center justify-center gap-1.5 px-6 text-[14px] font-medium text-muted">
      {asset.favorite && <Heart className="size-3.5 shrink-0 fill-rose-500 text-rose-500" />}
      <span className="truncate">{[date, place].filter(Boolean).join(" · ")}</span>
    </div>
  );
}

function RoundButton({ kind, label, hint, onClick, disabled, children }: { kind: Decision | "undo"; label: string; hint: string; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  const color = kind === "keep" ? "var(--sort-keep)" : "var(--sort-trash)";
  return (
    <div className="flex w-20 flex-col items-center gap-1.5">
      <div className="flex h-[68px] items-center" style={kind === "undo" ? undefined : { transform: `scale(calc(1 + 0.16 * var(--${kind})))` }}>
        <button
          data-button={kind}
          onClick={onClick}
          disabled={disabled}
          aria-label={label}
          className={cn(
            "relative flex items-center justify-center overflow-hidden rounded-full border border-line bg-surface shadow-card transition hover:border-line-strong active:scale-90 disabled:opacity-35",
            kind === "undo" ? "size-12 text-muted" : "size-[68px]",
          )}
          style={kind === "undo" ? undefined : { color }}
        >
          {children}
          {/* Fills up while the card is pulled to this side. */}
          {kind !== "undo" && (
            <span className="absolute inset-0 flex items-center justify-center text-white" style={{ background: color, opacity: `var(--${kind})` }}>
              {children}
            </span>
          )}
        </button>
      </div>
      <span className="flex items-center gap-1.5 whitespace-nowrap text-[12.5px] font-semibold text-muted">
        {label}
        <kbd className="hidden rounded-md border border-line bg-surface px-1.5 font-sans text-[11px] text-subtle [@media(hover:hover)_and_(pointer:fine)]:inline">{hint}</kbd>
      </span>
    </div>
  );
}

// ---- Summary -----------------------------------------------------------------------------------

function Summary({
  assets,
  decisions,
  set,
  done,
  params,
  onResume,
  onUndo,
  onClose,
}: {
  assets: Asset[];
  decisions: ReadonlyMap<string, Decision>;
  set: (a: Asset, d: Decision) => void;
  done: boolean;
  params: URLSearchParams;
  onResume: () => void;
  onUndo: () => void;
  onClose: () => void;
}) {
  const { t, locale } = useT();
  const navigate = useNavigate();
  const { refused } = useSortState();
  // What was in the trash when this opened stays listed, so a tap can be taken back.
  const [listed] = useState(() => assets.filter((a) => decisions.get(a.id) === "trash"));
  const gone = assets.filter((a) => decisions.get(a.id) === "trash" && !refused.has(a.id)).length;
  const month = params.get("month");
  const buckets = useOwnBuckets();
  const progress = useProgress();
  const next = useMemo(() => {
    if (!month || !buckets.data || !progress.data) return undefined;
    const at = buckets.data.findIndex((b) => b.bucket === month);
    return buckets.data.slice(at + 1).find((b) => openIn(b, progress.data) > 0);
  }, [month, buckets.data, progress.data]);

  return (
    <div className="flex min-h-0 flex-1 flex-col animate-fade-up">
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto max-w-xl px-4 py-6">
          <h2 className="mb-5 text-center font-display text-[34px] font-extrabold tracking-tight">{done ? t("sort.done") : t("sort.interim")}</h2>
          <div className="grid grid-cols-2 gap-3">
            <Count n={formatNumber(assets.length - gone, locale)} label={t("sort.kept")} className="bg-success-soft text-success" icon={<Check strokeWidth={3} />} />
            <Count n={formatNumber(gone, locale)} label={t("sort.trashed")} className="bg-danger-soft text-danger" icon={<Trash2 />} />
          </div>
          {listed.length > 0 && (
            <>
              <h3 className="mt-7 mb-3 text-[15px] font-semibold">{t("sort.review")}</h3>
              <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6">
                {listed.map((a) => {
                  const back = decisions.get(a.id) !== "trash" || refused.has(a.id);
                  return (
                    <button
                      key={a.id}
                      onClick={() => set(a, back ? "trash" : "keep")}
                      aria-pressed={back}
                      aria-label={t(back ? "sort.kept" : "sort.trashed")}
                      className={cn("relative aspect-square overflow-hidden rounded-xl bg-surface-2 transition active:scale-95", back && "ring-3 ring-success")}
                    >
                      <img src={thumb(a.id)} alt="" loading="lazy" className={cn("size-full object-cover transition", !back && "opacity-45 grayscale")} />
                      <span className={cn("absolute right-1 bottom-1 flex size-6 items-center justify-center rounded-full text-white", back ? "bg-[var(--sort-keep)]" : "bg-[var(--sort-trash)]")}>
                        {back ? <Check className="size-3.5" strokeWidth={3.5} /> : <Trash2 className="size-3.5" />}
                      </span>
                    </button>
                  );
                })}
              </div>
              <p className="mt-4 text-[13px] text-subtle">{t("sort.trashHint")}</p>
            </>
          )}
        </div>
      </div>
      <div className="mx-auto grid w-full max-w-xl shrink-0 gap-2 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {!done ? (
          <Button variant="primary" size="lg" icon={<Layers className="size-4" />} onClick={onResume}>
            {t("sort.resume")}
          </Button>
        ) : next ? (
          <Button variant="primary" size="lg" icon={<Layers className="size-4" />} onClick={() => navigate(`/photos/sort?month=${encodeURIComponent(next.bucket)}`, { replace: true })}>
            {t("sort.next", { month: monthName(next.bucket, locale) })}
          </Button>
        ) : (
          (params.get("pile") === "random" || params.get("pile") === "blurry") && (
            <Button variant="primary" size="lg" icon={<Layers className="size-4" />} onClick={() => navigate(`/photos/sort?pile=${params.get("pile")}&n=${Date.now()}`, { replace: true })}>
              {t("sort.nextRandom")}
            </Button>
          )
        )}
        <div className="grid grid-cols-2 gap-2">
          <Button size="lg" icon={<Undo2 className="size-4" />} onClick={onUndo}>
            {t("sort.undo")}
          </Button>
          <Button size="lg" onClick={onClose}>
            {t("sort.finish")}
          </Button>
        </div>
      </div>
    </div>
  );
}

function Count({ n, label, icon, className }: { n: string; label: string; icon: ReactNode; className: string }) {
  return (
    <div className={cn("rounded-3xl p-5", className)}>
      <div className="flex items-center gap-2 text-[13.5px] font-semibold [&>svg]:size-4">
        {icon}
        {label}
      </div>
      <div className="mt-1 font-display text-[40px] leading-none font-extrabold tracking-tight tabular-nums">{n}</div>
    </div>
  );
}
