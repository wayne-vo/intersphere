import * as immich from "./immich.js";

/**
 * Which folder an album lies in. Immich cannot tag an album, only its photos, so the photos decide: an album
 * lies in the folder whose own (deepest) tag at least half of its photos carry. Immerse uses the very same rule
 * (server/src/folders.ts there, `placeAlbum`), so both apps always show the same structure without sharing
 * anything but the tags in Immich.
 *
 * Ties (photos that lie equally in two folders) are settled the same way in both apps: the folder whose name
 * shares more words with the album name, then the shallower folder, then the path in alphabetical order.
 */
export function placeAlbum(albumName: string, size: number, counts: Map<string, number>, tags: Map<string, immich.Tag>): string | null {
  let best = 0;
  for (const n of counts.values()) best = Math.max(best, n);
  if (!size || best * 2 < size) return null;
  const top = [...counts].filter(([, n]) => n === best).map(([id]) => id);
  if (top.length === 1) return top[0];
  const words = new Set(wordsOf(albumName));
  const score = (id: string) => wordsOf(tags.get(id)?.name ?? "").filter((w) => words.has(w)).length;
  const depth = (id: string) => (tags.get(id)?.value ?? "").split("/").length;
  return top.sort((a, b) => score(b) - score(a) || depth(a) - depth(b) || (tags.get(a)?.value ?? "").localeCompare(tags.get(b)?.value ?? ""))[0];
}

const wordsOf = (s: string) =>
  s
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 1);

export interface Placement {
  tags: immich.Tag[];
  /** Photos that carry a tag itself (not only one of its sub-tags). */
  direct: Map<string, Set<string>>;
  albums: Awaited<ReturnType<typeof immich.albums>>;
  albumIds: Map<string, string[]>;
  /** albumId → folder (tag) id */
  folderOf: Map<string, string>;
}

export async function computePlacement(ctx: immich.Ctx): Promise<Placement> {
  const tags = await immich.tags(ctx);
  const own = new Map<string, Set<string>>();
  for (let i = 0; i < tags.length; i += 6) {
    await Promise.all(tags.slice(i, i + 6).map(async (t) => own.set(t.id, new Set(await immich.searchIds(ctx, { tagIds: [t.id] })))));
  }
  // Immich's tag search covers the whole subtree: own tag = the tag's photos minus those in a sub-folder.
  const direct = new Map<string, Set<string>>();
  for (const t of tags) {
    const inKids = new Set<string>();
    for (const k of tags) if (k.parentId === t.id) for (const id of own.get(k.id)!) inKids.add(id);
    direct.set(t.id, new Set([...own.get(t.id)!].filter((id) => !inKids.has(id))));
  }
  const albums = await immich.albums(ctx);
  const albumIds = new Map<string, string[]>();
  for (let i = 0; i < albums.length; i += 6) {
    await Promise.all(albums.slice(i, i + 6).map(async (a) => albumIds.set(a.id, await immich.searchIds(ctx, { albumIds: [a.id] }))));
  }
  const byId = new Map(tags.map((t) => [t.id, t]));
  const folderOf = new Map<string, string>();
  for (const a of albums) {
    const ids = albumIds.get(a.id)!;
    const counts = new Map<string, number>();
    for (const [tid, s] of direct) {
      let n = 0;
      for (const id of ids) if (s.has(id)) n++;
      if (n) counts.set(tid, n);
    }
    const tag = placeAlbum(a.name, ids.length, counts, byId);
    if (tag) folderOf.set(a.id, tag);
  }
  return { tags, direct, albums, albumIds, folderOf };
}

// ---- Per-user cache: computing needs one search per tag and album --------------------------

const FRESH = 5 * 60_000;
const store = new Map<string, { at: number; value?: Placement; running?: Promise<Placement> }>();

/** The placement, at most five minutes old (an older one is returned while a new one is computed). */
export async function placement(userId: string, ctx: immich.Ctx): Promise<Placement> {
  const e = refresh(userId, ctx);
  if (e.value) return e.value;
  return e.running!;
}

/**
 * The placement if one is known (possibly a few minutes old), else null while the first one is computed
 * (that takes one search per tag and album – half a minute for a few hundred). Pages show what they have
 * and ask again.
 */
export function peekPlacement(userId: string, ctx: immich.Ctx): Placement | null {
  return refresh(userId, ctx).value ?? null;
}

function refresh(userId: string, ctx: immich.Ctx) {
  const e = store.get(userId) ?? { at: 0 };
  store.set(userId, e);
  const stale = Date.now() - e.at > FRESH;
  if (stale && !e.running) {
    e.running = computePlacement(ctx)
      .then((v) => {
        e.value = v;
        e.at = Date.now();
        return v;
      })
      .catch((err: unknown) => {
        console.warn(`photo placement for ${userId} failed: ${(err as Error).message}`);
        throw err;
      })
      .finally(() => {
        e.running = undefined;
      });
    e.running.catch(() => {});
  }
  return e;
}

/**
 * After tags or albums changed: the next request starts a fresh computation and gets the old result until it
 * is done (album moves already update it in place, see `moveAlbums`).
 */
export function forgetPlacement(userId: string) {
  const e = store.get(userId);
  if (e) e.at = 0;
}

/**
 * Files albums into a folder (or none): their photos get the folder's tag and lose every other one, except
 * where another album lying in that other folder holds the photo too (one photo in two albums in two folders).
 */
export async function moveAlbums(ctx: immich.Ctx, p: Placement, albumIds: string[], target: string | null) {
  for (const albumId of albumIds) {
    const ids = p.albumIds.get(albumId) ?? (await immich.searchIds(ctx, { albumIds: [albumId] }));
    if (!ids.length) continue;
    const others = p.tags.filter((t) => t.id !== target);
    for (let i = 0; i < others.length; i += 6) {
      await Promise.all(
        others.slice(i, i + 6).map(async (t) => {
          const keep = new Set<string>();
          for (const [other, tag] of p.folderOf) if (tag === t.id && other !== albumId) for (const id of p.albumIds.get(other) ?? []) keep.add(id);
          // Every other tag is asked (the cached tag sets may be a few minutes old); Immich ignores photos without it.
          const off = ids.filter((id) => !keep.has(id));
          if (off.length) await immich.untagAssets(ctx, t.id, off);
        }),
      );
    }
    if (target) await immich.tagAssets(ctx, target, ids);
    if (target) p.folderOf.set(albumId, target);
    else p.folderOf.delete(albumId);
  }
}
