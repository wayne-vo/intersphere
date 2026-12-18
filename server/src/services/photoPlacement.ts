import { db, now } from "../db.js";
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
  /** The tag tree it was worked out for (see `tagSignature`). */
  tagSig: string;
}

/** Changes when a folder is created, deleted, renamed or moved anywhere (also in another app). */
export const tagSignature = (tags: immich.Tag[]) =>
  tags
    .map((t) => `${t.id}:${t.value}`)
    .sort()
    .join("|");

export async function computePlacement(ctx: immich.Ctx, pending = new Map<string, string>()): Promise<Placement> {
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
    // A new, still empty album lies in the folder it was created in (its photos decide later).
    const chosen = pending.get(a.id);
    if (!ids.length && chosen && byId.has(chosen)) {
      folderOf.set(a.id, chosen);
      continue;
    }
    const counts = new Map<string, number>();
    for (const [tid, s] of direct) {
      let n = 0;
      for (const id of ids) if (s.has(id)) n++;
      if (n) counts.set(tid, n);
    }
    const tag = placeAlbum(a.name, ids.length, counts, byId);
    if (tag) folderOf.set(a.id, tag);
  }
  return { tags, direct, albums, albumIds, folderOf, tagSig: tagSignature(tags) };
}

// ---- Per-user cache: computing needs one search per tag and album --------------------------

const FRESH = 5 * 60_000;
/** How long Immich may take to write and re-read the sidecars after a tag change. */
const SETTLE = 90_000;
const store = new Map<
  string,
  {
    at: number;
    value?: Placement;
    running?: Promise<Placement>;
    /** Albums filed by hand: when and where to. A computation that started before must not undo them. */
    filed?: Map<string, { at: number; folder: string | null }>;
  }
>();

/** Remembers that albums were just filed by hand (moved or created), see `refresh`. */
export function noteFiled(userId: string, albumIds: string[], folder: string | null) {
  const e = store.get(userId) ?? { at: 0 };
  store.set(userId, e);
  e.filed ??= new Map();
  for (const id of albumIds) e.filed.set(id, { at: Date.now(), folder });
  if (e.value) for (const id of albumIds) folder ? e.value.folderOf.set(id, folder) : e.value.folderOf.delete(id);
}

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
export function peekPlacement(userId: string, ctx: immich.Ctx, current?: immich.Tag[]): Placement | null {
  const e = store.get(userId);
  // Folders changed since (e.g. folders dissolved in another app): the old answer would put albums into
  // folders that are gone and show their photos loose. Work it out again and say so.
  if (e?.value && current && e.value.tagSig !== tagSignature(current)) {
    e.at = 0;
    e.value = undefined;
  }
  return refresh(userId, ctx).value ?? null;
}

function refresh(userId: string, ctx: immich.Ctx) {
  const e = store.get(userId) ?? { at: 0 };
  store.set(userId, e);
  const stale = Date.now() - e.at > FRESH;
  if (stale && !e.running) {
    const started = Date.now();
    e.running = computePlacement(ctx, pendingFolders(userId))
      .then((v) => {
        // Albums filed while this ran (the tags it read are older) or shortly before (Immich may still be
        // re-reading its sidecars and briefly show old tags): keep what was done by hand and work it out once
        // more in a minute and a half.
        let late = false;
        for (const [id, f] of e.filed ?? []) {
          if (f.at < started - SETTLE) continue;
          late = true;
          if (f.folder) v.folderOf.set(id, f.folder);
          else v.folderOf.delete(id);
        }
        e.value = v;
        e.at = late ? Date.now() - FRESH + SETTLE : Date.now();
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
    const offs: { path: string; ids: string[] }[] = [];
    for (let i = 0; i < others.length; i += 6) {
      await Promise.all(
        others.slice(i, i + 6).map(async (t) => {
          const keep = new Set<string>();
          for (const [other, tag] of p.folderOf) if (tag === t.id && other !== albumId) for (const id of p.albumIds.get(other) ?? []) keep.add(id);
          // Every other tag is asked (the cached tag sets may be a few minutes old); Immich ignores photos without it.
          const off = ids.filter((id) => !keep.has(id));
          if (off.length) {
            await immich.untagAssets(ctx, t.id, off);
            offs.push({ path: t.value, ids: off });
          }
        }),
      );
    }
    if (target) await immich.tagAssets(ctx, target, ids);
    verifyLater(ctx, { off: offs });
    if (target) p.folderOf.set(albumId, target);
    else p.folderOf.delete(albumId);
  }
}

// ---- Folder of a new album that has no photos yet -------------------------------------------

export function pendingFolders(userId: string): Map<string, string> {
  const rows = db.prepare("SELECT album_id, tag_id FROM photo_album_folders WHERE user_id = ?").all(userId) as { album_id: string; tag_id: string }[];
  return new Map(rows.map((r) => [r.album_id, r.tag_id]));
}

export function setPendingFolder(userId: string, albumId: string, tagId: string | null) {
  if (!tagId) db.prepare("DELETE FROM photo_album_folders WHERE user_id = ? AND album_id = ?").run(userId, albumId);
  else
    db.prepare(
      `INSERT INTO photo_album_folders (user_id, album_id, tag_id, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id, album_id) DO UPDATE SET tag_id = excluded.tag_id`,
    ).run(userId, albumId, tagId, now());
}

/** The folder an album lies in (by its photos, or the one chosen while it was empty), if known. */
export function folderOfAlbum(userId: string, ctx: immich.Ctx, albumId: string): string | null {
  return peekPlacement(userId, ctx)?.folderOf.get(albumId) ?? pendingFolders(userId).get(albumId) ?? null;
}

// ---- Tag changes that stick ----------------------------------------------------------------------

/*
 * Immich writes every tag change of a photo into its XMP sidecar and reads that file back right after
 * (SidecarWrite → AssetExtractMetadata, which re-creates every tag path it finds there). When several changes hit
 * the same photo quickly, a read-back can pick up an older sidecar: a tag that was just taken off comes back, a
 * deleted folder is created again (seen 2026-12-18 after dissolving a folder). Hence:
 *  - a tag is only deleted once no photo carries it any more (`deleteTagSafely`);
 *  - after every change, `verifyLater` checks the result a few times while Immich settles, and repairs it.
 * Immerse does the same (server/src/folders.ts).
 */

/** Deletes a tag and everything below it: first off every photo, then the empty tags. */
export async function deleteTagSafely(ctx: immich.Ctx, id: string) {
  const all = await immich.tags(ctx);
  const root = all.find((t) => t.id === id);
  if (!root) return;
  const subtree = all.filter((t) => t.id === id || t.value.startsWith(root.value + "/"));
  for (const t of subtree) {
    const ids = await immich.searchIds(ctx, { tagIds: [t.id] });
    if (ids.length) await immich.untagAssets(ctx, t.id, ids);
  }
  await immich.deleteTag(ctx, id);
  verifyLater(ctx, { gone: subtree.map((t) => t.value) });
}

export interface Expectation {
  /** Tag paths that must not exist any more. */
  gone?: string[];
  /** Photos that must not carry these tags any more. */
  off?: { path: string; ids: string[] }[];
}

const VERIFY_AFTER = [10_000, 30_000, 75_000];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Re-checks a tag change while Immich re-reads its sidecars, and undoes what came back. */
export function verifyLater(ctx: immich.Ctx, exp: Expectation) {
  if (!exp.gone?.length && !exp.off?.length) return;
  void (async () => {
    let waited = 0;
    for (const at of VERIFY_AFTER) {
      await sleep(at - waited);
      waited = at;
      try {
        const all = await immich.tags(ctx);
        const byPath = new Map(all.map((t) => [t.value.toLowerCase(), t]));
        for (const o of exp.off ?? []) {
          const t = byPath.get(o.path.toLowerCase());
          if (!t || !o.ids.length) continue;
          const want = new Set(o.ids);
          const back = (await immich.searchIds(ctx, { tagIds: [t.id] })).filter((id) => want.has(id));
          if (back.length) await immich.untagAssets(ctx, t.id, back);
        }
        // Deepest first, so a parent is empty by the time it is looked at.
        for (const path of [...(exp.gone ?? [])].sort((a, b) => b.split("/").length - a.split("/").length)) {
          const t = byPath.get(path.toLowerCase());
          if (!t) continue;
          const ids = await immich.searchIds(ctx, { tagIds: [t.id] });
          if (ids.length) await immich.untagAssets(ctx, t.id, ids);
          else if (!all.some((k) => k.parentId === t.id)) await immich.deleteTag(ctx, t.id);
        }
      } catch (e) {
        console.warn(`photo folders: verify failed: ${(e as Error).message}`);
      }
    }
  })();
}

/**
 * Moves photos into a folder: they get its tag and lose every other folder tag, so a photo lies in exactly one
 * folder (the same rule Immerse uses when it files an album). Immich has no "which tags does this photo have"
 * in bulk, so every other tag is asked to let go of the photos (harmless where they never had it).
 */
export async function moveAssets(ctx: immich.Ctx, targetId: string, ids: string[]) {
  await immich.tagAssets(ctx, targetId, ids);
  const others = (await immich.tags(ctx)).filter((t) => t.id !== targetId);
  for (let i = 0; i < others.length; i += 6) await Promise.all(others.slice(i, i + 6).map((t) => immich.untagAssets(ctx, t.id, ids)));
  verifyLater(ctx, { off: others.map((t) => ({ path: t.value, ids })) });
}


/**
 * Puts photos that were just added to an album (or created with it) into the album's folder: they get its tag
 * and lose every other one (`moveAssets`), so they lie where the album lies.
 */
export async function fileIntoAlbumFolder(userId: string, ctx: immich.Ctx, albumId: string, ids: string[]) {
  const folder = folderOfAlbum(userId, ctx, albumId);
  if (!folder || !ids.length) return;
  await moveAssets(ctx, folder, ids);
  forgetPlacement(userId);
}

/** Notes a new album in the cached placement, so folder pages show it at once. */
export function notePlacedAlbum(userId: string, album: Placement["albums"][number], folderId: string | null, ids: string[]) {
  const p = store.get(userId)?.value;
  if (!p) return;
  if (!p.albums.some((a) => a.id === album.id)) p.albums.unshift(album);
  p.albumIds.set(album.id, ids);
  if (folderId) p.folderOf.set(album.id, folderId);
}
