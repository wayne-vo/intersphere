import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import {
  checkRateLimit,
  clearFailures,
  clientIp,
  createSession,
  destroySession,
  recordFailure,
  toPublicUser,
  type AppEnv,
  type UserRow,
} from "../auth.js";
import { burnPasswordCheck, hashPassword, randomId, verifyPassword } from "../crypto.js";
import { db, now } from "../db.js";
import { getServices, publicServices } from "../settings.js";
import { config } from "../config.js";

export const usernameSchema = z
  .string()
  .trim()
  .min(2)
  .max(40)
  .regex(/^[a-zA-Z0-9._-]+$/, "invalid_username");
export const passwordSchema = z.string().min(10).max(200);
export const displayNameSchema = z.string().trim().min(1).max(60);

function userCount() {
  return (db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n;
}

export const authRoutes = new Hono<AppEnv>()
  .get("/status", (c) => {
    const user = c.get("user");
    return c.json({
      needsSetup: userCount() === 0,
      version: config.version,
      user: user ? toPublicUser(user) : null,
      services: user ? publicServices(getServices(), user.role === "admin") : null,
    });
  })

  .post("/setup", async (c) => {
    const body = z
      .object({ username: usernameSchema, displayName: displayNameSchema, password: passwordSchema })
      .parse(await c.req.json());
    const hash = await hashPassword(body.password);
    const id = randomId();
    const ts = now();
    // The count check and the insert run in one transaction so two parallel setups cannot both win.
    db.exec("BEGIN IMMEDIATE");
    try {
      if (userCount() > 0) throw new HTTPException(409, { message: "already_set_up" });
      db.prepare(
        "INSERT INTO users (id, username, display_name, password_hash, role, created_at, updated_at) VALUES (?, ?, ?, ?, 'admin', ?, ?)",
      ).run(id, body.username, body.displayName, hash, ts, ts);
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
    createSession(c, id);
    return c.json({ ok: true });
  })

  .post("/login", async (c) => {
    const body = z.object({ username: z.string().trim().min(1).max(100), password: z.string().min(1).max(200) }).parse(
      await c.req.json(),
    );
    const key = `${clientIp(c)}:${body.username.toLowerCase()}`;
    checkRateLimit(key);
    const user = db.prepare("SELECT * FROM users WHERE username = ?").get(body.username) as UserRow | undefined;
    if (!user) {
      await burnPasswordCheck(body.password);
      recordFailure(key);
      throw new HTTPException(401, { message: "invalid_credentials" });
    }
    const ok = await verifyPassword(body.password, user.password_hash);
    if (!ok || user.disabled) {
      recordFailure(key);
      throw new HTTPException(401, { message: ok ? "account_disabled" : "invalid_credentials" });
    }
    clearFailures(key);
    createSession(c, user.id);
    return c.json({ ok: true });
  })

  .post("/logout", (c) => {
    destroySession(c);
    return c.json({ ok: true });
  });
