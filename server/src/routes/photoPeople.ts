import { Hono, type Context } from "hono";
import { z } from "zod";
import { requireUser, type AppEnv } from "../auth.js";
import { resolve } from "../services/connections.js";
import type { Ctx } from "../services/immich.js";
import { listPeople, mergePeople, setHidden, setName } from "../services/photoPeople.js";

/** Looking after people: names, merging, hiding. Immich is the only place where this is kept. */

function ctxFor(c: Context<AppEnv>): Ctx {
  const r = resolve(c.get("user").id, "immich");
  return { target: r.target, creds: r.creds };
}

const uuid = z.string().regex(/^[0-9a-f-]{36}$/i);

export const photoPeopleRoutes = new Hono<AppEnv>()
  .use(requireUser)
  /** Everyone including hidden people; `like` = most similar faces first. */
  .get("/all", async (c) => c.json(await listPeople(ctxFor(c), uuid.optional().parse(c.req.query("like")))))
  .put("/hidden", async (c) => {
    const body = z.object({ ids: z.array(uuid).min(1).max(1000), hidden: z.boolean() }).parse(await c.req.json());
    await setHidden(ctxFor(c), body.ids, body.hidden);
    return c.json({ ok: true });
  })
  /** The people in `ids` become part of `into`, which keeps its name and picture. Cannot be undone. */
  .post("/merge", async (c) => {
    const body = z
      .object({ into: uuid, ids: z.array(uuid).min(1).max(100) })
      .refine((b) => !b.ids.includes(b.into), "same_person")
      .parse(await c.req.json());
    return c.json(await mergePeople(ctxFor(c), body.into, [...new Set(body.ids)]));
  })
  .put("/:id/name", async (c) => {
    const body = z.object({ name: z.string().trim().max(200) }).parse(await c.req.json());
    await setName(ctxFor(c), uuid.parse(c.req.param("id")), body.name);
    return c.json({ ok: true });
  });
