import { canvasOf } from "@/lib/imageEdit";
import { refineMask, subjectMask } from "./cutout";

/** Longest side of the kept mask: finer than any edge the model can find. */
const SIZE = 2048;

/** The subject of a picture as alpha channel, for the editor's background tools. Throws "no_subject". */
export async function subjectAlpha(picture: HTMLCanvasElement, onProgress?: (p: number) => void): Promise<HTMLCanvasElement> {
  const mask = await subjectMask(picture, { onProgress });
  let sum = 0;
  for (const v of mask.data) sum += v;
  if (sum / 255 / mask.data.length < 0.004) throw new Error("no_subject");
  const k = Math.min(1, SIZE / Math.max(picture.width, picture.height));
  const c = canvasOf(picture.width * k, picture.height * k);
  const fine = refineMask(picture, mask, { width: c.width, height: c.height });
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(c.width, c.height);
  for (let i = 0; i < fine.data.length; i++) img.data[i * 4 + 3] = fine.data[i];
  ctx.putImageData(img, 0, 0);
  return c;
}
