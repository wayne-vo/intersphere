/**
 * Removes painted-over things from a picture: LaMa invents the background behind them, on this device.
 * Only a square around the spot goes through the model (512 × 512), only the painted part comes back.
 */
import { canvasOf, type Pt } from "@/lib/imageEdit";
import { halved, type Patch } from "@/lib/sourceEdit";
import { runModel } from "./runtime";

const N = 512;
/** The model needs to see enough of the surroundings, otherwise it only finds mush for the middle. */
const CONTEXT = 2.2;
/** Longest side of a stored repair; bigger ones are stretched (the model has no more detail anyway). */
const MAX_PATCH = 2048;

export interface Stroke {
  /** In source pixels. */
  pts: Pt[];
  w: number;
}

function paint(ctx: CanvasRenderingContext2D, s: Stroke) {
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = s.w;
  ctx.beginPath();
  s.pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  if (s.pts.length === 1) ctx.lineTo(s.pts[0].x + 0.1, s.pts[0].y);
  ctx.stroke();
  // A closed loop means everything inside it.
  if (isLoop(s)) ctx.fill();
}

/** Drawn round something: the ends meet and the way there was long. */
export function isLoop(s: Stroke) {
  if (s.pts.length < 8) return false;
  let len = 0;
  for (let i = 1; i < s.pts.length; i++) len += Math.hypot(s.pts[i].x - s.pts[i - 1].x, s.pts[i].y - s.pts[i - 1].y);
  const a = s.pts[0];
  const b = s.pts[s.pts.length - 1];
  return Math.hypot(a.x - b.x, a.y - b.y) < Math.max(s.w * 1.5, len * 0.12) && len > s.w * 5;
}

export async function erase(src: HTMLCanvasElement, stroke: Stroke, onProgress?: (p: number) => void): Promise<Patch | null> {
  const xs = stroke.pts.map((p) => p.x);
  const ys = stroke.pts.map((p) => p.y);
  const feather = Math.max(2, stroke.w * 0.12);
  const pad = stroke.w / 2 + feather * 2;
  const x0 = Math.max(0, Math.floor(Math.min(...xs) - pad));
  const y0 = Math.max(0, Math.floor(Math.min(...ys) - pad));
  const x1 = Math.min(src.width, Math.ceil(Math.max(...xs) + pad));
  const y1 = Math.min(src.height, Math.ceil(Math.max(...ys) + pad));
  const w = x1 - x0;
  const h = y1 - y0;
  if (w < 2 || h < 2) return null;

  // The square stays inside the picture while it fits; beyond the edges the picture is mirrored.
  const side = Math.max(N / 2, Math.max(w, h) * CONTEXT);
  const place = (mid: number, max: number) => (side <= max ? Math.max(0, Math.min(max - side, mid - side / 2)) : mid - side / 2);
  const bx = place(x0 + w / 2, src.width);
  const by = place(y0 + h / 2, src.height);
  const k = N / side;

  // Shrink only the part that is needed first, so huge pictures do not alias.
  const inCanvas = canvasOf(N, N);
  const maskCanvas = canvasOf(N, N);
  const ictx = inCanvas.getContext("2d", { willReadFrequently: true })!;
  const mctx = maskCanvas.getContext("2d", { willReadFrequently: true })!;
  ictx.imageSmoothingQuality = "high";
  const small = reduced(src, k);
  for (let ty = -1; ty <= 1; ty++)
    for (let tx = -1; tx <= 1; tx++) {
      if (bx >= 0 && bx + side <= src.width && tx) continue;
      if (by >= 0 && by + side <= src.height && ty) continue;
      for (const c of [ictx, mctx]) {
        // Tile −1 is x → −x, tile +1 is x → 2·width − x.
        c.setTransform(tx ? -k : k, 0, 0, ty ? -k : k, ((tx > 0 ? 2 * src.width : 0) - bx) * k, ((ty > 0 ? 2 * src.height : 0) - by) * k);
      }
      ictx.drawImage(small, 0, 0, src.width, src.height);
      // A little wider than painted: edges and soft shadows of the thing belong to it.
      paint(mctx, { ...stroke, w: stroke.w + feather * 2 + 2 / k });
    }

  const pic = ictx.getImageData(0, 0, N, N).data;
  const hole = mctx.getImageData(0, 0, N, N).data;
  const image = new Float32Array(3 * N * N);
  const mask = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) {
    mask[i] = hole[i * 4 + 3] ? 1 : 0;
    for (let c = 0; c < 3; c++) image[c * N * N + i] = pic[i * 4 + c] / 255;
  }
  const res = await runModel(
    "lama",
    { image: { type: "float32", data: image, dims: [1, 3, N, N] }, mask: { type: "float32", data: mask, dims: [1, 1, N, N] } },
    // The small weights are unpacked once while loading; then it computes like the full model.
    { onProgress, session: { extra: { session: { disable_quant_qdq: "1" } } } },
  );
  const out = res.output.data as Float32Array;
  const filled = ictx.createImageData(N, N);
  for (let i = 0; i < N * N; i++) {
    for (let c = 0; c < 3; c++) filled.data[i * 4 + c] = out[c * N * N + i];
    filled.data[i * 4 + 3] = 255;
  }
  mctx.setTransform(1, 0, 0, 1, 0, 0);
  mctx.putImageData(filled, 0, 0);

  // Back to the picture: only the painted part, with a soft edge.
  const s = Math.min(1, MAX_PATCH / Math.max(w, h));
  const patch = canvasOf(w * s, h * s);
  const pctx = patch.getContext("2d", { willReadFrequently: true })!;
  pctx.imageSmoothingQuality = "high";
  pctx.drawImage(maskCanvas, (x0 - bx) * k, (y0 - by) * k, w * k, h * k, 0, 0, patch.width, patch.height);
  if (s === 1) matchGrain(pctx, src, x0, y0, patch.width, patch.height);
  const soft = canvasOf(patch.width, patch.height);
  const sctx = soft.getContext("2d")!;
  sctx.setTransform(s, 0, 0, s, -x0 * s, -y0 * s);
  // Layered strokes instead of a blur filter, which Safari does not have for canvases.
  const steps = 6;
  sctx.globalAlpha = 1 / 3;
  for (let i = 0; i < steps; i++) paint(sctx, { ...stroke, w: stroke.w + feather * 2 * (1 - i / steps) });
  sctx.globalAlpha = 1;
  paint(sctx, stroke);
  pctx.globalCompositeOperation = "destination-in";
  pctx.drawImage(soft, 0, 0);
  return { x: x0, y: y0, w, h, canvas: patch };
}

/** Halves the picture until it is just above the size it is needed at. */
function reduced(src: HTMLCanvasElement, k: number) {
  let cur = src;
  for (let s = 1; s / 2 >= k && cur.width > 2 && cur.height > 2; s /= 2) cur = halved(cur);
  return cur;
}

/** The invented part is perfectly smooth; give it the noise of the photo around it so it does not stand out. */
function matchGrain(ctx: CanvasRenderingContext2D, src: HTMLCanvasElement, x: number, y: number, w: number, h: number) {
  const m = 24;
  const sx = Math.max(0, x - m);
  const sy = Math.max(0, y - m);
  const sw = Math.min(src.width, x + w + m) - sx;
  const sh = Math.min(src.height, y + h + m) - sy;
  const ring = canvasOf(sw, sh);
  const rctx = ring.getContext("2d", { willReadFrequently: true })!;
  rctx.drawImage(src, sx, sy, sw, sh, 0, 0, sw, sh);
  const d = rctx.getImageData(0, 0, sw, sh).data;
  const lum = (i: number) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
  // Noise is what is left in the calmest places; texture (grass, hair) would be far too much.
  const B = 8;
  const levels: number[] = [];
  for (let by = 0; by + B <= sh; by += B)
    for (let bx = 0; bx + B <= sw; bx += B) {
      const inside = bx + sx > x && bx + sx + B < x + w && by + sy > y && by + sy + B < y + h;
      if (inside) continue;
      let e = 0;
      let n = 0;
      for (let yy = by; yy < by + B; yy++)
        for (let xx = bx + 1; xx < bx + B - 1; xx++) {
          const i = (yy * sw + xx) * 4;
          e += (lum(i) - (lum(i - 4) + lum(i + 4)) / 2) ** 2;
          n++;
        }
      levels.push(Math.sqrt(e / n / 1.5));
    }
  if (levels.length < 4) return;
  levels.sort((a, b) => a - b);
  const sigma = Math.min(7, levels[Math.floor(levels.length * 0.2)]);
  if (sigma < 0.6) return;
  const img = ctx.getImageData(0, 0, w, h);
  for (let i = 0; i < img.data.length; i += 4) {
    const g = (Math.random() + Math.random() + Math.random() - 1.5) * 2 * sigma;
    for (let c = 0; c < 3; c++) img.data[i + c] += g;
  }
  ctx.putImageData(img, 0, 0);
}
