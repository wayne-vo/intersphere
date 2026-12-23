import type { Box, Clip, Film, Shot } from "./plan";
import { visibleShare } from "./plan";

/**
 * Draws the film at any moment onto a canvas. The player and the saved video use the same code, so both look
 * the same. Only plain 2D drawing: Safari knows no canvas filters.
 */

/** A picture ready to be drawn. */
export interface Picture {
  source: CanvasImageSource;
  width: number;
  height: number;
  /** The same tiny and blurred, for the space around pictures that do not fit. */
  backdrop?: HTMLCanvasElement;
}

export interface FilmTexts {
  title: string;
  subtitle: string;
  /** Lines at the end (credit of the song). */
  credit: string[];
}

type Ctx = CanvasRenderingContext2D;

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (x: number) => ((x = clamp(x)), x * x * (3 - 2 * x));
const out = (x: number) => 1 - (1 - clamp(x)) ** 3;
const mix = (a: number, b: number, p: number) => a + (b - a) * p;

/** A picture fills the screen as long as at least this much of it stays visible (a normal wide photo on a phone: 0.4). */
const FILLS = 0.35;

export function makeBackdrop(source: CanvasImageSource, width: number, height: number): HTMLCanvasElement {
  // Down to a few pixels and up again in steps: soft like a blur, and cheap.
  let from: CanvasImageSource = source;
  let canvas!: HTMLCanvasElement;
  for (const size of [128, 40, 14, 40, 128, 384]) {
    canvas = document.createElement("canvas");
    const k = size / Math.max(width, height);
    canvas.width = Math.max(1, Math.round(width * k));
    canvas.height = Math.max(1, Math.round(height * k));
    const c = canvas.getContext("2d")!;
    c.imageSmoothingQuality = "high";
    c.drawImage(from, 0, 0, canvas.width, canvas.height);
    from = canvas;
  }
  const c = canvas.getContext("2d")!;
  c.fillStyle = "rgba(0,0,0,.35)";
  c.fillRect(0, 0, canvas.width, canvas.height);
  return canvas;
}

/** Fills a rectangle with a picture: `zoom` 1 = just fills it, `pan` moves along what is cut off, faces stay visible. */
function cover(c: Ctx, p: Picture, x: number, y: number, w: number, h: number, zoom: number, pan: [number, number], faces?: Box) {
  const k = Math.max(w / p.width, h / p.height) * zoom;
  const sw = w / k;
  const sh = h / k;
  const place = (size: number, part: number, move: number, from?: number, to?: number) => {
    const room = size - part;
    let at = room * clamp(0.5 + move * 0.5);
    if (from !== undefined && to !== undefined) {
      const a = from * size;
      const b = to * size;
      const edge = Math.min(part * 0.08, Math.max(0, (part - (b - a)) / 2));
      at = b - a > part ? (a + b) / 2 - part / 2 : clamp(at, b + edge - part, a - edge);
    }
    return clamp(at, 0, room);
  };
  c.drawImage(p.source, place(p.width, sw, pan[0], faces?.[0], faces?.[2]), place(p.height, sh, pan[1], faces?.[1], faces?.[3]), sw, sh, x, y, w, h);
}

function shotIn(c: Ctx, shot: Shot, p: Picture | null, x: number, y: number, w: number, h: number, zoom: number, pan: [number, number]) {
  if (!p) {
    c.fillStyle = "#111";
    c.fillRect(x, y, w, h);
    return;
  }
  const ratio = p.width / p.height;
  const share = visibleShare(ratio, w / h);
  // Everybody on the photo should be seen: does the visible part have room for all faces?
  const across = ratio > w / h;
  const people = shot.faces ? (across ? shot.faces[2] - shot.faces[0] : shot.faces[3] - shot.faces[1]) : 0;
  if (share < FILLS || people > share) {
    // Too much would be cut off: the whole picture on a soft background of itself.
    if (p.backdrop) cover(c, { source: p.backdrop, width: p.backdrop.width, height: p.backdrop.height }, x, y, w, h, 1.05, [0, 0]);
    const k = Math.min(w / p.width, h / p.height) * (1 + (zoom - 1) * 0.5);
    c.drawImage(p.source, x + (w - p.width * k) / 2, y + (h - p.height * k) / 2, p.width * k, p.height * k);
    return;
  }
  cover(c, p, x, y, w, h, zoom, pan, shot.faces);
}

function clipIn(c: Ctx, film: Film, i: number, t: number, w: number, h: number, picture: (s: Shot) => Picture | null) {
  const clip = film.clips[i];
  const next = film.clips[i + 1];
  // It already moves while it appears, and still does while it goes.
  const from = clip.start - clip.over / 2;
  const to = clip.end + (next ? next.over / 2 : 1);
  const p = clamp((t - from) / (to - from));
  const zoom = mix(clip.zoom[0], clip.zoom[1], p);
  const sway = mix(-0.5, 0.5, p);
  const pan: [number, number] = [clip.pan[0] * sway, clip.pan[1] * sway];
  if (clip.shots.length === 1) return shotIn(c, clip.shots[0], picture(clip.shots[0]), 0, 0, w, h, zoom, pan);
  const gap = Math.round(Math.min(w, h) * 0.008);
  const wide = w > h;
  clip.shots.forEach((shot, j) => {
    const size = wide ? (w - gap) / 2 : (h - gap) / 2;
    const at = j * (size + gap);
    // The two halves drift against each other.
    const drift: [number, number] = [pan[0] * (j ? -1 : 1), pan[1] * (j ? -1 : 1)];
    if (wide) shotIn(c, shot, picture(shot), at, 0, size, h, zoom, drift);
    else shotIn(c, shot, picture(shot), 0, at, w, size, zoom, drift);
  });
}

/** The clip that is (mostly) on screen; -1 once the pictures are gone. */
export function clipAt(film: Film, t: number): number {
  let i = 0;
  while (i + 1 < film.clips.length && t >= film.clips[i + 1].start - film.clips[i + 1].over / 2) i++;
  return i;
}

/** The clips needed to draw this moment. */
export function clipsAt(film: Film, t: number): Clip[] {
  const i = clipAt(film, t);
  const clip = film.clips[i];
  return i && t < clip.start + clip.over / 2 ? [film.clips[i - 1], clip] : [clip];
}

export function drawFilm(c: Ctx, film: Film, t: number, texts: FilmTexts, picture: (s: Shot) => Picture | null) {
  const w = c.canvas.width;
  const h = c.canvas.height;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalAlpha = 1;
  c.imageSmoothingQuality = "high";
  c.fillStyle = "#000";
  c.fillRect(0, 0, w, h);
  const i = clipAt(film, t);
  const clip = film.clips[i];
  if (!clip) return;
  const p = i && clip.over ? clamp((t - (clip.start - clip.over / 2)) / clip.over) : 1;
  if (t < film.outro + 1) {
    if (p >= 1) clipIn(c, film, i, t, w, h, picture);
    else if (clip.cut === "slide") {
      const e = smooth(p);
      const dir = i % 2 ? 1 : -1;
      const across = film.wide;
      const move = (by: number, j: number) => {
        c.save();
        c.translate(across ? by * w * dir : 0, across ? 0 : by * h * dir);
        c.beginPath();
        c.rect(0, 0, w, h);
        c.clip();
        clipIn(c, film, j, t, w, h, picture);
        c.restore();
      };
      move(-e, i - 1);
      move(1 - e, i);
    } else {
      const grow = (k: number, alpha: number, j: number) => {
        c.save();
        c.globalAlpha = alpha;
        c.translate(w / 2, h / 2);
        c.scale(k, k);
        c.translate(-w / 2, -h / 2);
        clipIn(c, film, j, t, w, h, picture);
        c.restore();
      };
      const e = smooth(p);
      const zoom = clip.cut === "zoom";
      grow(zoom ? mix(1, 1.35, e) : 1, 1, i - 1);
      grow(zoom ? mix(1.2, 1, out(p)) : 1, e, i);
    }
  }
  // Fades in at the very beginning and out at the end.
  const dark = Math.max(1 - smooth(t / 0.7), smooth((t - film.outro + 0.4) / 1.2));
  if (dark > 0) {
    c.fillStyle = `rgba(0,0,0,${dark})`;
    c.fillRect(0, 0, w, h);
  }
  const first = film.clips[0];
  if (t < first.end + 0.3) drawTitle(c, film, t, first.end - 0.35, texts);
  if (texts.credit.length && t > film.outro + 0.5) drawCredit(c, texts.credit, smooth((t - film.outro - 0.5) / 0.6) * (1 - smooth((t - film.duration + 0.5) / 0.5)));
}

// ---- Texts ------------------------------------------------------------------------------

const SANS = '-apple-system, BlinkMacSystemFont, "SF Pro Display", Inter, "Segoe UI", system-ui, sans-serif';
const FONTS = {
  calm: { title: '400 {}px ui-serif, "New York", Georgia, "Times New Roman", serif', sub: `500 {}px ${SANS}`, size: 0.115, spacing: 0, upper: false },
  happy: { title: `800 {}px ui-rounded, "SF Pro Rounded", ${SANS}`, sub: `700 {}px ui-rounded, "SF Pro Rounded", ${SANS}`, size: 0.13, spacing: 0, upper: false },
  epic: { title: `700 {}px ${SANS}`, sub: `500 {}px ${SANS}`, size: 0.095, spacing: 0.2, upper: true },
};

/** Draws a line letter by letter where it needs spacing (Safari knows no `letterSpacing`). */
function spaced(c: Ctx, text: string, x: number, y: number, gap: number) {
  const letters = [...text];
  const width = widthOf(c, text, gap);
  let at = x - width / 2;
  c.textAlign = "left";
  for (const l of letters) {
    c.fillText(l, at, y);
    at += c.measureText(l).width + gap;
  }
  c.textAlign = "center";
}
const widthOf = (c: Ctx, text: string, gap: number) => (gap ? [...text].reduce((n, l) => n + c.measureText(l).width + gap, -gap) : c.measureText(text).width);

/** Up to `max` lines of about the same width. */
function wrap(c: Ctx, text: string, width: number, gap: number, max: number): string[] | null {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  for (const word of words) {
    const joined = lines.length ? `${lines[lines.length - 1]} ${word}` : word;
    if (lines.length && widthOf(c, joined, gap) <= width) lines[lines.length - 1] = joined;
    else lines.push(word);
  }
  return lines.length <= max && lines.every((l) => widthOf(c, l, gap) <= width) ? lines : null;
}

function drawTitle(c: Ctx, film: Film, t: number, until: number, texts: FilmTexts) {
  const w = c.canvas.width;
  const h = c.canvas.height;
  const appear = 0.5;
  const gone = smooth((t - until) / 0.5);
  if (t < appear || gone >= 1 || !(texts.title || texts.subtitle)) return;
  const p = t - appear;
  const font = FONTS[film.mood];
  const unit = Math.min(w, h * 0.8);
  c.save();
  c.globalAlpha = smooth(p / 0.8) * (1 - gone);
  const shade = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.hypot(w, h) / 2);
  shade.addColorStop(0, "rgba(0,0,0,.42)");
  shade.addColorStop(1, "rgba(0,0,0,.2)");
  c.fillStyle = shade;
  c.fillRect(0, 0, w, h);

  c.textAlign = "center";
  c.textBaseline = "alphabetic";
  c.fillStyle = "#fff";
  const title = font.upper ? texts.title.toLocaleUpperCase() : texts.title;
  let size = unit * font.size;
  let lines: string[] | null = null;
  for (; !lines; size *= 0.93) {
    c.font = font.title.replace("{}", String(Math.round(size)));
    lines = wrap(c, title, w * 0.84, size * font.spacing, size < unit * 0.05 ? 99 : 3);
    if (lines || size < unit * 0.03) break;
  }
  lines ??= [title];
  const sub = Math.max(size * 0.36, unit * 0.036);
  const lead = size * 1.12;
  let y = h / 2 - (lines.length * lead + sub * 1.6) / 2 + size * 0.85;
  const spread = font.spacing * size * (film.mood === "epic" ? 1 + 0.12 * Math.min(1, p / 4) : 1);
  lines.forEach((line, i) => {
    const q = p - i * 0.15;
    const e = film.mood === "calm" ? smooth(q / 1.2) : out(q / 0.6);
    c.globalAlpha = clamp(e) * (1 - gone);
    const rise = film.mood === "epic" ? 0 : (1 - e) * size * (film.mood === "happy" ? 0.6 : 0.18);
    if (spread) spaced(c, line, w / 2, y + rise, spread);
    else c.fillText(line, w / 2, y + rise);
    y += lead;
  });
  if (texts.subtitle) {
    c.globalAlpha = smooth((p - 0.5) / 0.8) * 0.92 * (1 - gone);
    c.font = font.sub.replace("{}", String(Math.round(sub)));
    c.fillText(texts.subtitle, w / 2, y - lead + size * 0.35 + sub * 1.35, w * 0.86);
  }
  c.restore();
}

function drawCredit(c: Ctx, lines: string[], alpha: number) {
  const w = c.canvas.width;
  const h = c.canvas.height;
  const size = Math.round(Math.min(w, h) * 0.03);
  c.save();
  c.globalAlpha = alpha * 0.75;
  c.fillStyle = "#fff";
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.font = `500 ${size}px ${SANS}`;
  lines.forEach((l, i) => c.fillText(l, w / 2, h / 2 + (i - (lines.length - 1) / 2) * size * 1.6, w * 0.92));
  c.restore();
}
