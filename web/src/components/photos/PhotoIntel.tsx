import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import {
  Banknote,
  CalendarPlus,
  Check,
  Contact,
  Copy,
  Globe,
  Languages,
  Mail,
  MapPin,
  Phone,
  QrCode,
  ScanText,
  Download,
  Scissors,
  Wifi,
  X,
} from "lucide-react";
import { Button, Modal, Spinner, cn } from "@/components/ui";
import { isIOS, needsShareSheet, shareFiles } from "@/lib/download";
import { useT } from "@/lib/i18n";
import { findCodes, readCode, type FoundCode } from "@/lib/ai/codes";
import { dateText } from "@/lib/intl";
import type { Asset } from "@/lib/photos";
import { TranslateSheet } from "./TranslateSheet";
import { CutoutLayer, useCutout, useHold } from "./Cutout";
import { findThings, headline, joinText, toParagraphs, readingOrder, toIcs, usePhotoText, type Finding, type TextLine } from "@/lib/photoText";

/**
 * What the photo viewer knows about the picture itself: its text (to select, copy) and phone numbers, addresses, dates
 * in it, and QR codes and barcodes. `usePhotoIntel` holds the state, `IntelLayer` lies on the photo and zooms with it, `IntelBar` floats above the
 * tool bar, `IntelSheet` shows what can be done with one of the findings.
 */

const copy = (text: string) =>
  navigator.clipboard?.writeText(text).then(
    () => true,
    () => false,
  ) ?? Promise.resolve(false);

const NONE: TextLine[] = [];

interface Code extends FoundCode {
  finding: Finding;
}
/** Codes of the photos seen, so going back does not read them again. */
const seenCodes = new Map<string, Code[]>();
const NO_CODES: Code[] = [];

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
    return {
      text,
      at,
      ordered: blocks.flat(2),
      paragraphs: toParagraphs(blocks),
      findings: findThings(text, Number.isNaN(taken.getTime()) ? new Date() : taken, headline(lines)),
    };
  }, [lines, ratio, created]);

  const [textFor, setTextFor] = useState<string | null>(null);
  const [open, setOpen] = useState<Finding | null>(null);

  const [codesOf, setCodesOf] = useState<{ id: string; codes: Code[] } | null>(null);
  /** The photo has loaded: look for codes once it stays on screen. */
  const settledId = useRef(id);
  settledId.current = id;
  const scan = useCallback(async (of: string, img: HTMLImageElement) => {
    let codes = seenCodes.get(of);
    if (!codes) {
      await new Promise((r) => setTimeout(r, 350));
      if (settledId.current !== of || !img.isConnected) return;
      codes = (await findCodes(img).catch(() => [])).map((c) => ({ ...c, finding: readCode(c.text) }));
      seenCodes.set(of, codes);
    }
    setCodesOf({ id: of, codes });
  }, []);
  const [translating, setTranslating] = useState(false);
  const cutout = useCutout(id);
  return {
    id,
    /** A Live Photo plays while it is held, so there the subject is lifted with the button only. */
    live: !!asset?.live,
    cutout,
    /** Something lies over the photo that a tap on it should close. */
    busy: (!!id && textFor === id && lines.length > 0) || !!cutout.state,
    leave: () => {
      window.getSelection()?.removeAllRanges();
      setTextFor(null);
      cutout.close();
    },
    ...page,
    textMode: !!id && textFor === id && lines.length > 0,
    setTextMode: (on: boolean) => {
      window.getSelection()?.removeAllRanges();
      cutout.close();
      setTextFor(on ? id : null);
    },
    codes: codesOf && codesOf.id === id ? codesOf.codes : NO_CODES,
    scan,
    open,
    setOpen,
    translating,
    setTranslating,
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
  const { id, scan } = intel;
  useEffect(() => {
    if (id && image.current) void scan(id, image.current);
  }, [id, scan, image]);
  // With a mouse, text can be selected right away; a finger first has to say so (button), its taps and swipes mean other things.
  const [mouse] = useState(() => window.matchMedia("(hover: hover) and (pointer: fine)").matches);
  const { textMode, cutout } = intel;
  useHold(image, !!id && !intel.live && !textMode && !cutout.state, () => {
    navigator.vibrate?.(10);
    void cutout.start();
  });
  if (!box) return null;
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
      <svg
        viewBox="0 0 1 1"
        preserveAspectRatio="none"
        className={cn("absolute inset-0 size-full fill-black/50 transition-opacity", textMode ? "opacity-100" : "opacity-0")}
      >
        <path
          fillRule="evenodd"
          d={`M0 0H1V1H0Z${intel.ordered.map(({ box: b }) => `M${b[0]} ${b[1]}L${b[2]} ${b[3]}L${b[4]} ${b[5]}L${b[6]} ${b[7]}Z`).join("")}`}
        />
      </svg>
      <CutoutLayer cutout={cutout} />
      {(textMode || (mouse && !cutout.state)) &&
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
                style={{
                  fontFamily: FONT,
                  fontSize: size,
                  lineHeight: `${p.height}px`,
                  transform: `scaleX(${p.width / Math.max(1, textWidth(line.text, size))})`,
                }}
              >
                {line.text}
              </span>
            </div>
          );
        })}
      {!cutout.state &&
        intel.codes.map((c, i) => {
          const xs = [c.box[0], c.box[2], c.box[4], c.box[6]];
          const ys = [c.box[1], c.box[3], c.box[5], c.box[7]];
          const x = Math.min(...xs) * box.w;
          const y = Math.min(...ys) * box.h;
          return (
            <button
              key={i}
              data-zoom-skip
              onClick={(e) => (e.stopPropagation(), intel.setOpen(c.finding))}
              aria-label={c.finding.label}
              title={c.finding.label}
              className="pointer-events-auto absolute rounded-md outline-2 outline-amber-400"
              style={{ left: x - 4, top: y - 4, width: Math.max(...xs) * box.w - x + 8, height: Math.max(8, Math.max(...ys) * box.h - y + 8) }}
            />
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

const ICONS: Record<Finding["kind"], typeof Phone> = {
  phone: Phone,
  mail: Mail,
  url: Globe,
  address: MapPin,
  date: CalendarPlus,
  wifi: Wifi,
  payment: Banknote,
  contact: Contact,
  text: QrCode,
};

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
  const hasText = intel.ordered.length > 0;
  if (!intel.id || !(visible || intel.busy)) return null;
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
      {intel.cutout.state && <CutoutButtons intel={intel} />}
      {!intel.cutout.state && (intel.textMode || intel.codes.length > 0) && (
        <div
          className="pointer-events-auto flex min-w-0 flex-1 gap-2 overflow-x-auto [scrollbar-width:none] md:pointer-events-none md:flex-wrap"
          // Sliding through the buttons must not turn to the next photo.
          onTouchStart={(e) => e.stopPropagation()}
          onTouchEnd={(e) => e.stopPropagation()}
        >
          {intel.codes.map((c, i) => {
            const Icon = ICONS[c.finding.kind];
            return (
              <Pill
                key={`code-${i}`}
                icon={<Icon className="size-4 shrink-0 text-amber-300" />}
                // Links open at once: the button shows where they lead. The code in the photo offers more.
                onClick={() => (c.finding.kind === "url" ? window.open(c.finding.href, "_blank", "noopener,noreferrer") : intel.setOpen(c.finding))}
              >
                {c.finding.label}
              </Pill>
            );
          })}
          {intel.textMode && (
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
          )}
          {intel.textMode && (
            <Pill icon={<Languages className="size-4 shrink-0" />} onClick={() => intel.setTranslating(true)}>
              {t("translate.action")}
            </Pill>
          )}
          {intel.textMode &&
            useful.map((f, i) => {
              const Icon = ICONS[f.kind];
              return (
                <Pill key={i} icon={<Icon className="size-4 shrink-0" />} onClick={() => intel.setOpen(f)}>
                  {f.label}
                </Pill>
              );
            })}
        </div>
      )}
      {!intel.cutout.state && !intel.textMode && (
        <Pill label={t("cutout.title")} icon={<Scissors className="size-5" />} onClick={() => void intel.cutout.start()} />
      )}
      {hasText && !intel.cutout.state && (
        <Pill active={intel.textMode} label={t("intel.text")} icon={<ScanText className="size-5" />} onClick={() => intel.setTextMode(!intel.textMode)} />
      )}
    </div>
  );
}

/** Progress, then what to do with the lifted subject. */
function CutoutButtons({ intel }: { intel: PhotoIntel }) {
  const { t } = useT();
  const { state, close, file } = intel.cutout;
  const [busy, setBusy] = useState<"copy" | "save" | null>(null);
  const [note, setNote] = useState<string | null>(null);
  if (!state) return null;
  const icon = (Icon: typeof Copy, on: boolean) => (on ? <Spinner className="size-4 shrink-0" /> : <Icon className="size-4 shrink-0" />);

  async function run(what: "copy" | "save") {
    if (busy) return;
    setBusy(what);
    setNote(null);
    try {
      if (what === "copy") {
        // Safari only lets a tap fill the clipboard when the item is created at once; the picture may follow.
        await navigator.clipboard.write([new ClipboardItem({ "image/png": file() })]);
        setNote(t("common.copied"));
      } else handOver(await file(), `${t("cutout.fileName")}.png`, "image/png", "save");
    } catch (err) {
      console.warn("[cutout]", err);
      setNote(t(what === "copy" ? "cutout.copyFailed" : "error.generic"));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center justify-center gap-2">
      {state.step === "done" ? (
        <>
          {state.parts.count > 1 && (
            <span className="flex w-full justify-center">
              <span className="rounded-full bg-black/60 px-3 py-1 text-center text-[13px]">{t("cutout.pick")}</span>
            </span>
          )}
          <Pill icon={note === t("common.copied") ? <Check className="size-4 shrink-0" /> : icon(Copy, busy === "copy")} onClick={() => void run("copy")}>
            {note ?? t("common.copy")}
          </Pill>
          <Pill icon={icon(Download, busy === "save")} onClick={() => void run("save")}>
            {t("cutout.save")}
          </Pill>
        </>
      ) : (
        <span className="flex h-10 min-w-0 items-center gap-2 rounded-full bg-[#2a2d36] px-4 text-[13.5px] font-medium shadow-lg" role="status">
          {state.step !== "failed" && <Spinner className="size-4 shrink-0" />}
          <span className="min-w-0 truncate">
            {state.step === "failed"
              ? state.message
              : state.step === "loading"
                ? t("cutout.loading", { percent: Math.round(state.progress * 100) })
                : t("cutout.searching")}
          </span>
        </span>
      )}
      <Pill label={t("common.close")} icon={<X className="size-5" />} onClick={close} />
    </div>
  );
}

// ---- One finding ------------------------------------------------------------------------------

const mapUrl = (query: string) =>
  isIOS() || /Mac/.test(navigator.platform)
    ? `https://maps.apple.com/?q=${encodeURIComponent(query)}`
    : `https://www.openstreetmap.org/search?query=${encodeURIComponent(query)}`;

/** Hands a small file over: share sheet in the installed iPhone app, otherwise a download the system opens. */
function handOver(content: string | Blob, name: string, type: string, purpose: "share" | "save" = "share") {
  const file = new File([content], name, { type });
  if (needsShareSheet() && navigator.canShare?.({ files: [file] })) return void shareFiles([file], purpose);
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
  if (intel.translating) return <TranslateSheet paragraphs={intel.paragraphs} onClose={() => intel.setTranslating(false)} />;
  if (!f) return null;
  const close = () => intel.setOpen(null);
  const rows = f.kind === "wifi" || f.kind === "payment" ? f.rows : null;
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
      {!rows && (
        <p className="mb-1 max-h-[40vh] overflow-y-auto text-[16px] font-medium break-words whitespace-pre-wrap select-text">
          {f.kind === "date" ? title : f.kind === "url" ? f.href : f.label}
        </p>
      )}
      {rows?.map((r) => (
        <CopyRow key={r.name} name={t(`intel.row.${r.name}`)} value={r.value} />
      ))}
      {f.kind === "date" && (
        <p className="text-[14px] text-muted">
          {dateText(f.entry.start, locale, {
            weekday: "long",
            day: "numeric",
            month: "long",
            year: "numeric",
            ...(f.entry.allDay ? {} : { hour: "2-digit", minute: "2-digit" }),
          })}
        </p>
      )}
      <div className="mt-5 grid gap-2">
        {f.kind === "phone" && link(f.href, t("intel.call"))}
        {f.kind === "mail" && link(f.href, t("intel.write"))}
        {f.kind === "url" && link(f.href, t("intel.openLink"), true)}
        {f.kind === "address" && link(mapUrl(f.query), t("intel.openMap"), true)}
        {f.kind === "date" && (
          <Button variant="primary" size="lg" onClick={() => (handOver(toIcs({ ...f.entry, title }, intel.text), "termin.ics", "text/calendar"), close())}>
            {t("intel.addEvent")}
          </Button>
        )}
        {f.kind === "contact" && (
          <Button variant="primary" size="lg" onClick={() => (handOver(f.card, "kontakt.vcf", "text/vcard"), close())}>
            {t("intel.addContact")}
          </Button>
        )}
        {!rows && (
          <Button size="lg" onClick={() => void copy(f.kind === "url" ? f.href : f.label).then(close)}>
            {t("common.copy")}
          </Button>
        )}
      </div>
    </Modal>
  );
}

function CopyRow({ name, value }: { name: string; value: string }) {
  const { t } = useT();
  const [done, setDone] = useState(false);
  return (
    <button onClick={() => void copy(value).then(setDone)} className="flex w-full items-center gap-3 border-b border-line py-2.5 text-left last:border-0">
      <span className="min-w-0 flex-1">
        <span className="block text-[12.5px] text-muted">{name}</span>
        <span className="block text-[16px] font-medium break-words">{value}</span>
      </span>
      {done ? <Check className="size-5 shrink-0 text-success" /> : <Copy className="size-5 shrink-0 text-muted" />}
      <span className="sr-only">{t(done ? "common.copied" : "common.copy")}</span>
    </button>
  );
}
