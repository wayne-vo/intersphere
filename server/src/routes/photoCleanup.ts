import { Hono } from "hono";
import { z } from "zod";
import { requireUser, type AppEnv } from "../auth.js";
import { restoreAssets } from "../services/immich.js";
import * as cleanup from "../services/photoCleanup.js";
import { ctxFor, pageQ, uuid } from "./photos.js";

const idList = z.object({ ids: z.array(uuid).min(1).max(5000) });

/** /api/photos/cleanup – trash and archive. */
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
  });
