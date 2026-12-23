import { callJson } from "./http.js";
import { headers, type Ctx } from "./immich.js";

/** Where the faces are on a photo, so that a film (web/src/lib/film) never cuts off heads. */

/** Left, top, right, bottom of everything that is a face, as shares of the picture (0–1). */
export type FaceBox = [number, number, number, number];

interface RawFace {
  imageWidth?: number;
  imageHeight?: number;
  boundingBoxX1?: number;
  boundingBoxX2?: number;
  boundingBoxY1?: number;
  boundingBoxY2?: number;
}

const share = (part: number, whole: number) => Math.round(Math.min(1, Math.max(0, part / whole)) * 1000) / 1000;

async function facesOf(ctx: Ctx, id: string): Promise<FaceBox | null> {
  const a = await callJson<{ people?: { faces?: RawFace[] }[]; unassignedFaces?: RawFace[] }>("immich", ctx.target, `/api/assets/${encodeURIComponent(id)}`, { headers: headers(ctx.creds) });
  let boxes = [...(a.people ?? []).flatMap((p) => p.faces ?? []), ...(a.unassignedFaces ?? [])].flatMap((f): FaceBox[] =>
    f.imageWidth && f.imageHeight ? [[share(f.boundingBoxX1 ?? 0, f.imageWidth), share(f.boundingBoxY1 ?? 0, f.imageHeight), share(f.boundingBoxX2 ?? 0, f.imageWidth), share(f.boundingBoxY2 ?? 0, f.imageHeight)]] : [],
  );
  // Passers-by in the background do not count next to a large face.
  const size = (b: FaceBox) => (b[2] - b[0]) * (b[3] - b[1]);
  const largest = Math.max(0, ...boxes.map(size));
  boxes = boxes.filter((b) => size(b) >= largest * 0.15);
  if (!boxes.length) return null;
  return [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])), Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))];
}

/** Photos without faces (or that cannot be read) are left out. */
export async function faceBoxes(ctx: Ctx, ids: string[]): Promise<Record<string, FaceBox>> {
  const out: Record<string, FaceBox> = {};
  const queue = [...ids];
  const work = async () => {
    for (let id = queue.shift(); id; id = queue.shift()) {
      const box = await facesOf(ctx, id).catch(() => null);
      if (box) out[id] = box;
    }
  };
  await Promise.all(Array.from({ length: 6 }, work));
  return out;
}
