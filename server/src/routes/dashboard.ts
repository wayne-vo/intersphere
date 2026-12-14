import { Hono } from "hono";
import { requireUser, type AppEnv } from "../auth.js";
import { resolve } from "../services/connections.js";
import { ServiceError } from "../services/http.js";
import * as immich from "../services/immich.js";
import * as nextcloud from "../services/nextcloud.js";
import * as paperless from "../services/paperless.js";

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

async function settle<T>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (err) {
    if (err instanceof ServiceError) return { ok: false, error: err.code };
    console.error("[dashboard]", err);
    return { ok: false, error: "internal" };
  }
}

export const dashboardRoutes = new Hono<AppEnv>().use(requireUser).get("/", async (c) => {
  const uid = c.get("user").id;
  const [nc, pl, im] = await Promise.all([
    settle(async () => {
      const r = resolve(uid, "nextcloud");
      return nextcloud.stats(r.target, r.creds);
    }),
    settle(async () => {
      const r = resolve(uid, "paperless");
      return paperless.stats(r.target, r.creds);
    }),
    settle(async () => {
      const r = resolve(uid, "immich");
      return immich.stats(r.target, r.creds);
    }),
  ]);
  return c.json({ nextcloud: nc, paperless: pl, immich: im });
});
