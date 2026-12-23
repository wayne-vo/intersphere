import { Hono } from "hono";
import { z } from "zod";
import { requireUser, type AppEnv } from "../auth.js";
import { restoreAssets } from "../services/immich.js";
import * as cleanup from "../services/photoCleanup.js";
import * as locked from "../services/photoLocked.js";
import { ctxFor, pageQ, uuid } from "./photos.js";

const idList = z.object({ ids: z.array(uuid).min(1).max(5000) });

/** /api/photos/cleanup – trash, archive, duplicates and suggestions for sorting out. */
export const cleanupRoutes = new Hono<AppEnv>()
  .use(requireUser)

  .get("/trash", async (c) => c.json(await cleanup.monthPage(ctxFor(c), cleanup.TRASH, pageQ(c))))
  .get("/trash/info", async (c) => {
    const ctx = ctxFor(c);
    const [count, days] = await Promise.all([cleanup.countOf(ctx, cleanup.TRASH), cleanup.trashDays(ctx)]);
    return c.json({ count, days });
  })
  .post("/trash/restore", async (c) => {
    await restoreAssets(ctxFor(c), idList.parse(await c.req.json()).ids);
    return c.json({ ok: true });
  })
  .post("/trash/restore-all", async (c) => {
    await cleanup.restoreAll(ctxFor(c));
    return c.json({ ok: true });
  })
  /** For good – the page asks before. */
  .post("/trash/delete", async (c) => {
    await cleanup.deleteForever(ctxFor(c), idList.parse(await c.req.json()).ids);
    return c.json({ ok: true });
  })
  .post("/trash/empty", async (c) => {
    await cleanup.emptyTrash(ctxFor(c));
    return c.json({ ok: true });
  })

  .get("/archive", async (c) => c.json(await cleanup.monthPage(ctxFor(c), cleanup.ARCHIVE, pageQ(c))))
  .put("/archive", async (c) => {
    const body = idList.extend({ archived: z.boolean() }).parse(await c.req.json());
    await cleanup.setVisibility(ctxFor(c), body.ids, body.archived ? "archive" : "timeline");
    return c.json({ ok: true });
  })

  // Locked folder: everything but putting photos in needs it to be open on this device.
  .get("/locked/status", async (c) => c.json(await locked.status(c.get("user").id, c.get("sessionHash"))))
  .post("/locked/unlock", async (c) => {
    const body = z.object({ pin: z.string().regex(/^\d{6}$/), password: z.string().min(1).max(500).optional(), create: z.boolean().optional() }).parse(await c.req.json());
    await locked.unlock(c.get("user").id, c.get("sessionHash"), body);
    return c.json({ ok: true });
  })
  .post("/locked/lock", async (c) => {
    await locked.lock(c.get("user").id, c.get("sessionHash"));
    return c.json({ ok: true });
  })
  .get("/locked", async (c) => {
    c.header("cache-control", "no-store");
    return c.json(await cleanup.monthPage(locked.requireOpen(c.get("user").id, c.get("sessionHash")), locked.LOCKED, pageQ(c)));
  })
  .post("/locked/add", async (c) => {
    await cleanup.setVisibility(ctxFor(c), idList.parse(await c.req.json()).ids, "locked");
    return c.json({ ok: true });
  })
  .post("/locked/remove", async (c) => {
    await cleanup.setVisibility(locked.requireOpen(c.get("user").id, c.get("sessionHash")), idList.parse(await c.req.json()).ids, "timeline");
    return c.json({ ok: true });
  })
  /** For good, as in Immich: the trash would show them to everyone holding the device. */
  .post("/locked/delete", async (c) => {
    await cleanup.deleteForever(locked.requireOpen(c.get("user").id, c.get("sessionHash")), idList.parse(await c.req.json()).ids);
    return c.json({ ok: true });
  })

  // Piles for "Aussortieren".
  .get("/screenshots", async (c) => c.json(await cleanup.screenshots(ctxFor(c))))
  .get("/blurry", async (c) => c.json(await cleanup.blurryCandidates(ctxFor(c))))

  .get("/duplicates", async (c) => c.json(await cleanup.duplicates(ctxFor(c))))
  /** Every photo of a group is named, either to keep or for the trash. At least one stays. */
  .post("/duplicates", async (c) => {
    const body = z
      .object({ groups: z.array(z.object({ id: uuid, keep: z.array(uuid).min(1).max(1000), trash: z.array(uuid).max(1000) })).min(1).max(100) })
      .parse(await c.req.json());
    return c.json({ failed: await cleanup.resolveDuplicates(ctxFor(c), body.groups) });
  });
