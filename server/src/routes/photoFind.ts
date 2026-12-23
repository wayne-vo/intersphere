import { Hono, type Context } from "hono";
import { z } from "zod";
import { requireUser, type AppEnv } from "../auth.js";
import { resolve } from "../services/connections.js";
import type { Ctx } from "../services/immich.js";
import { similar, textSearch } from "../services/photoFind.js";

/** Finding photos: by the text in them, and by what looks alike. */

function ctxFor(c: Context<AppEnv>): Ctx {
  const r = resolve(c.get("user").id, "immich");
  return { target: r.target, creds: r.creds };
}

const uuid = z.string().regex(/^[0-9a-f-]{36}$/i);

export const photoFindRoutes = new Hono<AppEnv>()
  .use(requireUser)
  .get("/text", async (c) => {
    const q = z.string().trim().min(1).max(200).parse(c.req.query("q"));
    const page = z.coerce.number().int().min(1).max(1000).default(1).parse(c.req.query("page"));
    return c.json(await textSearch(ctxFor(c), q, page));
  })
  .get("/similar/:id", async (c) => c.json(await similar(ctxFor(c), uuid.parse(c.req.param("id")))));
