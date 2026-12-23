import { dateText } from "./intl";
import { useSyncExternalStore } from "react";
import { api } from "./api";
import type { Asset } from "./photos";
import { findBlurry } from "./sharpness";

/**
 * Sorting out photos (pages/photos/SortPage.tsx): decisions are applied right away – "trash" moves the
 * photo to Immich's trash, "keep" is remembered on the server – but swiping never waits for the server.
 * Decisions made while a request is running go out together in the next one.
 */
export type Decision = "keep" | "trash";

type Change = { decision: Decision | null; month: string };
type State = { waiting: number; failed: boolean; refused: ReadonlySet<string> };

const waiting = new Map<string, Change>();
/** What the server has (or may have, if an answer got lost). */
const applied = new Map<string, Decision>();
let state: State = { waiting: 0, failed: false, refused: new Set() };
let running: Promise<void> | null = null;
const subs = new Set<() => void>();

function publish(patch: Partial<State>) {
  state = { ...state, ...patch, waiting: waiting.size };
  subs.forEach((f) => f());
}

export const monthOf = (a: Asset) => (/^\d{4}-\d{2}/.exec(a.createdAt)?.[0] ?? "0000-00");

/** `null` takes a decision back. */
export function decide(asset: Asset, decision: Decision | null) {
  waiting.set(asset.id, { decision, month: monthOf(asset) });
  const refused = new Set(state.refused);
  refused.delete(asset.id);
  publish({ refused });
  void saveDecisions();
}

export function saveDecisions(): Promise<void> {
  running ??= drain().finally(() => (running = null));
  return running;
}

async function drain() {
  while (waiting.size) {
    const batch = [...waiting].slice(0, 200);
    const body = { keep: [] as { id: string; month: string }[], trash: [] as string[], restore: [] as string[], reset: [] as string[] };
    for (const [id, { decision, month }] of batch) {
      const before = applied.get(id);
      if (decision === "trash") body.trash.push(id);
      else {
        if (before === "trash") body.restore.push(id);
        if (decision === "keep") body.keep.push({ id, month });
        else if (before === "keep") body.reset.push(id);
      }
    }
    // Noted before sending: if the answer gets lost, undoing must still restore the photo.
    for (const id of body.trash) applied.set(id, "trash");
    try {
      if (body.keep.length || body.trash.length || body.restore.length || body.reset.length) {
        const res = await api<{ failed: string[] }>("/photos/sort", { body });
        if (res.failed.length) publish({ refused: new Set([...state.refused, ...res.failed]) });
      }
    } catch {
      publish({ failed: true });
      return;
    }
    for (const [id, change] of batch) {
      if (change.decision) applied.set(id, change.decision);
      else applied.delete(id);
      // Changed again in the meantime: stays for the next round.
      if (waiting.get(id) === change) waiting.delete(id);
    }
    publish({ failed: false });
  }
}

export const clearRefused = () => publish({ refused: new Set() });

export function useSortState() {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => state,
  );
}

// ---- Piles -------------------------------------------------------------------------------------

export interface Pile {
  /** Photos still to decide. */
  assets: Asset[];
  /** Photos in this pile that were kept before. */
  kept: number;
  /** Album or folder name. */
  name?: string;
}

export const RANDOM_SIZE = 30;
const BLURRY_SIZE = 30;

type Bucket = { bucket: string; count: number };

/** Loads what the address asks for: ?month= | ?album= | ?folder=[&sub=1] | ?pile=random | memories | screenshots | blurry; &all=1 includes kept photos. */
export async function loadPile(params: URLSearchParams, onProgress: (checked: number, total: number) => void = () => undefined): Promise<Pile> {
  // Decisions still on their way would bring photos back that were just sorted.
  await saveDecisions();
  const month = params.get("month");
  const album = params.get("album");
  const folder = params.get("folder");
  let assets: Asset[] = [];
  let name: string | undefined;
  if (month) {
    assets = await api<Asset[]>(`/photos/bucket?b=${encodeURIComponent(month)}`);
  } else if (album) {
    const a = await api<{ name: string; assets: Asset[] }>(`/photos/albums/${album}`);
    ({ assets, name } = a);
  } else if (folder) {
    const all = params.get("sub") ? "?all=1" : "";
    const [info, first] = await Promise.all([api<{ name: string }>(`/photos/folders/${folder}`), api<{ assets: Asset[]; pending?: boolean }>(`/photos/folders/${folder}/assets${all}`)]);
    let res = first;
    // The server is still working out which photos lie in albums (up to ~30 s, once).
    for (let i = 0; res.pending && i < 20; i++) {
      await new Promise((r) => setTimeout(r, 3000));
      res = await api(`/photos/folders/${folder}/assets${all}`);
    }
    if (res.pending) throw new Error("pending");
    assets = res.assets;
    name = info.name;
  } else if (params.get("pile") === "memories") {
    assets = (await api<{ year: number; assets: Asset[] }[]>("/photos/memories")).flatMap((m) => m.assets);
  } else if (params.get("pile") === "screenshots" || params.get("pile") === "blurry") {
    assets = await api<Asset[]>(`/photos/cleanup/${params.get("pile")}`);
  } else {
    assets = await randomMonths();
  }
  const kept = params.get("all") ? new Set<string>() : await keptAmong(assets);
  const open = assets.filter((a) => !kept.has(a.id));
  // Kept photos are left out before measuring, so every pile brings new ones.
  if (params.get("pile") === "blurry") return { assets: await findBlurry(open, BLURRY_SIZE, onProgress), kept: kept.size };
  return { assets: params.get("pile") === "random" ? shuffle(open).slice(0, RANDOM_SIZE) : open, kept: kept.size, name };
}

async function keptAmong(assets: Asset[]) {
  const kept = new Set<string>();
  for (let i = 0; i < assets.length; i += 5000) {
    const res = await api<{ ids: string[] }>("/photos/sort/kept", { body: { ids: assets.slice(i, i + 5000).map((a) => a.id) } });
    res.ids.forEach((id) => kept.add(id));
  }
  return kept;
}

/** Photos of a few months; months with many open photos are drawn more often. */
async function randomMonths() {
  const [buckets, progress] = await Promise.all([api<Bucket[]>("/photos/buckets"), api<Record<string, number>>("/photos/sort/progress")]);
  const pool = buckets.map((b) => ({ b: b.bucket, open: openIn(b, progress) })).filter((x) => x.open > 0);
  const picked: string[] = [];
  let found = 0;
  while (pool.length && (picked.length < 8 || found < RANDOM_SIZE)) {
    let r = Math.random() * pool.reduce((n, x) => n + x.open, 0);
    const i = Math.max(0, pool.findIndex((x) => (r -= x.open) < 0));
    const [x] = pool.splice(i, 1);
    picked.push(x.b);
    found += x.open;
  }
  return (await Promise.all(picked.map((b) => api<Asset[]>(`/photos/bucket?b=${encodeURIComponent(b)}`)))).flat();
}

function shuffle<T>(list: T[]) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Photos of a month nobody decided on yet. Kept photos deleted elsewhere can make this a little too small. */
export const openIn = (b: Bucket, progress: Record<string, number>) => Math.max(0, b.count - (progress[b.bucket.slice(0, 7)] ?? 0));

export const monthName = (bucket: string, locale: string) => dateText(new Date(bucket), locale, { month: "long", year: "numeric", timeZone: "UTC" });
