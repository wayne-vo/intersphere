import type { Finding } from "@/lib/photoText";

/** QR codes and barcodes in a picture (zxing-cpp as WebAssembly in a worker, on the device). */

export interface FoundCode {
  text: string;
  /** Corners as parts of the picture's width/height, like TextLine.box. */
  box: [number, number, number, number, number, number, number, number];
}

let worker: Worker | null = null;
let nextId = 1;
const waiting = new Map<number, (codes: FoundCode[]) => void>();

/** Enough to read a code that takes a tenth of the picture, and quick on phones. */
const MAX_SIDE = 1600;

export function findCodes(img: HTMLImageElement): Promise<FoundCode[]> {
  const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(img.naturalWidth * scale));
  c.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.drawImage(img, 0, 0, c.width, c.height);
  const image = g.getImageData(0, 0, c.width, c.height);
  c.width = c.height = 0;
  if (!worker) {
    worker = new Worker(new URL("./codes.worker.ts", import.meta.url), { type: "module", name: "intersphere-codes" });
    worker.onmessage = (e: MessageEvent<{ id: number; codes: FoundCode[] }>) => {
      waiting.get(e.data.id)?.(e.data.codes);
      waiting.delete(e.data.id);
    };
    worker.onerror = () => {
      worker?.terminate();
      worker = null;
      for (const done of waiting.values()) done([]);
      waiting.clear();
    };
  }
  const id = nextId++;
  return new Promise((resolve) => {
    waiting.set(id, resolve);
    worker!.postMessage({ id, image }, [image.data.buffer]);
  });
}

/** Values of "WIFI:S:name;P:secret;;" – `\` escapes the next character. */
function fields(s: string) {
  const out: Record<string, string> = {};
  for (const m of s.matchAll(/([A-Z]+):((?:\\.|[^\\;])*);/gi)) out[m[1].toUpperCase()] = m[2].replace(/\\(.)/g, "$1");
  return out;
}

const amount = (s: string) => /^([A-Z]{3})(\d+(?:\.\d+)?)$/.exec(s);

/** What a code says, as something to open or copy. */
export function readCode(text: string): Finding {
  const at = { start: 0, end: 0 };
  const s = text.trim();
  if (/^https?:\/\//i.test(s) && URL.canParse(s)) {
    const u = new URL(s);
    return { ...at, kind: "url", href: u.href, label: u.host.replace(/^www\./, "") + (u.pathname.length > 1 ? u.pathname : "") };
  }
  if (/^www\.\S+$/i.test(s) && URL.canParse(`https://${s}`)) return { ...at, kind: "url", href: `https://${s}`, label: s };
  if (/^tel:/i.test(s)) return { ...at, kind: "phone", href: s, label: s.slice(4) };
  if (/^mailto:/i.test(s)) return { ...at, kind: "mail", href: s, label: decodeURIComponentSafe(s.slice(7).split("?")[0]) };
  if (/^WIFI:/i.test(s)) {
    const f = fields(s.slice(5) + ";");
    const rows: { name: "network" | "password"; value: string }[] = [{ name: "network", value: f.S ?? "" }];
    if (f.P) rows.push({ name: "password", value: f.P });
    return { ...at, kind: "wifi", label: f.S ?? "", rows };
  }
  // GiroCode (EPC069-12): transfer details for a banking app.
  const lines = s.split(/\r?\n/);
  if (lines[0] === "BCD" && lines[3] === "SCT") {
    const sum = amount(lines[7] ?? "");
    const rows = [
      { name: "recipient" as const, value: lines[5] ?? "" },
      { name: "iban" as const, value: (lines[6] ?? "").replace(/(.{4})(?=.)/g, "$1 ") },
      { name: "amount" as const, value: sum ? `${Number(sum[2]).toFixed(2).replace(".", ",")} ${sum[1] === "EUR" ? "€" : sum[1]}` : "" },
      { name: "purpose" as const, value: lines[9] || lines[10] || "" },
    ].filter((r) => r.value);
    return { ...at, kind: "payment", label: [lines[5], sum && rows.find((r) => r.name === "amount")?.value].filter(Boolean).join(" · "), rows };
  }
  if (/^BEGIN:VCARD/i.test(s)) return { ...at, kind: "contact", label: /^FN[^:\n]*:(.+)$/im.exec(s)?.[1].trim() || "vCard", card: s };
  return { ...at, kind: "text", label: s };
}

function decodeURIComponentSafe(s: string) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
