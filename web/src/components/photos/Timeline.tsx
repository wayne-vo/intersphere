import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { formatNumber } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { useBucket, type Asset } from "@/lib/photos";
import { holdFastScroll, useFastScroll } from "@/lib/scrollSpeed";
import { cn } from "@/components/ui";
import { Tile } from "./PhotoGrid";

/**
 * Photo timeline that stays smooth with tens of thousands of pictures:
 * - every month has its exact final height from the start (count × row height), so the
 *   page never jumps and the scroll bar is right;
 * - only the rows near the screen exist in the DOM;
 * - month contents are fetched only for months near the screen, and not while flinging;
 * - thumbnails load once scrolling calms down (see `Tile` with `defer`);
 * - a scrubber on the right jumps through the years.
 */

const MONTH_GAP = 24;

/** Same steps as the grid classes elsewhere: 3 · sm 4 · md 5 · lg 6 · xl 8 columns. */
function gridFor(viewport: number) {
  const cols = viewport >= 1280 ? 8 : viewport >= 1024 ? 6 : viewport >= 740 ? 5 : viewport >= 640 ? 4 : 3;
  return { cols, gap: viewport >= 640 ? 4 : 2 };
}

type Bucket = { bucket: string; count: number };
type MonthBox = Bucket & { index: number; top: number; height: number; rows: number };
type Range = { from: number; to: number };

export function Timeline({ buckets, onOpen }: { buckets: Bucket[]; onOpen: (bucket: string, index: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [viewport, setViewport] = useState(() => window.innerWidth);
  const [headerH, setHeaderH] = useState(48);
  const [range, setRange] = useState<Range>({ from: -1, to: window.innerHeight * 2.5 });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      setWidth(el.clientWidth);
      setViewport(window.innerWidth);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { cols, gap } = gridFor(viewport);
  const tile = width ? (width - gap * (cols - 1)) / cols : 0;
  const rowH = tile + gap;

  const { months, total } = useMemo(() => {
    let top = 0;
    const months: MonthBox[] = buckets.map((b, index) => {
      const rows = Math.ceil(b.count / cols);
      const height = headerH + Math.max(0, rows * rowH - gap);
      const box = { ...b, index, top, height, rows };
      top += height + MONTH_GAP;
      return box;
    });
    return { months, total: Math.max(0, top - MONTH_GAP) };
  }, [buckets, cols, rowH, gap, headerH]);

  // Which part of the timeline is on screen (plus a margin), rounded so that small
  // scroll steps do not re-render anything.
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const el = ref.current;
      if (!el) return;
      const vh = window.innerHeight;
      const rel = -el.getBoundingClientRect().top;
      const step = 240;
      const from = Math.floor((rel - vh) / step) * step;
      const to = Math.ceil((rel + vh * 2) / step) * step;
      setRange((r) => (r.from === from && r.to === to ? r : { from, to }));
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [total]);

  const measureHeader = useCallback((el: HTMLElement | null) => {
    if (el && el.offsetHeight) setHeaderH((h) => (Math.abs(h - el.offsetHeight) > 0.5 ? el.offsetHeight : h));
  }, []);

  return (
    <>
      <div ref={ref} className="relative" style={{ height: total || undefined }}>
        {tile > 0 &&
          months.map((m) => (
            <Month
              key={m.bucket}
              box={m}
              range={range}
              cols={cols}
              gap={gap}
              tile={tile}
              headerH={headerH}
              headerRef={m.index === 0 ? measureHeader : undefined}
              onOpen={onOpen}
            />
          ))}
      </div>
      <Scrubber months={months} total={total} timeline={ref} />
    </>
  );
}

function Month({
  box,
  range,
  cols,
  gap,
  tile,
  headerH,
  headerRef,
  onOpen,
}: {
  box: MonthBox;
  range: Range;
  cols: number;
  gap: number;
  tile: number;
  headerH: number;
  headerRef?: (el: HTMLElement | null) => void;
  onOpen: (bucket: string, index: number) => void;
}) {
  const { t, locale } = useT();
  const fast = useFastScroll();
  const rowH = tile + gap;
  const bottom = box.top + box.height;
  const onScreen = bottom > range.from && box.top < range.to;
  // Month contents are small JSON lists: fetch a bit further ahead than tiles are drawn,
  // but not for every month that flies past.
  const near = bottom > range.from - 1500 && box.top < range.to + 1500;
  // A month that stays on screen for a moment, even mid-fling, gets its list too, so the
  // blurred previews show while thumbnails are held back.
  const [lingered, setLingered] = useState(false);
  useEffect(() => {
    if (!onScreen || lingered) return;
    const h = window.setTimeout(() => setLingered(true), 220);
    return () => window.clearTimeout(h);
  }, [onScreen, lingered]);
  const q = useBucket(box.bucket, box.index < 2 || lingered || (near && !fast));

  const label = useMemo(
    () => new Date(box.bucket).toLocaleDateString(locale, { month: "long", year: "numeric", timeZone: "UTC" }),
    [box.bucket, locale],
  );

  let rows: number[] = [];
  if (onScreen) {
    const gridTop = box.top + headerH;
    const first = Math.max(0, Math.floor((range.from - gridTop) / rowH));
    const last = Math.min(box.rows - 1, Math.floor((range.to - gridTop) / rowH));
    rows = Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => first + i);
  }

  return (
    <section className="absolute inset-x-0" style={{ top: box.top, height: box.height }}>
      <div
        ref={headerRef}
        className="sticky top-0 z-10 flex items-baseline justify-between bg-gradient-to-b from-bg via-bg/90 to-transparent px-4 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 sm:px-1"
      >
        <h2 className="font-display text-[19px] font-bold tracking-tight">{label}</h2>
        <span className="text-[12.5px] text-subtle">{t("photos.items", { n: formatNumber(box.count, locale) })}</span>
      </div>
      {rows.map((r) => {
        const start = r * cols;
        const n = Math.min(cols, box.count - start);
        const assets: Asset[] | undefined = q.data?.slice(start, start + n);
        return (
          <div
            key={r}
            className="absolute inset-x-0 grid"
            style={{ top: headerH + r * rowH, height: tile, gap, gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
          >
            {assets
              ? assets.map((a, i) => <Tile key={a.id} asset={a} defer eager={box.index === 0 && start + i < 30} onClick={() => onOpen(box.bucket, start + i)} />)
              : Array.from({ length: n }, (_, i) => <div key={i} className="aspect-square bg-surface-2 sm:rounded-lg" />)}
          </div>
        );
      })}
    </section>
  );
}

// ---- Scrubber ----------------------------------------------------------------------------

function Scrubber({ months, total, timeline }: { months: MonthBox[]; total: number; timeline: React.RefObject<HTMLDivElement | null> }) {
  const { t, locale } = useT();
  const track = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [pos, setPos] = useState(0); // 0..1
  const [trackH, setTrackH] = useState(0);
  const hide = useRef<number | undefined>(undefined);
  const worthIt = total > window.innerHeight * 4;

  const span = () => Math.max(1, total - window.innerHeight * 0.6);
  const docTop = () => (timeline.current ? timeline.current.getBoundingClientRect().top + window.scrollY : 0);

  useEffect(() => {
    if (!worthIt) return;
    const onScroll = () => {
      const el = timeline.current;
      if (!el) return;
      const rel = -el.getBoundingClientRect().top;
      setPos(Math.min(1, Math.max(0, rel / span())));
      setActive(rel > 0);
      window.clearTimeout(hide.current);
      hide.current = window.setTimeout(() => setActive(false), 1600);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.clearTimeout(hide.current);
    };
  }, [worthIt, total]); // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    const el = track.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setTrackH(el.clientHeight));
    ro.observe(el);
    setTrackH(el.clientHeight);
    return () => ro.disconnect();
  }, [worthIt]);

  const jump = (clientY: number) => {
    const el = track.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (clientY - r.top) / r.height));
    setPos(f);
    window.scrollTo({ top: docTop() + f * span(), behavior: "instant" as ScrollBehavior });
  };

  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    holdFastScroll(true);
    window.clearTimeout(hide.current);
    jump(e.clientY);
  };
  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => dragging && jump(e.clientY);
  const onUp = () => {
    if (!dragging) return;
    setDragging(false);
    holdFastScroll(false);
    hide.current = window.setTimeout(() => setActive(false), 1600);
  };
  useEffect(() => () => void (dragging && holdFastScroll(false)), [dragging]);

  // Year marks, spaced so that they do not overlap.
  const years = useMemo(() => {
    const out: { year: number; at: number }[] = [];
    if (!trackH) return out;
    let prev: number | null = null;
    let lastAt = -Infinity;
    for (const m of months) {
      const y = new Date(m.bucket).getUTCFullYear();
      if (y !== prev) {
        const at = Math.min(1, m.top / span()) * trackH;
        if (at - lastAt >= 20) {
          out.push({ year: y, at });
          lastAt = at;
        }
        prev = y;
      }
    }
    return out;
  }, [months, trackH, total]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!worthIt) return null;
  const at = pos * span();
  const current = months.find((m) => at < m.top + m.height + MONTH_GAP) ?? months[months.length - 1];
  const label = current ? new Date(current.bucket).toLocaleDateString(locale, { month: "short", year: "numeric", timeZone: "UTC" }) : "";
  const shown = active || dragging;

  return (
    // The strip itself lets touches through to the photos; only the handle can be grabbed.
    <div
      ref={track}
      className={cn(
        "pointer-events-none fixed right-0 z-20 w-11 select-none transition-opacity duration-300",
        "top-[calc(env(safe-area-inset-top)+3.5rem)] bottom-[calc(env(safe-area-inset-bottom)+5.5rem)] md:top-8 md:bottom-8",
        shown ? "opacity-100" : "opacity-0",
      )}
    >
      {years.map((y) => (
        <span
          key={y.year}
          className={cn("absolute right-10 -translate-y-1/2 rounded bg-bg/70 px-1 text-[10.5px] font-semibold text-subtle tabular-nums transition-opacity", dragging ? "opacity-100" : "opacity-0")}
          style={{ top: y.at }}
        >
          {y.year}
        </span>
      ))}
      <div
        role="scrollbar"
        aria-label={t("photos.scrubber")}
        aria-orientation="vertical"
        aria-valuenow={Math.round(pos * 100)}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        className={cn("absolute right-0 flex h-14 w-11 -translate-y-1/2 touch-none items-center justify-end pr-1", shown && "pointer-events-auto cursor-grab active:cursor-grabbing")}
        style={{ top: pos * trackH }}
      >
        <div className="flex h-9 w-7 items-center justify-center rounded-full border border-line bg-surface shadow-card">
          <div className="flex flex-col gap-[3px]">
            <span className="block h-[2px] w-3 rounded bg-muted" />
            <span className="block h-[2px] w-3 rounded bg-muted" />
          </div>
        </div>
        {dragging && (
          <div className="absolute top-1/2 right-11 -translate-y-1/2 rounded-full border border-line bg-surface px-3 py-1.5 text-[13px] font-semibold whitespace-nowrap shadow-card">
            {label}
          </div>
        )}
      </div>
    </div>
  );
}
