import { thumb, type Asset } from "./photos";

/**
 * Finds blurry photos in the browser: blurring a sharp picture once more takes away most of its fine contrast,
 * a blurry one hardly changes. Measured in tiles, and the sharpest tenth counts, so a portrait in front of a
 * soft background is sharp. Both directions separately: motion blur only wipes out one of them.
 */

const LONG_SIDE = 1024;
const TILE = 64;
const RADIUS = 4;
/** Average contrast (0–255) below which a tile is just an even area. */
const FLAT = 1.2;
const MIN_TILES = 6;
/** Sharp photos reach 0.6 to 0.85, clearly blurry ones stay below 0.45. */
const LIMIT = 0.48;

/** Luminance differences along one line direction that a 9-pixel box blur removes, as a share per tile. */
function direction(g: Float32Array, w: number, h: number, dx: number, dy: number): number[] {
  const step = dx + dy * w;
  const n = 2 * RADIUS + 1;
  const out: number[] = [];
  for (let ty = RADIUS + 1; ty + TILE < h - RADIUS - 1; ty += TILE)
    for (let tx = RADIUS + 1; tx + TILE < w - RADIUS - 1; tx += TILE) {
      let all = 0;
      let lost = 0;
      for (let y = ty; y < ty + TILE; y += 2)
        for (let x = tx; x < tx + TILE; x++) {
          const i = y * w + x;
          const d = Math.abs(g[i + step] - g[i]);
          // The difference between two neighbouring box averages is that of their outer pixels.
          const soft = Math.abs(g[i + (RADIUS + 1) * step] - g[i - RADIUS * step]) / n;
          all += d;
          if (d > soft) lost += d - soft;
        }
      if (all / (TILE * TILE * 0.5) >= FLAT) out.push(lost / all);
    }
  return out;
}

function top(list: number[]) {
  const s = [...list].sort((a, b) => a - b);
  return s[Math.floor((s.length - 1) * 0.9)];
}

/** 0 = blurry … 1 = sharp; null when the picture has nothing to measure (pocket, night, lens covered). */
export function sharpness({ data, width: w, height: h }: ImageData): number | null {
  const g = new Float32Array(w * h);
  for (let i = 0; i < g.length; i++) g[i] = data[i * 4] * 0.299 + data[i * 4 + 1] * 0.587 + data[i * 4 + 2] * 0.114;
  const scores = [direction(g, w, h, 1, 0), direction(g, w, h, 0, 1)].filter((l) => l.length >= MIN_TILES).map(top);
  return scores.length ? Math.min(...scores) : null;
}

/** False also when the picture cannot be loaded: then nothing is suggested. */
async function isBlurry(id: string): Promise<boolean> {
  const img = new Image();
  img.src = thumb(id, "preview");
  try {
    await img.decode();
  } catch {
    return false;
  }
  const scale = Math.min(1, LONG_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.naturalWidth * scale);
  canvas.height = Math.round(img.naturalHeight * scale);
  const c = canvas.getContext("2d", { willReadFrequently: true });
  if (!c || !canvas.width || !canvas.height) return false;
  c.drawImage(img, 0, 0, canvas.width, canvas.height);
  const s = sharpness(c.getImageData(0, 0, canvas.width, canvas.height));
  return s === null || s < LIMIT;
}

// Photos measured as sharp are not measured again on this device (cleared on logout with the photo cache).
const KEY = "intersphere.photos.sharp";
function readSharp(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(KEY) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}

/** The first `want` blurry photos of the list, in its order. */
export async function findBlurry(list: Asset[], want: number, onProgress: (checked: number, total: number) => void): Promise<Asset[]> {
  const sharp = readSharp();
  const open = list.filter((a) => !sharp.has(a.id));
  const hits: Asset[] = [];
  const PARALLEL = 4;
  for (let i = 0; i < open.length && hits.length < want; i += PARALLEL) {
    onProgress(i, open.length);
    const part = open.slice(i, i + PARALLEL);
    const blurry = await Promise.all(part.map((a) => isBlurry(a.id)));
    part.forEach((a, k) => (blurry[k] ? hits.push(a) : sharp.add(a.id)));
  }
  try {
    localStorage.setItem(KEY, JSON.stringify([...sharp].slice(-4000)));
  } catch {
    /* only saves time */
  }
  return hits.slice(0, want);
}
