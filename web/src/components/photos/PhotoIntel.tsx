import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { CalendarPlus, Check, Copy, Globe, Mail, MapPin, Phone, ScanText } from "lucide-react";
import { Button, Modal, cn } from "@/components/ui";
import { isIOS, needsShareSheet, shareFiles } from "@/lib/download";
import { useT } from "@/lib/i18n";
import { dateText } from "@/lib/intl";
import type { Asset } from "@/lib/photos";
import { findThings, headline, joinText, readingOrder, toIcs, usePhotoText, type Finding, type TextLine } from "@/lib/photoText";

/**
 * What the photo viewer knows about the picture itself: its text (to select, copy) and phone numbers, addresses, dates
 * in it. `usePhotoIntel` holds the state, `IntelLayer` lies on the photo and zooms with it, `IntelBar` floats above the
 * tool bar, `IntelSheet` shows what can be done with one of the findings.
 */

const copy = (text: string) => navigator.clipboard?.writeText(text).then(
  () => true,
  () => false,
) ?? Promise.resolve(false);

const NONE: TextLine[] = [];

export function usePhotoIntel(asset: Asset | undefined) {
  const id = asset?.type === "IMAGE" ? asset.id : null;
  // Asked only for photos somebody looks at, not for each one flicked past.
  const [settled, setSettled] = useState<string | null>(null);
  useEffect(() => {
    if (!id) return;
    const timer = setTimeout(() => setSettled(id), 250);
    return () => clearTimeout(timer);
  }, [id]);
  const lines = usePhotoText(id && settled === id ? id : null).data?.lines ?? NONE;
  const ratio = asset?.ratio || 1;
  const created = asset?.createdAt;
  const page = useMemo(() => {
    const blocks = readingOrder(lines, ratio);
    const { text, at } = joinText(blocks);
    const taken = created ? new Date(created) : new Date();
    return { text, at, ordered: blocks.flat(2), findings: findThings(text, Number.isNaN(taken.getTime()) ? new Date() : taken, headline(lines)) };
  }, [lines, ratio, created]);

  const [textFor, setTextFor] = useState<string | null>(null);
  const [open, setOpen] = useState<Finding | null>(null);
  return {
    id,
    ...page,
    textMode: !!id && textFor === id && lines.length > 0,
    setTextMode: (on: boolean) => {
      window.getSelection()?.removeAllRanges();
      setTextFor(on ? id : null);
    },
    open,
    setOpen,
  };
}
export type PhotoIntel = ReturnType<typeof usePhotoIntel>;

/** True while text is selected: a swipe then belongs to the selection. */
export const hasTextSelection = () => !!window.getSelection()?.toString();

// ---- On the photo ------------------------------------------------------------------------

let measure: CanvasRenderingContext2D | null = null;
const FONT = "system-ui, sans-serif";
function textWidth(text: string, size: number) {
  measure ??= document.createElement("canvas").getContext("2d")!;
  measure.font = `${size}px ${FONT}`;
  return measure.measureText(text).width;
}

/** Position of a line in the picture (w × h in CSS pixels), from character `a` to `b` of its text. */
function place(line: TextLine, w: number, h: number, a = 0, b = line.text.length) {
  const [x1, y1, x2, y2, , , x4, y4] = line.box;
  const n = Math.max(1, line.text.length);
  const dx = (x2 - x1) * w;
  const dy = (y2 - y1) * h;
  const length = Math.hypot(dx, dy);
  return {
    left: x1 * w + (dx * a) / n,
    top: y1 * h + (dy * a) / n,
    width: (length * (b - a)) / n,
    height: Math.max(4, Math.hypot((x4 - x1) * w, (y4 - y1) * h)),
    angle: Math.atan2(dy, dx),
  };
}

/** Lies exactly on the `<img>` it is given and is zoomed with it (child of Zoomable). */
export function IntelLayer({ intel, image }: { intel: PhotoIntel; image: RefObject<HTMLImageElement | null> }) {
  const [box, setBox] = useState<{ left: number; top: number; w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const img = image.current;
    if (!img) return;
    const read = () => setBox(img.offsetWidth ? { left: img.offsetLeft, top: img.offsetTop, w: img.offsetWidth, h: img.offsetHeight } : null);
    read();
    const seen = new ResizeObserver(read);
    seen.observe(img);
    if (img.offsetParent) seen.observe(img.offsetParent);
    return () => seen.disconnect();
  }, [image]);
  // With a mouse, text can be selected right away; a finger first has to say so (button), its taps and swipes mean other things.
  const [mouse] = useState(() => window.matchMedia("(hover: hover) and (pointer: fine)").matches);
  if (!box) return null;
  const { textMode } = intel;
  return (
    <div
      className="pointer-events-none absolute"
      style={{ left: box.left, top: box.top, width: box.w, height: box.h }}
      // Clicks on text and findings are not meant for the photo (which shows/hides the bars).
      onClick={(e) => (textMode || hasTextSelection()) && e.stopPropagation()}
      // Holding text selects it, it does not play the Live Photo; sliding over it does not turn the page.
      onTouchStart={(e) => textMode && e.stopPropagation()}
    >
      {/* Everything but the text is darkened. */}
      <svg viewBox="0 0 1 1" preserveAspectRatio="none" className={cn("absolute inset-0 size-full fill-black/50 transition-opacity", textMode ? "opacity-100" : "opacity-0")}>
        <path fillRule="evenodd" d={`M0 0H1V1H0Z${intel.ordered.map(({ box: b }) => `M${b[0]} ${b[1]}L${b[2]} ${b[3]}L${b[4]} ${b[5]}L${b[6]} ${b[7]}Z`).join("")}`} />
      </svg>
      {(textMode || mouse) &&
        intel.ordered.map((line, i) => {
          const p = place(line, box.w, box.h);
          const size = p.height * 0.82;
          return (
            <div
              key={i}
              data-zoom-skip
              className="pointer-events-auto absolute cursor-text overflow-hidden select-text"
              style={{ left: p.left, top: p.top, width: p.width, height: p.height, transform: `rotate(${p.angle}rad)`, transformOrigin: "0 0" }}
            >
              <span
                className="absolute top-0 left-0 origin-top-left whitespace-pre text-transparent selection:bg-sky-400/50 selection:text-transparent"
                style={{ fontFamily: FONT, fontSize: size, lineHeight: `${p.height}px`, transform: `scaleX(${p.width / Math.max(1, textWidth(line.text, size))})` }}
              >
                {line.text}
              </span>
            </div>
          );
        })}
      {textMode &&
        intel.findings.flatMap((f, fi) =>
          intel.ordered.map((line, li) => {
            const from = intel.at.get(line)!;
            const a = Math.max(0, f.start - from);
            const b = Math.min(line.text.length, f.end - from);
            if (b <= a) return null;
            const p = place(line, box.w, box.h, a, b);
            return (
              <button
                key={`${fi}-${li}`}
                data-zoom-skip
                onClick={() => !hasTextSelection() && intel.setOpen(f)}
                aria-label={f.label}
                className="pointer-events-auto absolute border-b-2 border-sky-500 hover:bg-sky-400/25"
                style={{ left: p.left, top: p.top, width: p.width, height: p.height, transform: `rotate(${p.angle}rad)`, transformOrigin: "0 0" }}
              />
            );
          }),
        )}
    </div>
  );
}

// ---- Above the tool bar --------------------------------------------------------------------

const ICONS: Record<Finding["kind"], typeof Phone> = { phone: Phone, mail: Mail, url: Globe, address: MapPin, date: CalendarPlus };

function Pill({ onClick, icon, active, children, label }: { onClick: () => void; icon: ReactNode; active?: boolean; children?: ReactNode; label?: string }) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      title={label}
      aria-pressed={active}
      className={cn(
        "pointer-events-auto flex h-10 max-w-full min-w-10 shrink-0 items-center justify-center gap-2 rounded-full px-3 text-[13.5px] font-medium shadow-lg",
        active ? "bg-white text-black" : "bg-[#2a2d36] text-white hover:bg-[#383c47]",
      )}
    >
      {icon}
      {children && <span className="min-w-0 truncate">{children}</span>}
    </button>
  );
}

/** `aboveTools`: on phones the tool bar lies over the photo area, the buttons go above it. */
export function IntelBar({ intel, visible, aboveTools }: { intel: PhotoIntel; visible: boolean; aboveTools: boolean }) {
  const { t } = useT();
  const [copied, setCopied] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  if (!intel.ordered.length || !(visible || intel.textMode)) return null;
  // Dates that are over (receipts, letters) stay tappable in the text, but need no button.
  const today = new Date().setHours(0, 0, 0, 0);
  const useful = intel.findings.filter((f) => f.kind !== "date" || f.entry.start.getTime() >= today).slice(0, 4);
  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className={cn(
        "pointer-events-none absolute inset-x-3 z-10 flex items-end justify-end gap-2 md:bottom-[max(1rem,env(safe-area-inset-bottom))]",
        aboveTools ? "bottom-[calc(max(0.5rem,env(safe-area-inset-bottom))+3.75rem)]" : "bottom-3",
      )}
    >
      {intel.textMode && (
        <div
          className="pointer-events-auto flex min-w-0 flex-1 gap-2 overflow-x-auto [scrollbar-width:none] md:pointer-events-none md:flex-wrap"
          // Sliding through the buttons must not turn to the next photo.
          onTouchStart={(e) => e.stopPropagation()}
          onTouchEnd={(e) => e.stopPropagation()}
        >
          <Pill
            icon={copied ? <Check className="size-4 shrink-0" /> : <Copy className="size-4 shrink-0" />}
            onClick={() =>
              void copy(intel.text).then((ok) => {
                setCopied(ok);
                window.clearTimeout(timer.current);
                timer.current = window.setTimeout(() => setCopied(false), 2000);
              })
            }
          >
            {copied ? t("common.copied") : t("intel.copyAll")}
          </Pill>
          {useful.map((f, i) => {
            const Icon = ICONS[f.kind];
            return (
              <Pill key={i} icon={<Icon className="size-4 shrink-0" />} onClick={() => intel.setOpen(f)}>
                {f.label}
              </Pill>
            );
          })}
        </div>
      )}
      <Pill active={intel.textMode} label={t("intel.text")} icon={<ScanText className="size-5" />} onClick={() => intel.setTextMode(!intel.textMode)} />
    </div>
  );
}

// ---- One finding ------------------------------------------------------------------------------

const mapUrl = (query: string) =>
  isIOS() || /Mac/.test(navigator.platform) ? `https://maps.apple.com/?q=${encodeURIComponent(query)}` : `https://www.openstreetmap.org/search?query=${encodeURIComponent(query)}`;

function toCalendar(f: Extract<Finding, { kind: "date" }>, note: string, title: string) {
  const file = new File([toIcs({ ...f.entry, title }, note)], "termin.ics", { type: "text/calendar" });
  if (needsShareSheet() && navigator.canShare?.({ files: [file] })) return void shareFiles([file], "share");
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Render outside the viewer's element: its swipe handlers would otherwise get the sheet's touches. */
export function IntelSheet({ intel }: { intel: PhotoIntel }) {
  const { t, locale } = useT();
  const f = intel.open;
  if (!f) return null;
  const close = () => intel.setOpen(null);
  const title = f.kind === "date" ? f.entry.title || t("intel.event") : "";
  const link = (href: string, label: string, external = false) => (
    <a
      href={href}
      onClick={close}
      {...(external ? { target: "_blank", rel: "noreferrer noopener" } : {})}
      className="flex h-12 items-center justify-center rounded-2xl bg-accent-gradient px-5 text-[15px] font-semibold text-accent-fg"
    >
      {label}
    </a>
  );
  return (
    <Modal open onClose={close} title={t(`intel.kind.${f.kind}`)}>
      <p className="mb-1 text-[16px] font-medium break-words">{f.kind === "date" ? title : f.label}</p>
      {f.kind === "date" && (
        <p className="text-[14px] text-muted">
          {dateText(f.entry.start, locale, { weekday: "long", day: "numeric", month: "long", year: "numeric", ...(f.entry.allDay ? {} : { hour: "2-digit", minute: "2-digit" }) })}
        </p>
      )}
      <div className="mt-5 grid gap-2">
        {f.kind === "phone" && link(f.href, t("intel.call"))}
        {f.kind === "mail" && link(f.href, t("intel.write"))}
        {f.kind === "url" && link(f.href, t("intel.openLink"), true)}
        {f.kind === "address" && link(mapUrl(f.query), t("intel.openMap"), true)}
        {f.kind === "date" && <Button variant="primary" size="lg" onClick={() => (toCalendar(f, intel.text, title), close())}>{t("intel.addEvent")}</Button>}
        <Button size="lg" onClick={() => void copy(f.label).then(close)}>
          {t("common.copy")}
        </Button>
      </div>
    </Modal>
  );
}
