import { call, callJson, ServiceError } from "./http.js";
import * as immich from "./immich.js";
import type { Asset, BucketView, Ctx } from "./immich.js";

/** Trash, archive and duplicates of Immich. Everything here acts on Immich itself, so both apps show the same. */

const S = "immich";
const json = (ctx: Ctx) => ({ ...immich.headers(ctx.creds), "content-type": "application/json" });

/** Every photo counts here, also the ones inside a stack. */
export const TRASH: BucketView = { isTrashed: "true", withStacked: "false" };
export const ARCHIVE: BucketView = { visibility: "archive", withStacked: "false" };

const PAGE_MIN = 100;

/** Pages made of whole months, newest first: `page` is the position of its first month. */
export async function monthPage(ctx: Ctx, view: BucketView, page: number): Promise<{ items: Asset[]; nextPage: number | null }> {
  const months = await immich.buckets(ctx, view);
  let end = page - 1;
  for (let n = 0; end < months.length && n < PAGE_MIN; end++) n += months[end].count;
  const lists = await Promise.all(months.slice(page - 1, end).map((m) => immich.bucket(ctx, m.bucket, view)));
  return { items: lists.flat(), nextPage: end < months.length ? end + 1 : null };
}

export async function countOf(ctx: Ctx, view: BucketView) {
  return (await immich.buckets(ctx, view)).reduce((n, m) => n + m.count, 0);
}

/** Days until Immich deletes trashed photos for good (null = unknown). */
export async function trashDays(ctx: Ctx) {
  const cfg = await callJson<{ trashDays?: number }>(S, ctx.target, "/api/server/config", { headers: immich.headers(ctx.creds) }).catch(() => null);
  return cfg?.trashDays ?? null;
}

export async function restoreAll(ctx: Ctx) {
  await call(S, ctx.target, "/api/trash/restore", { method: "POST", headers: immich.headers(ctx.creds), timeoutMs: 60_000 });
}

/** Deletes everything in the trash for good. */
export async function emptyTrash(ctx: Ctx) {
  await call(S, ctx.target, "/api/trash/empty", { method: "POST", headers: immich.headers(ctx.creds), timeoutMs: 60_000 });
}

/** Deletes photos for good, without the trash. */
export async function deleteForever(ctx: Ctx, ids: string[]) {
  await call(S, ctx.target, "/api/assets", { method: "DELETE", headers: json(ctx), body: JSON.stringify({ ids, force: true }), timeoutMs: 60_000 });
}

export async function setVisibility(ctx: Ctx, ids: string[], visibility: "timeline" | "archive" | "locked") {
  await call(S, ctx.target, "/api/assets", { method: "PUT", headers: json(ctx), body: JSON.stringify({ ids, visibility }), timeoutMs: 60_000 });
}

// ---- Duplicates --------------------------------------------------------------------------------

export interface Duplicate extends Asset {
  fileName: string;
  size: number;
  width: number;
  height: number;
  camera: string | null;
  place: string | null;
}
export interface DuplicateGroup {
  id: string;
  /** Immich's suggestion: the biggest file, then the most details. */
  best: string;
  assets: Duplicate[];
}

type RawDuplicate = Parameters<typeof immich.toAsset>[0] & {
  originalFileName: string;
  exifInfo?: {
    fileSizeInByte?: number | null;
    exifImageWidth?: number | null;
    exifImageHeight?: number | null;
    make?: string | null;
    model?: string | null;
    city?: string | null;
    country?: string | null;
  } | null;
};

export async function duplicates(ctx: Ctx): Promise<DuplicateGroup[]> {
  const res = await callJson<{ duplicateId: string; assets: RawDuplicate[]; suggestedKeepAssetIds?: string[] }[]>(S, ctx.target, "/api/duplicates", {
    headers: immich.headers(ctx.creds),
    timeoutMs: 120_000,
  });
  return res
    .filter((g) => g.assets.length > 1)
    .map((g) => {
      const assets = g.assets.map((a) => {
        const e = a.exifInfo ?? {};
        return {
          ...immich.toAsset(a),
          fileName: a.originalFileName,
          size: e.fileSizeInByte ?? 0,
          width: a.width ?? e.exifImageWidth ?? 0,
          height: a.height ?? e.exifImageHeight ?? 0,
          camera: [e.make, e.model].filter(Boolean).join(" ") || null,
          place: [e.city, e.country].filter(Boolean).join(", ") || null,
        };
      });
      const biggest = assets.reduce((x, y) => (y.size > x.size ? y : x)).id;
      const best = g.suggestedKeepAssetIds?.[0] ?? biggest;
      // Best one first, so it is always at the same place.
      return { id: g.duplicateId, best, assets: assets.sort((x, y) => Number(y.id === best) - Number(x.id === best) || y.size - x.size) };
    })
    .sort((x, y) => y.assets[0].createdAt.localeCompare(x.assets[0].createdAt));
}

export interface Resolution {
  id: string;
  keep: string[];
  trash: string[];
}

/**
 * Keeps and trashes the photos of duplicate groups; returns the groups that failed. When one photo stays,
 * Immich ≥ 3 hands albums, tags, favourite, description and place of the others on to it.
 */
export async function resolveDuplicates(ctx: Ctx, groups: Resolution[]): Promise<string[]> {
  const res = await call(S, ctx.target, "/api/duplicates/resolve", {
    method: "POST",
    headers: json(ctx),
    body: JSON.stringify({ groups: groups.map((g) => ({ duplicateId: g.id, keepAssetIds: g.keep, trashAssetIds: g.trash })) }),
    raw: true,
    timeoutMs: 120_000,
  });
  if (res.ok) return ((await res.json()) as { id: string; success: boolean }[]).filter((r) => !r.success).map((r) => r.id);
  await res.body?.cancel();
  if (res.status === 401) throw new ServiceError("unauthorized", S, undefined, 401);
  if (res.status === 403) throw new ServiceError("forbidden", S, undefined, 403);
  if (res.status !== 404) throw new ServiceError("bad_response", S, `HTTP ${res.status}`, res.status);
  // Immich before 3: by hand, without handing anything on.
  const keep = groups.flatMap((g) => g.keep);
  const trash = groups.flatMap((g) => g.trash);
  if (trash.length) await immich.trashAssets(ctx, trash);
  if (keep.length) await call(S, ctx.target, "/api/assets", { method: "PUT", headers: json(ctx), body: JSON.stringify({ ids: keep, duplicateId: null }) });
  return [];
}

// ---- Suggestions for sorting out ---------------------------------------------------------------

type Found = Parameters<typeof immich.toAsset>[0] & { originalFileName?: string };
type FoundPage = { assets?: { items?: Found[]; nextPage?: string | null } };

async function searchPage(ctx: Ctx, kind: "metadata" | "smart", filter: Record<string, unknown>): Promise<{ items: Found[]; more: boolean }> {
  const res = await callJson<FoundPage>(S, ctx.target, `/api/search/${kind}`, {
    method: "POST",
    headers: json(ctx),
    body: JSON.stringify({ type: "IMAGE", visibility: "timeline", withExif: true, ...filter }),
    timeoutMs: 60_000,
  });
  return { items: res.assets?.items ?? [], more: !!res.assets?.nextPage };
}

const SCREENSHOT_NAME = /screen[\s_-]?shot|bildschirm(foto|aufnahme)|capture d.écran|captura de pantalla/i;

/**
 * Immich does not know screenshots. They are pictures without a camera that are called so, are PNGs shaped
 * like a screen, or have the long shape of today's phone screens (which survives sending and re-saving).
 */
function isScreenshot(a: Found) {
  const name = a.originalFileName ?? "";
  if (SCREENSHOT_NAME.test(name)) return true;
  const w = a.width ?? a.exifInfo?.exifImageWidth ?? 0;
  const h = a.height ?? a.exifInfo?.exifImageHeight ?? 0;
  if (!w || !h) return false;
  if (/\.png$/i.test(name) && Math.min(w, h) >= 640) {
    const long = Math.max(w, h) / Math.min(w, h);
    // Phones from 16:9 on; 4:3 only in the exact sizes of iPads.
    return (long >= 1.77 && long <= 2.25) || [1488, 1536, 1620, 1640, 1668, 2048, 2064].includes(Math.min(w, h));
  }
  return h / w >= 2.12 && h / w <= 2.24;
}

export async function screenshots(ctx: Ctx): Promise<Asset[]> {
  const out: Found[] = [];
  const PARALLEL = 3;
  try {
    for (let page = 1, more = true; more && page < 60; page += PARALLEL) {
      const pages = await Promise.all(Array.from({ length: PARALLEL }, (_, i) => searchPage(ctx, "metadata", { make: null, order: "desc", size: 1000, page: page + i })));
      for (const p of pages) out.push(...p.items.filter(isScreenshot));
      more = pages[PARALLEL - 1].more;
    }
  } catch (err) {
    // Older versions cannot search for "no camera": by name only.
    if (!(err instanceof ServiceError) || err.status !== 400) throw err;
    for (const originalFileName of ["screenshot", "bildschirmfoto"]) out.push(...(await searchPage(ctx, "metadata", { originalFileName, order: "desc", size: 1000, page: 1 })).items);
  }
  return [...new Map(out.map((a) => [a.id, immich.toAsset(a)])).values()].sort((x, y) => y.createdAt.localeCompare(x.createdAt));
}

const BLURRY_QUERIES = ["a blurry out of focus photo", "a shaky photo with motion blur"];

/** Photos that look blurry to Immich's image search, most likely first. Only a guess: the browser measures them. */
export async function blurryCandidates(ctx: Ctx): Promise<Asset[]> {
  const lists = await Promise.all(BLURRY_QUERIES.map((query) => searchPage(ctx, "smart", { query, page: 1, size: 500 })));
  const rank = new Map<string, { asset: Asset; at: number }>();
  for (const { items } of lists)
    items.forEach((a, at) => {
      const seen = rank.get(a.id);
      if (!seen) rank.set(a.id, { asset: immich.toAsset(a), at });
      else seen.at = Math.min(seen.at, at);
    });
  return [...rank.values()].sort((x, y) => x.at - y.at).map((x) => x.asset);
}
