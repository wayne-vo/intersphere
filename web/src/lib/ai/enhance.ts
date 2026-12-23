/**
 * Sharpens and enlarges a picture with Real-ESRGAN (general x4), on this device. The model always enlarges four
 * times; smaller factors are scaled down from that. It works tile by tile, so the size only costs time.
 */
import { canvasOf } from "@/lib/imageEdit";
import { halved, shrink } from "@/lib/sourceEdit";
import { runModel } from "./runtime";

const TILE = 192;
/** Overlap: the model looks about this far, seams disappear. */
const PAD = 16;
const CORE = TILE - 2 * PAD;
/** For "same size" a big photo is reduced first – it has no real detail at that scale if it needs sharpening. */
const MAX_SHARPEN_INPUT = 3_000_000;

export class Cancelled extends Error {}

export async function enhance(
  src: HTMLCanvasElement,
  factor: 1 | 2 | 4,
  opts: { onLoad?: (p: number) => void; onProgress?: (p: number) => void; signal?: AbortSignal } = {},
): Promise<HTMLCanvasElement> {
  const px = src.width * src.height;
  const k = factor === 1 ? Math.min(1, Math.sqrt(MAX_SHARPEN_INPUT / px)) : 1;
  const input = k < 1 ? shrink(src, src.width * k, src.height * k) : src;
  const W = input.width;
  const H = input.height;
  const out = canvasOf(src.width * factor, src.height * factor);
  const octx = out.getContext("2d")!;
  octx.imageSmoothingQuality = "high";
  const ox = out.width / W;
  const oy = out.height / H;
  const tile = canvasOf(TILE, TILE);
  const tctx = tile.getContext("2d", { willReadFrequently: true })!;
  const big = canvasOf(TILE * 4, TILE * 4);
  const bctx = big.getContext("2d")!;
  const cols = Math.ceil(W / CORE);
  const rows = Math.ceil(H / CORE);
  const n = TILE * TILE;
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      if (opts.signal?.aborted) throw new Cancelled();
      const x = c * CORE;
      const y = r * CORE;
      // Mirrored at the edges, always the same size: the graphics card prepares the model only once.
      tctx.setTransform(1, 0, 0, 1, 0, 0);
      tctx.clearRect(0, 0, TILE, TILE);
      for (const my of [0, -1, 1])
        for (const mx of [0, -1, 1]) {
          tctx.setTransform(mx ? -1 : 1, 0, 0, my ? -1 : 1, PAD - x + (mx > 0 ? 2 * W : 0), PAD - y + (my > 0 ? 2 * H : 0));
          const fits = (m: number, at: number, size: number) => (m < 0 ? at - PAD < 0 : m > 0 ? at + CORE + PAD > size : true);
          if (fits(mx, x, W) && fits(my, y, H)) tctx.drawImage(input, 0, 0);
        }
      const d = tctx.getImageData(0, 0, TILE, TILE).data;
      const data = new Float32Array(3 * n);
      for (let i = 0; i < n; i++) for (let ch = 0; ch < 3; ch++) data[ch * n + i] = d[i * 4 + ch] / 255;
      const res = await runModel("realesrgan", { input: { type: "float32", data, dims: [1, 3, TILE, TILE] } }, { onProgress: opts.onLoad });
      const o = res.output.data as Float32Array;
      const m = n * 16;
      const img = bctx.createImageData(TILE * 4, TILE * 4);
      for (let i = 0; i < m; i++) {
        for (let ch = 0; ch < 3; ch++) img.data[i * 4 + ch] = o[ch * m + i] * 255;
        img.data[i * 4 + 3] = 255;
      }
      bctx.putImageData(img, 0, 0);
      // Whole output pixels, so neighbouring tiles neither overlap nor leave a gap.
      const cw = Math.min(CORE, W - x);
      const ch = Math.min(CORE, H - y);
      const X0 = Math.round(x * ox);
      const Y0 = Math.round(y * oy);
      const X1 = Math.round((x + cw) * ox);
      const Y1 = Math.round((y + ch) * oy);
      const from = (X: number, s: number, at: number) => (X / s - at + PAD) * 4;
      const sx0 = from(X0, ox, x);
      const sy0 = from(Y0, oy, y);
      let half = big;
      let hs = 1;
      for (; ox * 2 <= 4 * hs; hs /= 2) half = halved(half);
      octx.drawImage(half, sx0 * hs, sy0 * hs, (from(X1, ox, x) - sx0) * hs, (from(Y1, oy, y) - sy0) * hs, X0, Y0, X1 - X0, Y1 - Y0);
      opts.onProgress?.((r * cols + c + 1) / (rows * cols));
    }
  // The model knows no transparency.
  octx.globalCompositeOperation = "destination-in";
  octx.drawImage(src, 0, 0, out.width, out.height);
  return out;
}
