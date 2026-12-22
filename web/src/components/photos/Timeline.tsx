import { dateText } from "@/lib/intl";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import { formatNumber } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { useBucket, type Asset } from "@/lib/photos";
import { holdFastScroll, useFastScroll } from "@/lib/scrollSpeed";
import { Tile, useTileLook } from "./PhotoGrid";
import { usePhotoFrame } from "./Frame";
import { setLiveMonth } from "./PhoneChrome";

/**
 * Photo timeline ("Tage" and "Alle") that stays smooth with tens of thousands of pictures:
 * - every month gets its height up front (exact in "Alle", estimated in "Tage" until the
 *   month is loaded), so the page does not jump and the scroll bar is right;
 * - only the rows near the screen exist in the DOM;
 * - when a month changes height (loaded, pinch-zoomed), the photo at the top stays put;
 * - month lists and thumbnails are held back while flinging (lib/scrollSpeed.ts);
 * - a scrubber on the right jumps through the years.
 *
 * It scrolls with the page, or inside a PhotoFrame (newest at the bottom, like iCloud Photos:
 * `reversed` lists months and photos oldest first and starts at the end).
 */

const MONTH_GAP = 24;
/** Day heading in "Tage": fixed height so the layout can be computed. */
const DAY_H = 28;
const DAY_GAP = 16;

export type Bucket = { bucket: string; count: number };
type MonthBox = Bucket & { index: number; top: number; height: number };
type Range = { from: number; to: number };
type Geometry = { cols: number; gap: number; tile: number; rowH: number; headerH: number };

export const monthId = (bucket: string) => `m-${bucket.slice(0, 7)}`;

/**
 * The area the timeline scrolls in: the window, or the surrounding PhotoFrame.
 * `rel(el)` = how far the top of `el` has scrolled above the top of that area.
 */
export function useScrollArea() {
  const frame = usePhotoFrame();
  return useMemo(() => {
    const scroller = frame?.scroller ?? null;
    const viewTop = () => (scroller ? scroller.getBoundingClientRect().top : 0);
    const height = () => (scroller ? scroller.clientHeight : window.innerHeight);
    const rel = (el: Element) => viewTop() - el.getBoundingClientRect().top;
    const scrollBy = (dy: number) =>
      scroller ? (scroller.scrollTop += dy) : window.scrollBy({ top: dy, behavior: "instant" as ScrollBehavior });
    /** Scroll so that `el` has scrolled `to` px above the top of the area. */
    const scrollToRel = (el: Element, to: number) => scrollBy(to - rel(el));
    const target: HTMLElement | Window = scroller ?? window;
    return { frame, scroller, height, rel, scrollBy, scrollToRel, target };
  }, [frame]);
}

/** Assets grouped by calendar day (createdAt is local wall time expressed in UTC, like Immich). */
export function groupByDay(assets: Asset[]) {
  const groups: { day: string; start: number; items: Asset[] }[] = [];
  assets.forEach((a, i) => {
    const day = a.createdAt.slice(0, 10);
    const last = groups[groups.length - 1];
    if (last && last.day === day) last.items.push(a);
    else groups.push({ day, start: i, items: [a] });
  });
  return groups;
}

const gridH = (n: number, g: Geometry) => (n > 0 ? Math.ceil(n / g.cols) * g.rowH - g.gap : 0);

function bodyHeight(count: number, days: number[] | undefined, byDay: boolean, perDay: number, g: Geometry) {
  if (!byDay) return gridH(count, g);
  if (days) return days.reduce((h, n, i) => h + (i ? DAY_GAP : 0) + DAY_H + gridH(n, g), 0);
  // Not loaded yet: guess the number of days from the months seen so far.
  const n = Math.max(1, Math.min(count, Math.round(count / perDay)));
  const rows = Math.ceil(count / g.cols) + Math.floor(n / 2);
  return n * (DAY_H + DAY_GAP) - DAY_GAP + rows * g.rowH - g.gap;
}

export function VirtualTimeline({
  buckets,
  byDay,
  reversed = false,
  liveTitle = false,
  onOpen,
}: {
  /** Newest month first, as Immich returns them. */
  buckets: Bucket[];
  byDay: boolean;
  /** Oldest first, newest at the bottom. */
  reversed?: boolean;
  /** Phones: the month at the top goes into the page title (setLiveMonth) instead of sticky month headings. */
  liveTitle?: boolean;
  onOpen: (bucket: string, index: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const area = useScrollArea();
  const ordered = useMemo(() => (reversed ? [...buckets].reverse() : buckets), [buckets, reversed]);
  const look = useTileLook();
  const [width, setWidth] = useState(0);
  const [headerH, setHeaderH] = useState(48);
  const [range, setRange] = useState<Range>({ from: -1, to: window.innerHeight * 2.5 });
  const [days, setDays] = useState<Record<string, number[]>>({});

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { cols, gap } = look;
  const tile = width ? (width - gap * (cols - 1)) / cols : 0;
  const geo: Geometry = useMemo(() => ({ cols, gap, tile, rowH: tile + gap, headerH }), [cols, gap, tile, headerH]);

  const { months, total } = useMemo(() => {
    const known = Object.values(days);
    const perDay = known.length ? Math.max(1, known.flat().reduce((a, b) => a + b, 0) / known.flat().length) : 8;
    let top = 0;
    const months: MonthBox[] = ordered.map((b, index) => {
      const height = geo.headerH + bodyHeight(b.count, days[b.bucket], byDay, perDay, geo);
      const box = { ...b, index, top, height };
      top += height + MONTH_GAP;
      return box;
    });
    return { months, total: Math.max(0, top - MONTH_GAP) };
  }, [ordered, days, byDay, geo]);

  // Keep the photo at the top of the screen in place when heights change above it
  // (a month got loaded, tiles were pinch-zoomed, the window was resized).
  const anchor = useRef<{ bucket: string; frac: number } | null>(null);
  const monthsRef = useRef(months);
  monthsRef.current = months;
  // Newest at the bottom: while held at the end, stay at the end instead.
  useLayoutEffect(() => {
    const el = ref.current;
    if (area.frame?.stuck()) return area.frame.toBottom();
    const a = anchor.current;
    if (!el || !a) return;
    const m = months.find((x) => x.bucket === a.bucket);
    if (!m) return;
    const rel = area.rel(el);
    if (rel <= 0) return;
    const want = m.top + a.frac * m.height;
    if (Math.abs(want - rel) > 1) area.scrollBy(want - rel);
  }, [months, area]);

  // Which part of the timeline is on screen (plus a margin), rounded so that small
  // scroll steps do not re-render anything.
  // Layout effect: when the frame starts at the end, the rows there exist before the first paint.
  useLayoutEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const el = ref.current;
      if (!el) return;
      const vh = area.height();
      const rel = area.rel(el);
      const list = monthsRef.current;
      const m = rel > 0 ? list.find((x) => rel < x.top + x.height + MONTH_GAP) : undefined;
      anchor.current = m ? { bucket: m.bucket, frac: Math.max(0, (rel - m.top) / m.height) } : null;
      if (liveTitle) setLiveMonth((m ?? list[0])?.bucket ?? null);
      const step = 240;
      const from = Math.floor((rel - vh) / step) * step;
      const to = Math.ceil((rel + vh * 2) / step) * step;
      setRange((r) => (r.from === from && r.to === to ? r : { from, to }));
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    area.target.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      area.target.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [total, area, liveTitle]);
  useEffect(() => () => void (liveTitle && setLiveMonth(null)), [liveTitle]);

  const measureHeader = useCallback((el: HTMLElement | null) => {
    if (el && el.offsetHeight) setHeaderH((h) => (Math.abs(h - el.offsetHeight) > 0.5 ? el.offsetHeight : h));
  }, []);
  const onDays = useCallback((bucket: string, sizes: number[]) => {
    setDays((d) => (d[bucket] && d[bucket].join() === sizes.join() ? d : { ...d, [bucket]: sizes }));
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
              geo={geo}
              look={look}
              byDay={byDay}
              reversed={reversed}
              framed={!!area.frame}
              sticky={!liveTitle}
              newest={reversed ? m.index >= months.length - 2 : m.index < 2}
              lead={reversed ? m.index === months.length - 1 : m.index === 0}
              headerRef={m.index === 0 ? measureHeader : undefined}
              onDays={onDays}
              onOpen={onOpen}
            />
          ))}
      </div>
      <Scrubber months={months} total={total} timeline={ref} />
    </>
  );
}

type Look = ReturnType<typeof useTileLook>;
type Row = { key: string; top: number; start: number; n: number };
type DayHead = { key: string; top: number; day: string; n: number };

function Month({
  box,
  range,
  geo,
  look,
  byDay,
  reversed,
  framed,
  sticky,
  newest,
  lead,
  headerRef,
  onDays,
  onOpen,
}: {
  box: MonthBox;
  range: Range;
  geo: Geometry;
  look: Look;
  byDay: boolean;
  reversed: boolean;
  framed: boolean;
  sticky: boolean;
  /** One of the two newest months: loaded right away. */
  newest: boolean;
  /** The newest month: its photos on screen at the start load first. */
  lead: boolean;
  headerRef?: (el: HTMLElement | null) => void;
  onDays: (bucket: string, sizes: number[]) => void;
  onOpen: (bucket: string, index: number) => void;
}) {
  const { t, locale } = useT();
  const fast = useFastScroll();
  const bottom = box.top + box.height;
  const onScreen = bottom > range.from && box.top < range.to;
  // Month lists are small JSON: fetch a bit further ahead than tiles are drawn, but not
  // for every month that flies past – unless it stays on screen for a moment.
  const near = bottom > range.from - 1500 && box.top < range.to + 1500;
  const [lingered, setLingered] = useState(false);
  useEffect(() => {
    if (!onScreen || lingered) return;
    const h = window.setTimeout(() => setLingered(true), 220);
    return () => window.clearTimeout(h);
  }, [onScreen, lingered]);
  const q = useBucket(box.bucket, newest || lingered || (near && !fast));
  const list = useMemo(() => (reversed && q.data ? [...q.data].reverse() : q.data), [reversed, q.data]);

  const groups = useMemo(() => (byDay && list ? groupByDay(list) : null), [byDay, list]);
  useEffect(() => {
    if (groups) onDays(box.bucket, groups.map((g) => g.items.length));
  }, [groups, box.bucket, onDays]);

  const label = useMemo(
    () => dateText(new Date(box.bucket), locale, { month: "long", year: "numeric", timeZone: "UTC" }),
    [box.bucket, locale],
  );

  // Rows (and day headings) that fall into the visible range, relative to the section.
  const rows: Row[] = [];
  const heads: DayHead[] = [];
  if (onScreen) {
    const from = range.from - box.top;
    const to = range.to - box.top;
    const addRows = (top: number, start: number, n: number, prefix: string) => {
      const count = Math.ceil(n / geo.cols);
      const first = Math.max(0, Math.floor((from - top) / geo.rowH));
      const last = Math.min(count - 1, Math.floor((to - top) / geo.rowH));
      for (let r = first; r <= last; r++) rows.push({ key: `${prefix}${r}`, top: top + r * geo.rowH, start: start + r * geo.cols, n: Math.min(geo.cols, n - r * geo.cols) });
    };
    if (groups) {
      let top = geo.headerH;
      groups.forEach((g, i) => {
        if (i) top += DAY_GAP;
        const h = DAY_H + gridH(g.items.length, geo);
        if (top + h > from && top < to) {
          heads.push({ key: g.day, top, day: g.day, n: g.items.length });
          addRows(top + DAY_H, g.start, g.items.length, `${g.day}-`);
        }
        top += h;
      });
    } else {
      addRows(geo.headerH, 0, box.count, "r");
    }
  }

  return (
    <section id={monthId(box.bucket)} className="absolute inset-x-0 scroll-mt-2" style={{ top: box.top, height: box.height }}>
      <div
        ref={headerRef}
        // Solid bar in the page colour with a hairline: photos pass underneath it, the label stays readable
        // (no fading gradient – over pictures it made the month unreadable).
        className={`${sticky ? "sticky top-0 z-10 border-b border-line bg-bg" : ""} flex items-baseline justify-between px-4 pb-2 sm:px-1 ${framed ? "pt-2" : "pt-[max(0.5rem,env(safe-area-inset-top))]"}`}
      >
        <h2 className="font-display text-[19px] font-bold tracking-tight">{label}</h2>
        <span className="text-[12.5px] text-subtle">{t("photos.items", { n: formatNumber(box.count, locale) })}</span>
      </div>
      {heads.map((d) => (
        <div key={d.key} className="absolute inset-x-0 flex items-start justify-between px-4 sm:px-1" style={{ top: d.top, height: DAY_H }}>
          <h3 className="truncate text-[13.5px] leading-5 font-semibold text-muted">
            {dateText(new Date(d.day + "T12:00:00Z"), locale, { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })}
          </h3>
          <span className="text-[12px] leading-5 text-subtle">{formatNumber(d.n, locale)}</span>
        </div>
      ))}
      {rows.map((r) => {
        const assets = list?.slice(r.start, r.start + r.n);
        return (
          <div
            key={r.key}
            className="absolute inset-x-0 grid"
            style={{ top: r.top, height: geo.tile, gap: geo.gap, gridTemplateColumns: `repeat(${geo.cols}, minmax(0, 1fr))` }}
          >
            {assets
              ? assets.map((a, i) => (
                  <Tile
                    key={a.id}
                    asset={a}
                    defer
                    eager={lead && (reversed ? box.count - (r.start + i) <= 30 : r.start + i < 30)}
                    square={look.square}
                    size={look.size}
                    rounded={look.rounded}
                    onClick={() => onOpen(box.bucket, r.start + i)}
                  />
                ))
              : Array.from({ length: r.n }, (_, i) => <div key={i} className={look.rounded ? "aspect-square bg-surface-2 sm:rounded-lg" : "aspect-square bg-surface-2"} />)}
          </div>
        );
      })}
    </section>
  );
}

// ---- Scrubber ----------------------------------------------------------------------------

function Scrubber({ months, total, timeline }: { months: MonthBox[]; total: number; timeline: RefObject<HTMLDivElement | null> }) {
  const { t, locale } = useT();
  const area = useScrollArea();
  const track = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [pos, setPos] = useState(0); // 0..1
  const [trackH, setTrackH] = useState(0);
  const hide = useRef<number | undefined>(undefined);
  const worthIt = total > area.height() * 4;

  const span = () => Math.max(1, total - area.height() * 0.6);

  useEffect(() => {
    if (!worthIt) return;
    const onScroll = () => {
      const el = timeline.current;
      if (!el) return;
      const rel = area.rel(el);
      setPos(Math.min(1, Math.max(0, rel / span())));
      setActive(rel > 0);
      window.clearTimeout(hide.current);
      hide.current = window.setTimeout(() => setActive(false), 1600);
    };
    area.target.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      area.target.removeEventListener("scroll", onScroll);
      window.clearTimeout(hide.current);
    };
  }, [worthIt, total, area]); // eslint-disable-line react-hooks/exhaustive-deps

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
    if (timeline.current) area.scrollToRel(timeline.current, f * span());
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
  const label = current ? dateText(new Date(current.bucket), locale, { month: "short", year: "numeric", timeZone: "UTC" }) : "";
  const shown = active || dragging;

  const strip = (
    // The strip lets touches through to the photos; only the handle can be grabbed.
    <div
      ref={track}
      className={[
        "pointer-events-none right-0 z-20 w-11 select-none transition-opacity duration-300",
        area.frame
          ? `absolute top-10 ${area.frame.footer ? "bottom-16" : "bottom-3"}`
          : "fixed top-[calc(env(safe-area-inset-top)+3.5rem)] bottom-[calc(env(safe-area-inset-bottom)+5.5rem)] md:top-8 md:bottom-8",
        shown ? "opacity-100" : "opacity-0",
      ].join(" ")}
    >
      {years.map((y) => (
        <span
          key={y.year}
          className={`absolute right-10 -translate-y-1/2 rounded bg-bg/70 px-1 text-[10.5px] font-semibold text-subtle tabular-nums transition-opacity ${dragging ? "opacity-100" : "opacity-0"}`}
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
        className={`absolute right-0 flex h-14 w-11 -translate-y-1/2 touch-none items-center justify-end pr-1 ${shown ? "pointer-events-auto cursor-grab active:cursor-grabbing" : ""}`}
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
  // In a frame the strip sits on the frame's non-scrolling layer.
  return area.frame?.overlay ? createPortal(strip, area.frame.overlay) : strip;
}
