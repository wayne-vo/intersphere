import { Hono, type Context } from "hono";
import { z } from "zod";
import { requireUser, type AppEnv } from "../auth.js";
import { resolve } from "../services/connections.js";
import { call, ServiceError } from "../services/http.js";
import * as immich from "../services/immich.js";
import { fileIntoAlbumFolder, forgetPlacement, moveAssets, noteFiled, notePlacedAlbum, setPendingFolder } from "../services/photoPlacement.js";
import { openCtx } from "../services/photoLocked.js";
import * as files from "../services/files.js";
import * as paperless from "../services/paperless.js";
import { db, now } from "../db.js";
import { getServices } from "../settings.js";
import { expiry, shareSchema } from "./share.js";

export function ctxFor(c: Context<AppEnv>): immich.Ctx {
  const r = resolve(c.get("user").id, "immich");
  return { target: r.target, creds: r.creds };
}


export const uuid = z.string().regex(/^[0-9a-f-]{36}$/i);
export const pageQ = (c: Context) => z.coerce.number().int().min(1).max(1000).default(1).parse(c.req.query("page"));

/** Immich refuses photos of the locked folder to the API key with one of these. */
const REFUSED = [400, 401, 403, 404];

/** An answer about one photo: also about one of the locked folder, if that is open on this device. */
async function withLocked(c: Context<AppEnv>, get: (ctx: immich.Ctx) => Promise<object>) {
  try {
    return c.json(await get(ctxFor(c)));
  } catch (err) {
    const open = err instanceof ServiceError && REFUSED.includes(err.status ?? 0) ? openCtx(c.get("user").id, c.get("sessionHash")) : null;
    if (!open) throw err;
    c.header("cache-control", "no-store");
    return c.json(await get(open));
  }
}

async function relay(c: Context<AppEnv>, path: string, cache: string, attachment = false) {
  const ctx = ctxFor(c);
  const range = c.req.header("range");
  const ask = ({ target, creds }: immich.Ctx) =>
    call("immich", target, path, { headers: { ...immich.headers(creds), accept: "*/*", ...(range ? { range } : {}) }, raw: true, stream: true, timeoutMs: 60000 });
  let res = await ask(ctx);
  const open = REFUSED.includes(res.status) ? openCtx(c.get("user").id, c.get("sessionHash")) : null;
  if (open) {
    await res.body?.cancel();
    res = await ask(open);
    // Nothing of the locked folder stays on the device.
    cache = "no-store";
  }
  if (res.status === 404) throw new ServiceError("not_found", "immich");
  if (res.status >= 400) throw new ServiceError("bad_response", "immich", `HTTP ${res.status}`, res.status);
  const out = new Headers();
  for (const k of ["content-type", "content-length", "content-range", "accept-ranges", "etag", "last-modified"]) {
    const v = res.headers.get(k);
    if (v) out.set(k, v);
  }
  const disp = res.headers.get("content-disposition");
  if (attachment && disp) out.set("content-disposition", disp.replace(/^inline/, "attachment"));
  out.set("cache-control", cache);
  out.set("x-content-type-options", "nosniff");
  return new Response(res.body as unknown as ReadableStream, { status: res.status, headers: out });
}

export const photoRoutes = new Hono<AppEnv>()
  .use(requireUser)

  .get("/buckets", async (c) => c.json(await immich.buckets(ctxFor(c), c.req.query("partners") === "1" ? immich.WITH_PARTNERS : undefined)))
  .get("/memories", async (c) => c.json(await immich.memories(ctxFor(c))))
  .get("/bucket", async (c) => {
    const b = z.string().min(4).max(40).parse(c.req.query("b"));
    return c.json(await immich.bucket(ctxFor(c), b, c.req.query("partners") === "1" ? immich.WITH_PARTNERS : undefined));
  })

  // ---- Other people on the same Immich: partners (whole library) and shared albums.
  .get("/users", async (c) => c.json(await immich.peopleOnServer(ctxFor(c))))
  .put("/partners/:id", async (c) => {
    const body = z.object({ inTimeline: z.boolean() }).parse(await c.req.json());
    await immich.setPartnerInTimeline(ctxFor(c), uuid.parse(c.req.param("id")), body.inTimeline);
    return c.json({ ok: true });
  })
  /** Lets someone on the same Immich see all of the user's photos – or stops it. */
  .put("/partners/:id/access", async (c) => {
    const body = z.object({ allowed: z.boolean() }).parse(await c.req.json());
    await immich.setPartnerAccess(ctxFor(c), uuid.parse(c.req.param("id")), body.allowed);
    return c.json({ ok: true });
  })
  .put("/albums/:id/members/:userId", async (c) => {
    const body = z.object({ role: z.enum(["editor", "viewer"]) }).parse(await c.req.json());
    await immich.setAlbumMember(ctxFor(c), uuid.parse(c.req.param("id")), uuid.parse(c.req.param("userId")), body.role);
    return c.json({ ok: true });
  })
  .delete("/albums/:id/members/:userId", async (c) => {
    const who = z.union([z.literal("me"), uuid]).parse(c.req.param("userId"));
    await immich.removeAlbumMember(ctxFor(c), uuid.parse(c.req.param("id")), who);
    forgetPlacement(c.get("user").id);
    return c.json({ ok: true });
  })

  .get("/albums", async (c) => c.json(await immich.albums(ctxFor(c))))
  .get("/albums/:id", async (c) => c.json(await immich.album(ctxFor(c), uuid.parse(c.req.param("id")))))

  /**
   * New album, optionally in a folder: its photos are moved into that folder (they get its tag and lose every
   * other one), so the album lies there in every app. Without photos the folder is remembered until some arrive.
   */
  .post("/albums", async (c) => {
    const body = z
      .object({ name: z.string().trim().min(1).max(200), assetIds: z.array(uuid).max(5000).default([]), folderId: uuid.nullable().optional() })
      .parse(await c.req.json());
    const ctx = ctxFor(c);
    const uid = c.get("user").id;
    if (body.folderId && !(await immich.tags(ctx)).some((t) => t.id === body.folderId)) throw new ServiceError("not_found", "immich");
    const album = await immich.createAlbum(ctx, body.name, body.assetIds);
    if (body.folderId) {
      if (body.assetIds.length) await moveAssets(ctx, body.folderId, body.assetIds);
      else setPendingFolder(uid, album.id, body.folderId);
    }
    if (body.folderId) noteFiled(uid, [album.id], body.folderId);
    notePlacedAlbum(uid, { id: album.id, name: body.name, cover: body.assetIds[0] ?? null, count: body.assetIds.length, start: null, end: null, shared: false, updatedAt: new Date().toISOString(), owner: null }, body.folderId ?? null, body.assetIds);
    forgetPlacement(uid);
    return c.json(album, 201);
  })
  .patch("/albums/:id", async (c) => {
    const body = z.object({ name: z.string().trim().min(1).max(200).optional(), description: z.string().max(2000).optional() }).parse(await c.req.json());
    await immich.updateAlbum(ctxFor(c), uuid.parse(c.req.param("id")), body);
    return c.json({ ok: true });
  })
  .delete("/albums/:id", async (c) => {
    await immich.deleteAlbum(ctxFor(c), uuid.parse(c.req.param("id")));
    forgetPlacement(c.get("user").id);
    return c.json({ ok: true });
  })
  .put("/albums/:id/assets", async (c) => {
    const body = z.object({ ids: z.array(uuid).min(1).max(5000) }).parse(await c.req.json());
    const id = uuid.parse(c.req.param("id"));
    await immich.addToAlbum(ctxFor(c), id, body.ids);
    // Photos of an album in a folder lie in that folder.
    await fileIntoAlbumFolder(c.get("user").id, ctxFor(c), id, body.ids);
    forgetPlacement(c.get("user").id);
    return c.json({ ok: true });
  })
  .post("/albums/:id/remove", async (c) => {
    const body = z.object({ ids: z.array(uuid).min(1).max(5000) }).parse(await c.req.json());
    await immich.removeFromAlbum(ctxFor(c), uuid.parse(c.req.param("id")), body.ids);
    forgetPlacement(c.get("user").id);
    return c.json({ ok: true });
  })
  .post("/assets/trash", async (c) => {
    const body = z.object({ ids: z.array(uuid).min(1).max(5000) }).parse(await c.req.json());
    await immich.trashAssets(ctxFor(c), body.ids);
    return c.json({ ok: true });
  })

  // ---- Sorting out (swipe left = Immich trash, right = keep). Kept photos are remembered, so they do not come up again.

  /** Kept photos per month ("YYYY-MM" → number). */
  .get("/sort/progress", (c) => {
    const rows = db.prepare("SELECT month, COUNT(*) AS n FROM photo_kept WHERE user_id = ? GROUP BY month").all(c.get("user").id) as { month: string; n: number }[];
    return c.json(Object.fromEntries(rows.map((r) => [r.month, r.n])));
  })
  /** Which of these photos were kept already. */
  .post("/sort/kept", async (c) => {
    const body = z.object({ ids: z.array(uuid).max(5000) }).parse(await c.req.json());
    const has = db.prepare("SELECT 1 FROM photo_kept WHERE user_id = ? AND asset_id = ?");
    const uid = c.get("user").id;
    return c.json({ ids: body.ids.filter((id) => has.get(uid, id)) });
  })
  /** Decisions in one go. `restore` = undo a deletion, `reset` = undo a keep. Safe to send twice. */
  .post("/sort", async (c) => {
    const ids = z.array(uuid).max(500).default([]);
    const body = z
      .object({ keep: z.array(z.object({ id: uuid, month: z.string().regex(/^\d{4}-\d{2}$/) })).max(500).default([]), trash: ids, restore: ids, reset: ids })
      .parse(await c.req.json());
    const uid = c.get("user").id;
    const ctx = ctxFor(c);
    if (body.restore.length) await immich.restoreAssets(ctx, body.restore);
    const failed = body.trash.length ? await immich.trashEach(ctx, body.trash) : [];
    const add = db.prepare("INSERT OR IGNORE INTO photo_kept (user_id, asset_id, month, created_at) VALUES (?, ?, ?, ?)");
    const drop = db.prepare("DELETE FROM photo_kept WHERE user_id = ? AND asset_id = ?");
    for (const id of [...body.trash, ...body.reset]) drop.run(uid, id);
    for (const k of body.keep) add.run(uid, k.id, k.month, now());
    return c.json({ failed });
  })

  /** Public share link (Immich's own share page). */
  .post("/share", async (c) => {
    const body = shareSchema
      .extend({ assetIds: z.array(uuid).min(1).max(5000).optional(), albumId: uuid.optional() })
      .refine((b) => !!b.assetIds !== !!b.albumId, "assetIds_or_albumId")
      .parse(await c.req.json());
    const base = getServices().immich.url;
    if (!base) throw new ServiceError("not_configured", "immich");
    const link = await immich.createShareLink(ctxFor(c), { ...body, expiresAt: expiry(body.expiresDays) });
    return c.json({ url: `${base}/share/${link.key}` });
  })

  .get("/people", async (c) => c.json(await immich.people(ctxFor(c))))
  .get("/people/:id/assets", async (c) => c.json(await immich.personAssets(ctxFor(c), uuid.parse(c.req.param("id")), pageQ(c))))
  .get("/people/:id/thumb", (c) => relay(c, `/api/people/${uuid.parse(c.req.param("id"))}/thumbnail`, "private, max-age=86400"))

  .get("/favorites", async (c) => c.json(await immich.favoriteAssets(ctxFor(c), pageQ(c))))

  .get("/search", async (c) => {
    const q = z.string().trim().min(1).max(200).parse(c.req.query("q"));
    return c.json(await immich.smartSearch(ctxFor(c), q, pageQ(c)));
  })

  /** Photos that look like documents (receipts, letters, forms …), minus the ones marked "not a document". */
  .get("/document-candidates", async (c) => {
    const uid = c.get("user").id;
    const dismissed = new Set(
      (db.prepare("SELECT asset_id FROM photo_not_document WHERE user_id = ?").all(uid) as { asset_id: string }[]).map((r) => r.asset_id),
    );
    const items = (await immich.documentCandidates(ctxFor(c))).filter((a) => !dismissed.has(a.id));
    return c.json({ items });
  })
  .post("/document-candidates/dismiss", async (c) => {
    const body = z.object({ ids: z.array(uuid).min(1).max(1000) }).parse(await c.req.json());
    const uid = c.get("user").id;
    const ins = db.prepare("INSERT OR IGNORE INTO photo_not_document (user_id, asset_id, created_at) VALUES (?, ?, ?)");
    for (const id of body.ids) ins.run(uid, id, now());
    return c.json({ ok: true });
  })
  /**
   * Hands a photo to Paperless (optionally with an area's tag). The photo stays in Immich;
   * the client moves it to the Immich trash once Paperless reports the document as consumed.
   */
  .post("/assets/:id/to-paperless", async (c) => {
    const body = z.object({ tag: z.number().int().positive().nullable().optional() }).parse(await c.req.json().catch(() => ({})));
    const file = await immich.documentFile(ctxFor(c), uuid.parse(c.req.param("id")));
    const pl = resolve(c.get("user").id, "paperless");
    return c.json(await paperless.upload({ target: pl.target, creds: pl.creds }, file, { tags: body.tag ? [body.tag] : undefined }));
  })

  .get("/assets/:id", (c) => withLocked(c, (ctx) => immich.assetInfo(ctx, uuid.parse(c.req.param("id")))))
  .get("/assets/:id/text", (c) => withLocked(c, async (ctx) => ({ lines: await immich.photoText(ctx, uuid.parse(c.req.param("id"))) })))
  .get("/assets/:id/thumb", (c) => {
    const asked = c.req.query("size");
    const size = asked === "preview" || asked === "fullsize" ? asked : "thumbnail";
    return relay(c, `/api/assets/${uuid.parse(c.req.param("id"))}/thumbnail?size=${size}`, "private, max-age=2592000, immutable");
  })
  .get("/assets/:id/original", (c) => relay(c, `/api/assets/${uuid.parse(c.req.param("id"))}/original`, "private, no-cache", true))
  .get("/assets/:id/video", (c) => relay(c, `/api/assets/${uuid.parse(c.req.param("id"))}/video/playback`, "private, max-age=3600"))

  .get("/map", async (c) => {
    const ctx = ctxFor(c);
    const [points, styles] = await Promise.all([immich.mapPoints(ctx), immich.mapStyles(ctx)]);
    return c.json({ points, styles });
  })
  .post("/map/assets", async (c) => {
    const body = z.object({ ids: z.array(uuid).min(1).max(100) }).parse(await c.req.json());
    return c.json(await immich.assetsById(ctxFor(c), body.ids));
  })

  .get("/stacks/:id", async (c) => c.json(await immich.stack(ctxFor(c), uuid.parse(c.req.param("id")))))
  .put("/stacks/:id", async (c) => {
    const body = z.object({ top: uuid }).parse(await c.req.json());
    await immich.setStackTop(ctxFor(c), uuid.parse(c.req.param("id")), body.top);
    return c.json({ ok: true });
  })

  .put("/favorite", async (c) => {
    const body = z.object({ ids: z.array(uuid).min(1).max(500), favorite: z.boolean() }).parse(await c.req.json());
    await immich.setFavorite(ctxFor(c), body.ids, body.favorite);
    return c.json({ ok: true });
  })

  /** Direct upload from the browser (photo library on iPhone/iPad, files on the desktop). */
  .put("/upload", async (c) => {
    const q = z
      .object({ name: z.string().trim().min(1).max(250), mtime: z.coerce.number().int().nonnegative().optional(), albumId: uuid.optional() })
      .parse(c.req.query());
    const type = c.req.header("content-type") ?? "application/octet-stream";
    if (!/^(image|video)\//.test(type)) throw new ServiceError("invalid", "immich", "not_media");
    const size = Number(c.req.header("content-length") ?? NaN);
    if (!Number.isFinite(size) || size <= 0) throw new ServiceError("invalid", "immich", "length_required");
    if (!c.req.raw.body) throw new ServiceError("invalid", "immich", "empty");
    const ctx = ctxFor(c);
    const res = await immich.uploadStream(ctx, {
      name: q.name,
      type,
      size,
      mtime: q.mtime ?? Date.now(),
      stream: c.req.raw.body as unknown as AsyncIterable<Uint8Array>,
    });
    if (q.albumId) {
      await immich.addToAlbum(ctx, q.albumId, [res.id]);
      await fileIntoAlbumFolder(c.get("user").id, ctx, q.albumId, [res.id]);
    }
    return c.json(res);
  })

  /**
   * "Zu Fotos": moves a picture or video from Nextcloud into Immich (optionally into an album).
   * The original goes to the Nextcloud trash only after Immich has confirmed the asset
   * (also when Immich already had it – then it is a true duplicate).
   */
  .post("/from-nextcloud", async (c) => {
    const body = z
      .object({ path: z.string().min(2).max(2000), albumId: uuid.nullable().optional(), keepOriginal: z.boolean().default(false) })
      .parse(await c.req.json());
    const uid = c.get("user").id;
    const ctx = ctxFor(c);
    const nc = resolve(uid, "nextcloud");
    const ncCtx = { target: nc.target, creds: nc.creds };
    const entry = await files.stat(ncCtx, body.path);
    if (!entry || entry.type !== "file") throw new ServiceError("not_found", "nextcloud");
    if (!/^(image|video)\//.test(entry.mime)) throw new ServiceError("invalid", "immich", "not_media");
    // Streamed from Nextcloud to Immich: any size, nothing held in memory.
    const file = await files.openFile(ncCtx, entry.path);
    const res = await immich.uploadStream(ctx, {
      name: entry.name,
      type: entry.mime || file.type,
      size: Number.isFinite(file.size) ? file.size : entry.size,
      mtime: entry.mtime,
      stream: file.stream,
    });
    if (body.albumId) {
      await immich.addToAlbum(ctx, body.albumId, [res.id]);
      await fileIntoAlbumFolder(uid, ctx, body.albumId, [res.id]);
    }
    let trashed = false;
    if (!body.keepOriginal) {
      await files.remove(ncCtx, entry.path);
      trashed = true;
    }
    return c.json({ id: res.id, duplicate: res.duplicate, trashed });
  });

