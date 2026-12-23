import { useQuery } from "@tanstack/react-query";
import { api } from "./api";

/** Text in photos: Immich's text recognition (≥ 2.2), put into reading order, and what can be done with it. */

export interface TextLine {
  text: string;
  /** Corners as parts of the picture's width/height: top left, top right, bottom right, bottom left. */
  box: [number, number, number, number, number, number, number, number];
}

export function usePhotoText(id: string | null) {
  return useQuery({
    queryKey: ["photos", "text", id],
    queryFn: () => api<{ lines: TextLine[] }>(`/photos/assets/${id}/text`),
    enabled: !!id,
    staleTime: 10 * 60_000,
  });
}

// ---- Reading order --------------------------------------------------------------------

interface Item {
  line: TextLine;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** A paragraph-like group: rows from top to bottom, each with its parts from left to right. */
export type TextBlock = TextLine[][];

const median = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1] ?? 0;
const height = (i: Item) => i.y1 - i.y0;

/** Groups what lies on one line of the page. */
function toRows(items: Item[]): Item[][] {
  const rows: { mid: number; h: number; items: Item[] }[] = [];
  for (const it of [...items].sort((a, b) => a.y0 + a.y1 - b.y0 - b.y1)) {
    const mid = (it.y0 + it.y1) / 2;
    const row = rows.at(-1);
    if (row && Math.abs(mid - row.mid) < Math.min(row.h, height(it)) * 0.5) row.items.push(it);
    else rows.push({ mid, h: height(it), items: [it] });
  }
  return rows.map((r) => r.items.sort((a, b) => a.x0 - b.x0));
}

/** Gap between groups of intervals that no interval covers; the widest one wins. */
function gap(spans: [number, number][]): { at: number; size: number } | null {
  let best: { at: number; size: number } | null = null;
  let end = -Infinity;
  for (const [a, b] of [...spans].sort((p, q) => p[0] - q[0])) {
    if (end > -Infinity && a - end > (best?.size ?? 0)) best = { at: (a + end) / 2, size: a - end };
    end = Math.max(end, b);
  }
  return best;
}

/** Splits at wide gaps: between paragraphs, and between columns of running text (not the columns of a bill). */
function split(items: Item[], depth = 0): Item[][] {
  if (items.length < 2 || depth > 12) return [items];
  const h = median(items.map(height));
  const column = gap(items.map((i) => [i.x0, i.x1]));
  if (column && column.size > h * 0.8) {
    const left = items.filter((i) => i.x1 <= column.at);
    const right = items.filter((i) => i.x0 >= column.at);
    const running = (g: Item[]) => g.length >= 2 && median(g.map((i) => i.line.text.length)) >= 14;
    if (running(left) && running(right)) return [...split(left, depth + 1), ...split(right, depth + 1)];
  }
  const para = gap(items.map((i) => [i.y0, i.y1]));
  if (para && para.size > h * 0.9) {
    return [...split(items.filter((i) => i.y1 <= para.at), depth + 1), ...split(items.filter((i) => i.y0 >= para.at), depth + 1)];
  }
  return [items];
}

/** `ratio` = width / height of the picture, so distances in both directions compare. */
export function readingOrder(lines: TextLine[], ratio: number): TextBlock[] {
  const items = lines.map((line) => {
    const b = line.box;
    const xs = [b[0], b[2], b[4], b[6]].map((v) => v * ratio);
    const ys = [b[1], b[3], b[5], b[7]];
    return { line, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
  });
  return split(items)
    .filter((g) => g.length)
    .map((g) => toRows(g).map((r) => r.map((i) => i.line)));
}

/** Plain text of the blocks, and where in it every line sits. */
export function joinText(blocks: TextBlock[]) {
  let text = "";
  const at = new Map<TextLine, number>();
  blocks.forEach((rows, bi) => {
    if (bi) text += "\n\n";
    rows.forEach((row, ri) => {
      if (ri) text += "\n";
      row.forEach((line, i) => {
        if (i) text += " ";
        at.set(line, text.length);
        text += line.text;
      });
    });
  });
  return { text, at };
}

/** Running text for translation: rows that were only broken to fit are joined again; "" stands between blocks. */
export function toParagraphs(blocks: TextBlock[]): string[] {
  const out: string[] = [];
  const right = (row: TextLine[]) => Math.max(...row.map((l) => Math.max(l.box[2], l.box[4])));
  const left = (row: TextLine[]) => Math.min(...row.map((l) => Math.min(l.box[0], l.box[6])));
  blocks.forEach((rows, bi) => {
    if (bi) out.push("");
    const x0 = Math.min(...rows.map(left));
    const x1 = Math.max(...rows.map(right));
    rows.forEach((row, i) => {
      const text = row.map((l) => l.text).join(" ");
      const before = rows[i - 1];
      const last = before ? out[out.length - 1] : "";
      // The row before is full, does not end a sentence, and this one does not look like an item of a list.
      const goesOn =
        before &&
        before.length === 1 &&
        row.length === 1 &&
        right(before) - x0 > (x1 - x0) * 0.75 &&
        !/[.!?:;。！？]$/.test(last) &&
        !/^([-–•*·]|\d+[.)]\s)/.test(text);
      if (!goesOn) out.push(text);
      else if (/\p{L}-$/u.test(last) && /^\p{Ll}/u.test(text)) out[out.length - 1] = last.slice(0, -1) + text;
      else out[out.length - 1] = last + (/[\u3040-\u30ff\u4e00-\u9fff]$/.test(last) ? "" : " ") + text;
    });
  });
  return out;
}

// ---- Phone numbers, addresses, dates … ----------------------------------------------------

export interface CalendarEntry {
  title: string;
  /** Local wall time. */
  start: Date;
  /** Without a time of day. */
  allDay: boolean;
}

export type Finding = { start: number; end: number; label: string } & (
  | { kind: "url"; href: string }
  | { kind: "mail"; href: string }
  | { kind: "phone"; href: string }
  | { kind: "address"; query: string }
  | { kind: "date"; entry: CalendarEntry }
  // From QR codes and barcodes (lib/ai/codes.ts).
  | { kind: "wifi" | "payment"; rows: { name: "network" | "password" | "recipient" | "iban" | "amount" | "purpose"; value: string }[] }
  | { kind: "contact"; card: string }
  | { kind: "text" }
);

const TLD = "de|com|org|net|eu|at|ch|info|io|app|shop|fr|it|nl|es|pl|dk|be|lu|uk|co\\.uk|me|dev|tv|berlin|hamburg|bayern|koeln";
const URL_RE = new RegExp(`(?<![@\\w.-])(?:https?:\\/\\/[^\\s<>"“”]+|(?:www\\.)?(?:[a-zäöüß0-9](?:[a-zäöüß0-9-]*[a-zäöüß0-9])?\\.)+(?:${TLD})(?![\\w@-]|\\.\\w)(?:\\/[^\\s<>"“”]*)?)`, "gi");
const MAIL_RE = /[\w.+-]+@[a-z0-9äöüß](?:[a-z0-9äöüß-]*[a-z0-9äöüß])?(?:\.[a-z0-9äöüß-]+)+/gi;
const PHONE_RE = /(?<![\w+.,/-])(?:\+\s?\d|\(0\d|0)[\d \t()/.–-]{5,22}\d(?![\w])/g;
const PHONE_LABEL = /(?:tel(?:efon|\.)?|fon|phone|mobil|mobile|handy|fax|call|hotline|ruf|☎|📞)\s*(?:nr\.?|nummer)?\s*[.:]*\s*$/i;

const STREET_DE = "[A-ZÄÖÜ][\\wäöüß.'-]*(?:[ -][A-ZÄÖÜa-zäöüß][\\wäöüß.'-]*){0,3}?[ -]?(?:[Ss]tra(?:ß|ss)e|[Ss]tr\\.?|[Ww]eg|[Pp]latz|[Aa]llee|[Gg]asse|[Rr]ing|[Dd]amm|[Uu]fer|[Cc]haussee|[Mm]arkt|[Ss]teig|[Pp]fad|[Hh]of)";
const NUMBER = "\\d{1,4}(?:\\s?[a-zA-Z](?![\\w]))?(?:\\s?[-–/]\\s?\\d{1,4}\\s?[a-z]?)?";
const TOWN = "(?:[ADCH]{1,2}-)?\\d{4,5} [A-ZÄÖÜ][\\wäöüß.-]*(?:[ -](?:[A-ZÄÖÜ(][\\wäöüß.)-]*|am|an der|im|in der|bei|ob der|vor der))*";
const ADDRESS_RE = new RegExp(`${STREET_DE} ?${NUMBER}(?:\\s*[,·|•-]?\\s+${TOWN})?`, "g");
const ADDRESS_EN = /\d{1,5} (?:[A-Z][\w'.]*\s){1,4}(?:Street|St|Road|Rd|Avenue|Ave|Lane|Ln|Drive|Dr|Boulevard|Blvd|Square|Sq|Court|Ct)\b\.?(?:,?\s+[A-Z][\w ]+?(?:,?\s+(?:[A-Z]{2} \d{5}|[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2})))?/g;

const MONTHS: Record<string, number> = {
  jan: 0, januar: 0, january: 0, jänner: 0, feb: 1, februar: 1, february: 1, mär: 2, mrz: 2, märz: 2, maerz: 2, mar: 2, march: 2, apr: 3, april: 3, mai: 4, may: 4,
  jun: 5, juni: 5, june: 5, jul: 6, juli: 6, july: 6, aug: 7, august: 7, sep: 8, sept: 8, september: 8, okt: 9, oktober: 9, oct: 9, october: 9, nov: 10, november: 10, dez: 11, dezember: 11, dec: 11, december: 11,
};
const MONTH = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join("|");
const YEAR = "(?:20\\d\\d|19\\d\\d)";
const DATE_RES = [
  // 24.12.2026 · 24.12.26 · 24.12.
  { re: new RegExp(`(?<![\\d.,])(\\d{1,2})\\. ?(\\d{1,2})\\.(?: ?(${YEAR}|\\d\\d)(?![\\d.,]*\\d)|(?![\\d]))`, "g"), pick: (m: RegExpExecArray) => [m[1], m[2], m[3]] },
  // 24. Dezember 2026 · 24 Dec
  { re: new RegExp(`(?<![\\d.,])(\\d{1,2})\\.? ?(${MONTH})\\b\\.?,?(?: (${YEAR}))?`, "gi"), pick: (m: RegExpExecArray) => [m[1], m[2], m[3]] },
  // December 24, 2026
  { re: new RegExp(`\\b(${MONTH})\\.? (\\d{1,2})(?:st|nd|rd|th)?(?!\\d)(?:,? (${YEAR}))?`, "gi"), pick: (m: RegExpExecArray) => [m[2], m[1], m[3]] },
  // 2026-12-24
  { re: new RegExp(`(?<![\\d-])(${YEAR})-(\\d\\d)-(\\d\\d)(?![\\d-])`, "g"), pick: (m: RegExpExecArray) => [m[3], m[2], m[1]] },
];
const TIME_RE = /(?<![\d.,])([01]?\d|2[0-4])(?:[:.]([0-5]\d))? ?(uhr|h\b|a\.?m\b|p\.?m\b)|(?<![\d.,])([01]?\d|2[0-3]):([0-5]\d)(?![\d:])/i;

/** A date as written, `near` (when the photo was taken) fills in a missing year: the next such day. */
function toDate(day: string, month: string, year: string | undefined, near: Date): Date | null {
  const d = Number(day);
  const m = /^\d+$/.test(month) ? Number(month) - 1 : MONTHS[month.toLowerCase()];
  if (m === undefined || m < 0 || m > 11 || d < 1 || d > 31) return null;
  let y = year ? Number(year) + (year.length === 2 ? 2000 : 0) : near.getFullYear();
  if (!year && new Date(y, m, d + 1).getTime() < near.getTime()) y++;
  const date = new Date(y, m, d);
  return date.getMonth() === m ? date : null;
}

/** Everything in the text that can be opened, called, looked up or put into the calendar. */
export function findThings(text: string, near: Date, title: string): Finding[] {
  const found: Finding[] = [];
  const free = (a: number, b: number) => found.every((f) => b <= f.start || a >= f.end);
  const add = (f: Finding) => {
    if (free(f.start, f.end)) found.push(f);
  };
  for (const m of text.matchAll(MAIL_RE)) add({ kind: "mail", start: m.index, end: m.index + m[0].length, label: m[0], href: `mailto:${m[0]}` });
  for (const m of text.matchAll(URL_RE)) {
    const s = m[0].replace(/[.,;:!?)\]}'"]+$/, "");
    const href = /^https?:/i.test(s) ? s : `https://${s}`;
    if (URL.canParse(href)) add({ kind: "url", start: m.index, end: m.index + s.length, label: s, href });
  }
  for (const { re, pick } of DATE_RES) {
    for (const m of text.matchAll(re)) {
      const [d, mo, y] = pick(m as RegExpExecArray);
      const start = toDate(d, mo, y, near);
      if (!start) continue;
      const end = m.index + m[0].trimEnd().length;
      // A time close behind it (same or next row) belongs to it.
      const time = TIME_RE.exec(text.slice(end, end + 40).split("\n").slice(0, 2).join("\n"));
      if (time) {
        const half = time[3]?.toLowerCase().replace(/\./g, "");
        let h = Number(time[1] ?? time[4]);
        if (half === "pm" && h < 12) h += 12;
        if (half === "am" && h === 12) h = 0;
        start.setHours(h, Number(time[2] ?? time[5] ?? 0));
      }
      add({ kind: "date", start: m.index, end, label: m[0].trim(), entry: { title, start, allDay: !time } });
    }
  }
  for (const re of [ADDRESS_RE, ADDRESS_EN]) {
    for (const m of text.matchAll(re)) add({ kind: "address", start: m.index, end: m.index + m[0].length, label: m[0].replace(/\s*\n\s*/g, ", ").replace(/,\s*,/g, ","), query: m[0].replace(/\s+/g, " ") });
  }
  for (const m of text.matchAll(PHONE_RE)) {
    const s = m[0];
    const digits = s.replace(/\D/g, "");
    const labelled = PHONE_LABEL.test(text.slice(Math.max(0, m.index - 20), m.index));
    // Long bare numbers are mostly order or customer numbers.
    if (digits.length < 6 || digits.length > 15 || (!labelled && !s.startsWith("+") && (digits.length < 7 || !/\d[ \t()/.–-]+\d/.test(s)))) continue;
    if (/\d{1,2}\.\d{1,2}\.\d{2,4}/.test(s)) continue;
    // "+49 (0) 30 …": the zero is not dialled from abroad.
    const number = s.startsWith("+") ? `+${s.replace(/\(0\)/, "").replace(/\D/g, "")}` : digits;
    add({ kind: "phone", start: m.index, end: m.index + s.length, label: s.trim(), href: `tel:${number}` });
  }
  return found.sort((a, b) => a.start - b.start);
}

/** Calendar file for one entry (an hour long, or the whole day). */
export function toIcs({ title, start, allDay }: CalendarEntry, note: string) {
  const two = (n: number) => String(n).padStart(2, "0");
  const day = (d: Date) => `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}`;
  // Without a zone: the time meant is the local one, wherever that is.
  const stamp = (d: Date) => `${day(d)}T${two(d.getHours())}${two(d.getMinutes())}00`;
  const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/([,;])/g, "\\$1").replace(/\r?\n/g, "\\n");
  const end = new Date(start);
  if (allDay) end.setDate(end.getDate() + 1);
  else end.setHours(end.getHours() + 1);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Intersphere//DE",
    "BEGIN:VEVENT",
    `UID:${crypto.randomUUID()}@intersphere`,
    `DTSTAMP:${new Date().toISOString().replace(/[-:]|\.\d+/g, "")}`,
    allDay ? `DTSTART;VALUE=DATE:${day(start)}` : `DTSTART:${stamp(start)}`,
    allDay ? `DTEND;VALUE=DATE:${day(end)}` : `DTEND:${stamp(end)}`,
    `SUMMARY:${esc(title)}`,
    `DESCRIPTION:${esc(note)}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  // Lines may hold 75 bytes; 36 characters fit even if every one takes two.
  return lines.map((l) => l.match(/.{1,36}/gsu)!.join("\r\n ")).join("\r\n") + "\r\n";
}

/** The most prominent line: a sensible name for a calendar entry. */
export function headline(lines: TextLine[]) {
  const size = (l: TextLine) => Math.hypot(l.box[6] - l.box[0], l.box[7] - l.box[1]);
  const words = lines.filter((l) => /\p{L}{3}/u.test(l.text));
  return words.reduce<TextLine | null>((a, l) => (!a || size(l) > size(a) * 1.05 ? l : a), null)?.text.trim().slice(0, 120) ?? "";
}
