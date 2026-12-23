import { runModel, type ModelOptions } from "./runtime";

/**
 * Cutting the subject (people, animals, things) out of a picture.
 *
 *   const mask = await subjectMask(canvas, { onProgress });   // soft mask in the model's size
 *   const png = cutOut(canvas, mask);                         // canvas with a transparent background
 */

/** Opacity of the subject, 0 … 255 per pixel. Covers the whole picture, whatever its own size is. */
export interface Mask {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export type Picture = HTMLCanvasElement | HTMLImageElement | ImageBitmap | OffscreenCanvas;

export const CUTOUT_MODEL = "isnet-general";
const SIDE = 1024;

const sizeOf = (p: Picture) => ("naturalWidth" in p ? { w: p.naturalWidth, h: p.naturalHeight } : { w: p.width, h: p.height });

function pixels(p: Picture, w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.imageSmoothingQuality = "high";
  g.drawImage(p, 0, 0, w, h);
  const px = g.getImageData(0, 0, w, h).data;
  // Frees the memory at once (Safari holds canvases for a while).
  c.width = c.height = 0;
  return px;
}

/** Finds the subject. The mask is SIDE × SIDE and stretched over the picture; `refineMask` brings it to any size. */
export async function subjectMask(picture: Picture, options?: ModelOptions): Promise<Mask> {
  const px = pixels(picture, SIDE, SIDE);
  const n = SIDE * SIDE;
  const input = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) {
    input[i] = (px[i * 4] - 128) / 256;
    input[n + i] = (px[i * 4 + 1] - 128) / 256;
    input[2 * n + i] = (px[i * 4 + 2] - 128) / 256;
  }
  const out = await runModel(CUTOUT_MODEL, { input: { type: "float32", data: input, dims: [1, 3, SIDE, SIDE] } }, options);
  const alpha = Object.values(out)[0].data as Float32Array;
  const data = new Uint8ClampedArray(n);
  for (let i = 0; i < n; i++) data[i] = alpha[i] * 255;
  return { width: SIDE, height: SIDE, data };
}

/** Mean over a (2r+1)² window, edges with the pixels there are. */
function boxMean(src: Float32Array, w: number, h: number, r: number) {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = 0;
    for (let x = 0; x < Math.min(r, w); x++) sum += src[row + x];
    for (let x = 0; x < w; x++) {
      if (x + r < w) sum += src[row + x + r];
      if (x - r - 1 >= 0) sum -= src[row + x - r - 1];
      tmp[row + x] = sum / (Math.min(w - 1, x + r) - Math.max(0, x - r) + 1);
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let y = 0; y < Math.min(r, h); y++) sum += tmp[y * w + x];
    for (let y = 0; y < h; y++) {
      if (y + r < h) sum += tmp[(y + r) * w + x];
      if (y - r - 1 >= 0) sum -= tmp[(y - r - 1) * w + x];
      out[y * w + x] = sum / (Math.min(h - 1, y + r) - Math.max(0, y - r) + 1);
    }
  }
  return out;
}

const luma = (px: Uint8ClampedArray, i: number) => (0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]) / 255;

/** Positions and weights to read a small plane at the pixels of a bigger one. */
function steps(from: number, to: number) {
  const at = new Int32Array(to);
  const next = new Int32Array(to);
  const part = new Float32Array(to);
  for (let i = 0; i < to; i++) {
    const p = Math.min(from - 1, Math.max(0, ((i + 0.5) * from) / to - 0.5));
    at[i] = Math.floor(p);
    next[i] = Math.min(from - 1, at[i] + 1);
    part[i] = p - at[i];
  }
  return { at, next, part };
}

/**
 * Goes through a picture of w × h with `planes` (each mw × mh) read smoothly at every pixel; `values` is reused.
 */
function eachPixel(w: number, h: number, mw: number, mh: number, planes: Float32Array[], visit: (i: number, values: Float32Array) => void) {
  const sx = steps(mw, w);
  const sy = steps(mh, h);
  const values = new Float32Array(planes.length);
  for (let y = 0, i = 0; y < h; y++) {
    const r0 = sy.at[y] * mw;
    const r1 = sy.next[y] * mw;
    const fy = sy.part[y];
    for (let x = 0; x < w; x++, i++) {
      const a = sx.at[x];
      const b = sx.next[x];
      const fx = sx.part[x];
      for (let p = 0; p < planes.length; p++) {
        const s = planes[p];
        const top = s[r0 + a] + (s[r0 + b] - s[r0 + a]) * fx;
        const low = s[r1 + a] + (s[r1 + b] - s[r1 + a]) * fx;
        values[p] = top + (low - top) * fy;
      }
      visit(i, values);
    }
  }
}

/** Guided filter: a linear model "opacity from brightness" around every pixel, so the edge follows the picture's own. */
function edgeModel(picture: Picture, mask: Mask) {
  const { width: w, height: h } = mask;
  const px = pixels(picture, w, h);
  const n = w * h;
  const I = new Float32Array(n);
  const P = new Float32Array(n);
  const II = new Float32Array(n);
  const IP = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    I[i] = luma(px, i * 4);
    P[i] = mask.data[i] / 255;
    II[i] = I[i] * I[i];
    IP[i] = I[i] * P[i];
  }
  const r = 3;
  const mI = boxMean(I, w, h, r);
  const mP = boxMean(P, w, h, r);
  const mII = boxMean(II, w, h, r);
  const mIP = boxMean(IP, w, h, r);
  const a = new Float32Array(n);
  const b = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    a[i] = (mIP[i] - mI[i] * mP[i]) / (mII[i] - mI[i] * mI[i] + 1e-3);
    b[i] = mP[i] - a[i] * mI[i];
  }
  return { px, alpha: P, a: boxMean(a, w, h, 1), b: boxMean(b, w, h, 1) };
}

/** Fully in or out stays so; in between a little more contrast against a grey veil. */
const settle = (v: number) => Math.min(1, Math.max(0, (v - 0.04) / 0.92));

/** The mask in any size (default: the picture's), its edge fitted to the picture. */
export function refineMask(picture: Picture, mask: Mask, size?: { width: number; height: number }): Mask {
  const own = sizeOf(picture);
  const w = size?.width ?? own.w;
  const h = size?.height ?? own.h;
  const m = edgeModel(picture, mask);
  const px = pixels(picture, w, h);
  const data = new Uint8ClampedArray(w * h);
  eachPixel(w, h, mask.width, mask.height, [m.a, m.b], (i, v) => {
    data[i] = settle(v[0] * luma(px, i * 4) + v[1]) * 255;
  });
  return { width: w, height: h, data };
}

/**
 * The subject on a transparent background. Along the edge the old background is taken out of the colours, otherwise
 * hair keeps a rim of it. `trim`: only as big as the subject. Returns null when there is nothing to cut out.
 */
export function cutOut(picture: Picture, mask: Mask, { trim = true, maxPixels = 16e6 } = {}): HTMLCanvasElement | null {
  const own = sizeOf(picture);
  const scale = Math.min(1, Math.sqrt(maxPixels / (own.w * own.h)));
  const w = Math.max(1, Math.round(own.w * scale));
  const h = Math.max(1, Math.round(own.h * scale));
  const m = edgeModel(picture, mask);
  const n = mask.width * mask.height;

  // Colours of the subject and of the background around every pixel, in the mask's size.
  const planes = [m.a, m.b];
  const back = m.alpha.map((v) => 1 - v);
  const R = 6;
  const wf = boxMean(m.alpha, mask.width, mask.height, R);
  const wb = boxMean(back, mask.width, mask.height, R);
  for (const weight of [m.alpha, back]) {
    const total = weight === back ? wb : wf;
    for (let ch = 0; ch < 3; ch++) {
      const c = new Float32Array(n);
      for (let i = 0; i < n; i++) c[i] = m.px[i * 4 + ch] * weight[i];
      const mean = boxMean(c, mask.width, mask.height, R);
      for (let i = 0; i < n; i++) mean[i] = total[i] > 1e-3 ? mean[i] / total[i] : m.px[i * 4 + ch];
      planes.push(mean);
    }
  }

  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.imageSmoothingQuality = "high";
  g.drawImage(picture, 0, 0, w, h);
  const img = g.getImageData(0, 0, w, h);
  const px = img.data;
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  eachPixel(w, h, mask.width, mask.height, planes, (i, v) => {
    const j = i * 4;
    const alpha = settle(v[0] * luma(px, j) + v[1]);
    if (alpha < 0.99) {
      for (let ch = 0; ch < 3; ch++) {
        const f = v[2 + ch];
        px[j + ch] = f + alpha * (px[j + ch] - alpha * f - (1 - alpha) * v[5 + ch]);
      }
    }
    px[j + 3] = alpha * 255;
    if (alpha > 0.1) {
      const x = i % w;
      const y = (i / w) | 0;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  });
  if (x1 < 0) return null;
  g.putImageData(img, 0, 0);
  if (!trim) return c;
  const out = document.createElement("canvas");
  out.width = x1 - x0 + 1;
  out.height = y1 - y0 + 1;
  out.getContext("2d")!.drawImage(c, -x0, -y0);
  c.width = c.height = 0;
  return out;
}
