import { Hono } from "hono";
import { z } from "zod";
import { requireUser, type AppEnv } from "../auth.js";
import { SOURCES, TARGETS, translate } from "../services/translate.js";

/** Translation on this server (see services/translate.ts). 202 with the progress while a language is loaded for the first time. */
export const translateRoutes = new Hono<AppEnv>()
  .use(requireUser)
  .get("/languages", (c) => c.json({ from: SOURCES, to: TARGETS }))
  .post("/", async (c) => {
    const body = z
      .object({
        texts: z.array(z.string().max(5000)).min(1).max(500),
        from: z.string().refine((s) => SOURCES.includes(s), "unknown_language").optional(),
        to: z.enum(TARGETS).optional(),
      })
      .parse(await c.req.json());
    const res = await translate(body.texts, body.to, body.from, c.get("user").locale === "en" ? "en" : "de", 700);
    return c.json(res, "progress" in res ? 202 : 200);
  });
