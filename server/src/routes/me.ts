import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { requireUser, type AppEnv } from "../auth.js";
import { hashPassword, verifyPassword } from "../crypto.js";
import { db, now } from "../db.js";
import { displayNameSchema, passwordSchema } from "./auth.js";

export const meRoutes = new Hono<AppEnv>()
  .use(requireUser)

  .patch("/", async (c) => {
    const user = c.get("user");
    const body = z
      .object({
        displayName: displayNameSchema.optional(),
        theme: z.enum(["system", "light", "dark"]).optional(),
        locale: z.enum(["de", "en"]).optional(),
      })
      .parse(await c.req.json());
    db.prepare(
      "UPDATE users SET display_name = COALESCE(?, display_name), theme = COALESCE(?, theme), locale = COALESCE(?, locale), updated_at = ? WHERE id = ?",
    ).run(body.displayName ?? null, body.theme ?? null, body.locale ?? null, now(), user.id);
    return c.json({ ok: true });
  })

  .post("/password", async (c) => {
    const user = c.get("user");
    const body = z.object({ current: z.string().min(1), next: passwordSchema }).parse(await c.req.json());
    if (!(await verifyPassword(body.current, user.password_hash))) {
      throw new HTTPException(400, { message: "wrong_password" });
    }
    db.prepare("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?").run(
      await hashPassword(body.next),
      now(),
      user.id,
    );
    // Sign out every other device.
    db.prepare("DELETE FROM sessions WHERE user_id = ? AND id_hash != ?").run(user.id, c.get("sessionHash"));
    return c.json({ ok: true });
  })

  .get("/sessions", (c) => {
    const user = c.get("user");
    const rows = db
      .prepare("SELECT id_hash, user_agent, created_at, last_seen_at FROM sessions WHERE user_id = ? ORDER BY last_seen_at DESC")
      .all(user.id) as { id_hash: string; user_agent: string | null; created_at: number; last_seen_at: number }[];
    return c.json(
      rows.map((r) => ({
        id: r.id_hash.slice(0, 16),
        userAgent: r.user_agent,
        createdAt: r.created_at,
        lastSeenAt: r.last_seen_at,
        current: r.id_hash === c.get("sessionHash"),
      })),
    );
  })

  .delete("/sessions/others", (c) => {
    const user = c.get("user");
    db.prepare("DELETE FROM sessions WHERE user_id = ? AND id_hash != ?").run(user.id, c.get("sessionHash"));
    return c.json({ ok: true });
  });
