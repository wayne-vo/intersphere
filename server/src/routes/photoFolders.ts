import { Hono, type Context } from "hono";
import { z } from "zod";
import { requireUser, type AppEnv } from "../auth.js";
import { resolve } from "../services/connections.js";
import { ServiceError } from "../services/http.js";
import * as immich from "../services/immich.js";
import { forgetPlacement, moveAlbums, peekPlacement, placement, type Placement } from "../services/photoPlacement.js";

/**
 * Photo folders: Immich has none, so Intersphere shows the user's tag tree as folders and
 * writes new folders back as tags ("Urlaub/2019/Rom"). Immich stays the only place where the
 * data lives; the Immich app shows the same structure under "Tags".
 *
 * A folder holds sub-folders, albums and single photos, like a directory. An album lies in the
 * folder whose tag its photos carry (services/photoPlacement.ts, same rule as in Immerse); the
 * single photos are the folder's own photos that are in none of those albums.
 */

function ctxFor(c: Context<AppEnv>): immich.Ctx {
  const r = resolve(c.get("user").id, "immich");
  return { target: r.target, creds: r.creds };
}

const uuid = z.string().regex(/^[0-9a-f-]{36}$/i);
/** "/" separates levels in Immich tag paths, so it cannot be part of a folder name. */
const folderName = z
  .string()
  .transform((s) => s.replace(/\s+/g, " ").trim())
  .pipe(z.string().min(1).max(120).regex(/^[^/\\]+$/, "no_slash"));

// ---- Short-lived cache per user (folder pages ask for the same things repeatedly) ------

const TTL = 60_000;
const cache = new Map<string, { at: number; value: unknown }>();

async function cached<T>(userId: string, key: string, load: () => Promise<T>): Promise<T> {
  const k = `${userId}:${key}`;
  const hit = cache.get(k);
  if (hit && Date.now() - hit.at < TTL) return hit.value as T;
  const value = await load();
  cache.set(k, { at: Date.now(), value });
  if (cache.size > 2000) {
    for (const [key2, v] of cache) if (Date.now() - v.at > TTL) cache.delete(key2);
  }
  return value;
}

function forget(userId: string) {
  const prefix = `${userId}:`;
  for (const k of cache.keys()) if (k.startsWith(prefix)) cache.delete(k);
  forgetPlacement(userId);
}

const placementFor = (c: Context<AppEnv>) => placement(c.get("user").id, ctxFor(c));
const peekFor = (c: Context<AppEnv>) => peekPlacement(c.get("user").id, ctxFor(c));

// ---- Tree helpers --------------------------------------------------------------------

const byName = (a: immich.Tag, b: immich.Tag) => a.name.localeCompare(b.name, "de", { numeric: true, sensitivity: "base" });

function childrenOf(all: immich.Tag[], parentId: string | null) {
  return all.filter((t) => t.parentId === parentId).sort(byName);
}

function subtreeIds(all: immich.Tag[], id: string) {
  const out = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const t of all) if (t.parentId && out.has(t.parentId) && !out.has(t.id)) (out.add(t.id), (grew = true));
  }
  return out;
}

async function loadTags(c: Context<AppEnv>) {
  return cached(c.get("user").id, "tags", () => immich.tags(ctxFor(c)));
}

async function allAssets(c: Context<AppEnv>, tagId: string) {
  return cached(c.get("user").id, `all:${tagId}`, () => immich.tagAssetsAll(ctxFor(c), tagId));
}

/** Photos tagged with this tag itself, not only with one of its sub-tags. */
async function directAssets(c: Context<AppEnv>, all: immich.Tag[], tagId: string) {
  return cached(c.get("user").id, `direct:${tagId}`, async () => {
    const own = await allAssets(c, tagId);
    const kids = childrenOf(all, tagId);
    if (!kids.length) return own;
    const inKids = new Set<string>();
    // Sub-folders completely (only ids), so none of their photos shows up here by mistake.
    for (const k of kids) {
      const ids = await cached(c.get("user").id, `ids:${k.id}`, async () => (await immich.tagAssetsAll(ctxFor(c), k.id, 50000)).assets.map((a) => a.id));
      for (const id of ids) inKids.add(id);
    }
    return { assets: own.assets.filter((a) => !inKids.has(a.id)), truncated: own.truncated };
  });
}

async function summaries(c: Context<AppEnv>, all: immich.Tag[], list: immich.Tag[]) {
  const ctx = ctxFor(c);
  const uid = c.get("user").id;
  const out: ({ id: string; name: string; path: string; folders: number } & Awaited<ReturnType<typeof immich.tagSummary>>)[] = [];
  // A few at a time: folders with many sub-folders would otherwise fire dozens of requests at once.
  for (let i = 0; i < list.length; i += 6) {
    const part = await Promise.all(
      list.slice(i, i + 6).map(async (t) => {
        const s = await cached(uid, `sum:${t.id}`, () => immich.tagSummary(ctx, t.id)).catch(() => ({ count: 0, cover: null, thumbhash: null, start: null, end: null }));
        return { id: t.id, name: t.name, path: t.value, folders: all.filter((x) => x.parentId === t.id).length, ...s };
      }),
    );
    out.push(...part);
  }
  return out;
}

/**
 * Re-creates a folder (with everything below it) under a new name and/or parent, then deletes
 * the old one. Immich cannot rename or move a tag: its path is fixed when it is created.
 */
async function relocate(c: Context<AppEnv>, id: string, name: string, parentId: string | null) {
  const ctx = ctxFor(c);
  const all = await immich.tags(ctx);
  const root = all.find((t) => t.id === id);
  if (!root) throw new ServiceError("not_found", "immich");
  if (parentId && subtreeIds(all, id).has(parentId)) throw new ServiceError("invalid", "immich", "into_itself", 400);
  if (childrenOf(all, parentId).some((t) => t.id !== id && t.name.toLowerCase() === name.toLowerCase())) {
    throw new ServiceError("conflict", "immich", "folder_exists", 409);
  }
  // Collect the photos first, so nothing is lost if a step fails halfway.
  const plan: { old: immich.Tag; ids: string[] }[] = [];
  const walk = async (t: immich.Tag) => {
    const own = await immich.tagAssetsAll(ctx, t.id, 50000);
    const kids = childrenOf(all, t.id);
    const inKids = new Set<string>();
    for (const k of kids) for (const a of (await immich.tagAssetsAll(ctx, k.id, 50000)).assets) inKids.add(a.id);
    plan.push({ old: t, ids: own.assets.filter((a) => !inKids.has(a.id)).map((a) => a.id) });
    for (const k of kids) await walk(k);
  };
  await walk(root);

  const created = new Map<string, string>();
  for (const step of plan) {
    const isRoot = step.old.id === id;
    const parent = isRoot ? parentId : created.get(step.old.parentId!)!;
    const fresh = await immich.createTag(ctx, isRoot ? name : step.old.name, parent);
    created.set(step.old.id, fresh.id);
    if (step.ids.length) await immich.tagAssets(ctx, fresh.id, step.ids);
  }
  await immich.deleteTag(ctx, id);
  return created.get(id)!;
}

/**
 * Moves photos into a folder: they get its tag and lose every other folder tag, so a photo lies in exactly one
 * folder (the same rule Immerse uses when it files an album). Immich has no "which tags does this photo have"
 * in bulk, so every other tag is asked to let go of the photos (harmless where they never had it).
 */
async function moveAssets(ctx: immich.Ctx, targetId: string, ids: string[]) {
  await immich.tagAssets(ctx, targetId, ids);
  const others = (await immich.tags(ctx)).filter((t) => t.id !== targetId);
  for (let i = 0; i < others.length; i += 6) await Promise.all(others.slice(i, i + 6).map((t) => immich.untagAssets(ctx, t.id, ids)));
}

/** Albums lying in a folder, newest first, shaped like the albums overview. */
function albumsIn(p: Placement, folderId: string) {
  return p.albums
    .filter((a) => p.folderOf.get(a.id) === folderId)
    .map((a) => ({ id: a.id, name: a.name, cover: a.cover, count: a.count, start: a.start, end: a.end }));
}

/** The folder's albums, or `pending` while the placement is computed for the first time. */
function placedPart(c: Context<AppEnv>, folderId: string) {
  const p = peekFor(c);
  return p ? { albums: albumsIn(p, folderId) } : { albums: [], pending: true };
}

export const folderRoutes = new Hono<AppEnv>()
  .use(requireUser)

  /** The whole tree, flat (for the "move to folder" picker and breadcrumbs). */
  .get("/", async (c) => {
    const all = await loadTags(c);
    return c.json(all.map((t) => ({ id: t.id, name: t.name, path: t.value, parentId: t.parentId })));
  })

  /** Top-level folders with cover and number of photos. */
  .get("/root", async (c) => {
    peekFor(c); // starts working out the albums' folders in the background
    const all = await loadTags(c);
    return c.json({ folders: await summaries(c, all, childrenOf(all, null)) });
  })

  /** Which folder each album lies in (for album pages and the albums overview). */
  .get("/placement", async (c) => {
    const p = peekFor(c);
    if (!p) return c.json({ albums: {}, pending: true });
    const byId = new Map(p.tags.map((t) => [t.id, t]));
    const albums: Record<string, { id: string; name: string; path: string }> = {};
    for (const [albumId, tag] of p.folderOf) {
      const t = byId.get(tag);
      if (t) albums[albumId] = { id: t.id, name: t.name, path: t.value };
    }
    return c.json({ albums });
  })

  /** Files albums into a folder (folderId null = out of every folder). */
  .put("/albums", async (c) => {
    const body = z.object({ albumIds: z.array(uuid).min(1).max(500), folderId: uuid.nullable() }).parse(await c.req.json());
    const p = await placementFor(c);
    if (body.folderId && !p.tags.some((t) => t.id === body.folderId)) throw new ServiceError("not_found", "immich");
    try {
      await moveAlbums(ctxFor(c), p, body.albumIds, body.folderId);
    } finally {
      forget(c.get("user").id);
    }
    return c.json({ ok: true });
  })

  .get("/:id", async (c) => {
    const id = uuid.parse(c.req.param("id"));
    const all = await loadTags(c);
    const tag = all.find((t) => t.id === id);
    if (!tag) throw new ServiceError("not_found", "immich");
    const trail: { id: string; name: string }[] = [];
    for (let p = tag.parentId; p; ) {
      const t = all.find((x) => x.id === p);
      if (!t) break;
      trail.unshift({ id: t.id, name: t.name });
      p = t.parentId;
    }
    return c.json({
      id: tag.id,
      name: tag.name,
      path: tag.value,
      parentId: tag.parentId,
      trail,
      folders: await summaries(c, all, childrenOf(all, id)),
      ...placedPart(c, id),
    });
  })

  /**
   * Photos of a folder: by default the single ones (its own photos that are in none of the
   * albums lying in it); with ?all=1 every photo of the folder and its sub-folders.
   */
  .get("/:id/assets", async (c) => {
    const id = uuid.parse(c.req.param("id"));
    const all = await loadTags(c);
    if (!all.some((t) => t.id === id)) throw new ServiceError("not_found", "immich");
    if (c.req.query("all") === "1") return c.json(await allAssets(c, id));
    const res = await directAssets(c, all, id);
    const p = peekFor(c);
    // Until the albums are known, all of the folder's own photos (the page asks again).
    if (!p) return c.json({ ...res, pending: true });
    const inAlbums = new Set<string>();
    for (const [albumId, tag] of p.folderOf) if (tag === id) for (const a of p.albumIds.get(albumId) ?? []) inAlbums.add(a);
    return c.json({ assets: res.assets.filter((a) => !inAlbums.has(a.id)), truncated: res.truncated });
  })

  .post("/", async (c) => {
    const body = z.object({ name: folderName, parentId: uuid.nullable().default(null), assetIds: z.array(uuid).max(5000).default([]) }).parse(await c.req.json());
    const ctx = ctxFor(c);
    const all = await immich.tags(ctx);
    if (body.parentId && !all.some((t) => t.id === body.parentId)) throw new ServiceError("not_found", "immich");
    if (childrenOf(all, body.parentId).some((t) => t.name.toLowerCase() === body.name.toLowerCase())) {
      throw new ServiceError("conflict", "immich", "folder_exists", 409);
    }
    const tag = await immich.createTag(ctx, body.name, body.parentId);
    if (body.assetIds.length) await moveAssets(ctx, tag.id, body.assetIds);
    forget(c.get("user").id);
    return c.json({ id: tag.id, name: tag.name, path: tag.value }, 201);
  })

  /** Rename and/or move (Immich has neither for tags, so the folder is rebuilt). */
  .patch("/:id", async (c) => {
    const id = uuid.parse(c.req.param("id"));
    const body = z.object({ name: folderName.optional(), parentId: uuid.nullable().optional() }).parse(await c.req.json());
    const all = await loadTags(c);
    const tag = all.find((t) => t.id === id);
    if (!tag) throw new ServiceError("not_found", "immich");
    const name = body.name ?? tag.name;
    const parentId = body.parentId === undefined ? tag.parentId : body.parentId;
    forget(c.get("user").id);
    if (name === tag.name && parentId === tag.parentId) return c.json({ id });
    try {
      return c.json({ id: await relocate(c, id, name, parentId) });
    } finally {
      forget(c.get("user").id);
    }
  })

  /** Deletes the folder and its sub-folders; the photos stay in Immich. */
  .delete("/:id", async (c) => {
    await immich.deleteTag(ctxFor(c), uuid.parse(c.req.param("id")));
    forget(c.get("user").id);
    return c.json({ ok: true });
  })

  /** Moves photos into the folder (out of any other folder). */
  .put("/:id/assets", async (c) => {
    const body = z.object({ ids: z.array(uuid).min(1).max(5000) }).parse(await c.req.json());
    await moveAssets(ctxFor(c), uuid.parse(c.req.param("id")), body.ids);
    forget(c.get("user").id);
    return c.json({ ok: true });
  })

  .post("/:id/remove", async (c) => {
    const body = z.object({ ids: z.array(uuid).min(1).max(5000) }).parse(await c.req.json());
    await immich.untagAssets(ctxFor(c), uuid.parse(c.req.param("id")), body.ids);
    forget(c.get("user").id);
    return c.json({ ok: true });
  });
