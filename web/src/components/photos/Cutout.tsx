import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { cutOut, subjectMask, type Mask } from "@/lib/ai/cutout";
import { errorMessage, useT } from "@/lib/i18n";
import { thumb } from "@/lib/photos";

/**
 * Lifting the subject out of a photo: `useCutout` finds it (button, or holding the picture like on an iPhone),
 * `CutoutLayer` shows it on the darkened photo. With several separate subjects a tap picks single ones.
 */

/** Which subject every pixel of the mask belongs to (1 …), 0 = none. */
interface Parts {
  mask: Mask;
  label: Uint8Array;
  count: number;
}

const MAX_PARTS = 8;

/** Separates subjects that do not touch, biggest first, and drops specks. */
function separate(mask: Mask): Parts | null {
  const { width: w, height: h, data } = mask;
  const id = new Int32Array(w * h);
  const queue = new Int32Array(w * h);
  const sizes: number[] = [0];
  const flood = (seed: number, value: number) => {
    let head = 0;
    let tail = 0;
    queue[tail++] = seed;
    id[seed] = value;
    while (head < tail) {
      const i = queue[head++];
      const x = i % w;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (j >= 0 && j < id.length && !id[j] && data[j] > 127) {
          id[j] = value;
          queue[tail++] = j;
        }
      }
    }
    return tail;
  };
  for (let i = 0; i < id.length; i++) if (!id[i] && data[i] > 127) sizes.push(flood(i, sizes.length));
  const order = sizes
    .map((size, value) => ({ size, value }))
    .slice(1)
    .sort((a, b) => b.size - a.size);
  if (!order.length || order[0].size < w * h * 0.002) return null;
  const kept = order.filter((o) => o.size > order[0].size * 0.03).slice(0, MAX_PARTS);
  const rank = new Uint8Array(sizes.length);
  kept.forEach((k, i) => (rank[k.value] = i + 1));

  // The soft edge (hair, blur) goes to the subject it grows out of.
  const label = new Uint8Array(w * h);
  let head = 0;
  let tail = 0;
  for (let i = 0; i < id.length; i++) if ((label[i] = rank[id[i]])) queue[tail++] = i;
  while (head < tail) {
    const i = queue[head++];
    const x = i % w;
    for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
      if (j >= 0 && j < label.length && !label[j] && data[j] > 2 && !id[j]) {
        label[j] = label[i];
        queue[tail++] = j;
      }
    }
  }
  return { mask, label, count: kept.length };
}

function only({ mask, label }: Parts, picked: ReadonlySet<number>): Mask {
  const data = new Uint8ClampedArray(mask.data.length);
  for (let i = 0; i < data.length; i++) if (picked.has(label[i])) data[i] = mask.data[i];
  return { ...mask, data };
}

async function loadImage(id: string) {
  const load = async (size: "fullsize" | "preview") => {
    const img = new Image();
    img.src = thumb(id, size);
    await img.decode();
    return img;
  };
  // Older Immich versions have no full size in a web format.
  return load("fullsize").catch(() => load("preview"));
}

type State =
  | { step: "loading"; progress: number }
  | { step: "searching" }
  | { step: "done"; image: HTMLImageElement; parts: Parts; picked: ReadonlySet<number> }
  | { step: "failed"; message: string };

export function useCutout(id: string | null) {
  const { t } = useT();
  const [current, setCurrent] = useState<{ id: string; state: State } | null>(null);
  const job = useRef(0);
  const state = current && current.id === id ? current.state : null;

  const close = useCallback(() => {
    job.current++;
    setCurrent(null);
  }, []);
  // Another photo: a search still running no longer matters.
  useEffect(() => close, [id, close]);

  const start = useCallback(async () => {
    if (!id) return;
    const mine = ++job.current;
    const set = (s: State) => mine === job.current && setCurrent({ id, state: s });
    const fail = (message: string) => {
      set({ step: "failed", message });
      setTimeout(() => mine === job.current && setCurrent(null), 4000);
    };
    set({ step: "searching" });
    try {
      const image = await loadImage(id);
      const mask = await subjectMask(image, { onProgress: (progress) => set(progress < 1 ? { step: "loading", progress } : { step: "searching" }) });
      if (mine !== job.current) return;
      const parts = separate(mask);
      if (!parts) return fail(t("cutout.none"));
      set({ step: "done", image, parts, picked: new Set(Array.from({ length: parts.count }, (_, i) => i + 1)) });
    } catch (err) {
      fail(errorMessage(t, err));
    }
  }, [id, t]);

  /** All are picked at first: the first tap takes just that one, further taps add and remove. */
  const pick = (n: number) => {
    if (state?.step !== "done" || !id) return;
    const all = state.picked.size === state.parts.count;
    const next = new Set(all ? [n] : state.picked);
    if (!all) {
      if (next.has(n)) next.delete(n);
      else next.add(n);
    }
    if (next.size) setCurrent({ id, state: { ...state, picked: next } });
  };

  const file = async () => {
    if (state?.step !== "done") throw new Error("no cutout");
    const canvas = cutOut(state.image, only(state.parts, state.picked), { maxPixels: 12e6 });
    const blob = canvas && (await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png")));
    if (canvas) canvas.width = canvas.height = 0;
    if (!blob) throw new Error("no cutout");
    return blob;
  };

  return { state, start, close, pick, file };
}
export type Cutout = ReturnType<typeof useCutout>;

/** Child of the layer that lies exactly on the photo. */
export function CutoutLayer({ cutout }: { cutout: Cutout }) {
  const { state } = cutout;
  const done = state?.step === "done" ? state : null;
  const holder = useRef<HTMLDivElement>(null);
  const picture = useMemo(() => done && cutOut(done.image, only(done.parts, done.picked), { trim: false, maxPixels: 2e6 }), [done]);
  useEffect(() => {
    if (!picture) return;
    picture.className = "absolute inset-0 size-full animate-fade-up [filter:drop-shadow(0_0_2px_white)_drop-shadow(0_0_6px_rgb(255_255_255/0.6))]";
    holder.current?.replaceChildren(picture);
    return () => {
      picture.width = picture.height = 0;
      picture.remove();
    };
  }, [picture]);
  if (!state || state.step === "failed") return null;
  return (
    <>
      <div className={`absolute inset-0 bg-black transition-opacity duration-300 ${done ? "opacity-65" : "animate-pulse opacity-30"}`} />
      <div ref={holder} className="absolute inset-0" />
      {done && done.parts.count > 1 && (
        <div
          data-zoom-skip
          className="pointer-events-auto absolute inset-0 cursor-pointer"
          onClick={(e) => {
            e.stopPropagation();
            const r = e.currentTarget.getBoundingClientRect();
            const { width: w, height: h } = done.parts.mask;
            const x = Math.min(w - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * w)));
            const y = Math.min(h - 1, Math.max(0, Math.floor(((e.clientY - r.top) / r.height) * h)));
            const n = done.parts.label[y * w + x];
            if (n) cutout.pick(n);
            else cutout.close();
          }}
        />
      )}
    </>
  );
}

const HOLD_MS = 500;

/** Holding a finger still on the photo starts it. */
export function useHold(image: RefObject<HTMLImageElement | null>, enabled: boolean, onHold: () => void) {
  const latest = useRef(onHold);
  latest.current = onHold;
  useEffect(() => {
    const area = image.current?.offsetParent;
    if (!enabled || !(area instanceof HTMLElement)) return;
    let timer = 0;
    let at = { x: 0, y: 0 };
    const stop = () => window.clearTimeout(timer);
    const down = (e: TouchEvent) => {
      stop();
      const p = e.touches[0];
      const r = image.current?.getBoundingClientRect();
      if (e.touches.length > 1 || !r || p.clientX < r.left || p.clientX > r.right || p.clientY < r.top || p.clientY > r.bottom) return;
      if (e.target instanceof Element && e.target.closest("[data-zoom-skip]")) return;
      at = { x: p.clientX, y: p.clientY };
      timer = window.setTimeout(() => latest.current(), HOLD_MS);
    };
    const move = (e: TouchEvent) => {
      if (Math.hypot(e.touches[0].clientX - at.x, e.touches[0].clientY - at.y) > 10) stop();
    };
    // Android's own menu for pictures.
    const menu = (e: Event) => window.matchMedia("(hover: none)").matches && e.preventDefault();
    const passive = { passive: true };
    area.addEventListener("touchstart", down, passive);
    area.addEventListener("touchmove", move, passive);
    area.addEventListener("touchend", stop, passive);
    area.addEventListener("touchcancel", stop, passive);
    area.addEventListener("contextmenu", menu);
    return () => {
      stop();
      area.removeEventListener("touchstart", down);
      area.removeEventListener("touchmove", move);
      area.removeEventListener("touchend", stop);
      area.removeEventListener("touchcancel", stop);
      area.removeEventListener("contextmenu", menu);
    };
  }, [image, enabled]);
}
