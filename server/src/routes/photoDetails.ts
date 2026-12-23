import { Hono, type Context } from "hono";
import { z } from "zod";
import { requireUser, type AppEnv } from "../auth.js";
import { resolve } from "../services/connections.js";
import type { Ctx } from "../services/immich.js";
import { searchPlaces, updateDetails, updateMany } from "../services/photoDetails.js";

/** Date, place and description of photos (saved in Immich). */

function ctxFor(c: Context<AppEnv>): Ctx {
  const r = resolve(c.get("user").id, "immich");
  return { target: r.target, creds: r.creds };
}

const uuid = z.string().regex(/^[0-9a-f-]{36}$/i);
const place = z.object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180) });
const description = z.string().max(5000);

export const photoDetailRoutes = new Hono<AppEnv>()
  .use(requireUser)
  .get("/places", async (c) => c.json(await searchPlaces(ctxFor(c), z.string().trim().min(2).max(100).parse(c.req.query("q")))))
  .put("/bulk", async (c) => {
    const body = z
      .object({ ids: z.array(uuid).min(1).max(5000), shiftMinutes: z.number().int().min(-100_000_000).max(100_000_000).optional(), description: description.optional(), place: place.optional() })
      .parse(await c.req.json());
    await updateMany(ctxFor(c), body.ids, body);
    return c.json({ ok: true });
  })
  .put("/:id", async (c) => {
    const body = z
      .object({
        local: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
          .refine((s) => Number.isFinite(Date.parse(`${s}Z`)))
          .optional(),
        description: description.optional(),
        place: place.optional(),
      })
      .refine((b) => b.local !== undefined || b.description !== undefined || b.place !== undefined, "empty")
      .parse(await c.req.json());
    return c.json(await updateDetails(ctxFor(c), uuid.parse(c.req.param("id")), body));
  });
