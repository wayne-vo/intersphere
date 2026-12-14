import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { requireAdmin, toPublicUser, type AppEnv, type UserRow } from "../auth.js";
import { hashPassword, randomId } from "../crypto.js";
import { db, now } from "../db.js";
import { call, ServiceError, type Target } from "../services/http.js";
import { getServices, publicServices, saveServices, servicesSchema } from "../settings.js";
import { displayNameSchema, passwordSchema, usernameSchema } from "./auth.js";
import { disableTwoFactor } from "../twofactor.js";

function adminCount() {
  return (db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND disabled = 0").get() as { n: number }).n;
}

function getUserOr404(id: string) {
  const row = db.prepare("SELECT * FROM users WHERE id = ?").get(id) as UserRow | undefined;
  if (!row) throw new HTTPException(404, { message: "not_found" });
  return row;
}

/** Paths that answer without credentials, used to test whether an address is reachable. */
const probes: Record<string, string> = {
  nextcloud: "/status.php",
  // /api/ redirects to the schema viewer on newer versions; this endpoint answers 401 without a token.
  paperless: "/api/ui_settings/",
  immich: "/api/server/ping",
  office: "/healthcheck",
};

export const adminRoutes = new Hono<AppEnv>()
  .use(requireAdmin)

  // ---- Users -------------------------------------------------------------
  .get("/users", (c) => {
    const rows = db.prepare("SELECT * FROM users ORDER BY created_at").all() as unknown as UserRow[];
    return c.json(rows.map(toPublicUser));
  })

  .post("/users", async (c) => {
    const body = z
      .object({
        username: usernameSchema,
        displayName: displayNameSchema,
        password: passwordSchema,
        role: z.enum(["admin", "user"]).default("user"),
      })
      .parse(await c.req.json());
    const exists = db.prepare("SELECT 1 FROM users WHERE username = ?").get(body.username);
    if (exists) throw new HTTPException(409, { message: "username_taken" });
    const ts = now();
    const id = randomId();
    db.prepare(
      "INSERT INTO users (id, username, display_name, password_hash, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run(id, body.username, body.displayName, await hashPassword(body.password), body.role, ts, ts);
    return c.json(toPublicUser(getUserOr404(id)), 201);
  })

  .patch("/users/:id", async (c) => {
    const target = getUserOr404(c.req.param("id"));
    const body = z
      .object({
        displayName: displayNameSchema.optional(),
        role: z.enum(["admin", "user"]).optional(),
        disabled: z.boolean().optional(),
        password: passwordSchema.optional(),
      })
      .parse(await c.req.json());
    const losesAdmin =
      target.role === "admin" && !target.disabled && (body.role === "user" || body.disabled === true);
    if (losesAdmin && adminCount() <= 1) throw new HTTPException(400, { message: "last_admin" });
    db.prepare(
      `UPDATE users SET display_name = COALESCE(?, display_name), role = COALESCE(?, role),
       disabled = COALESCE(?, disabled), password_hash = COALESCE(?, password_hash), updated_at = ? WHERE id = ?`,
    ).run(
      body.displayName ?? null,
      body.role ?? null,
      body.disabled === undefined ? null : body.disabled ? 1 : 0,
      body.password ? await hashPassword(body.password) : null,
      now(),
      target.id,
    );
    if (body.disabled || body.password) {
      db.prepare("DELETE FROM sessions WHERE user_id = ?").run(target.id);
    }
    return c.json(toPublicUser(getUserOr404(target.id)));
  })

  /** For a user who lost their phone and recovery codes. They sign in with the password alone afterwards. */
  .post("/users/:id/reset-2fa", (c) => {
    const target = getUserOr404(c.req.param("id"));
    disableTwoFactor(target.id);
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(target.id);
    return c.json(toPublicUser(getUserOr404(target.id)));
  })

  .delete("/users/:id", (c) => {
    const target = getUserOr404(c.req.param("id"));
    if (target.id === c.get("user").id) throw new HTTPException(400, { message: "cannot_delete_self" });
    if (target.role === "admin" && !target.disabled && adminCount() <= 1) {
      throw new HTTPException(400, { message: "last_admin" });
    }
    db.prepare("DELETE FROM users WHERE id = ?").run(target.id);
    return c.json({ ok: true });
  })

  // ---- Services ----------------------------------------------------------
  .get("/services", (c) => c.json(publicServices(getServices(), true)))

  .put("/services", async (c) => {
    const current = getServices();
    const incoming = (await c.req.json()) as Record<string, unknown> & {
      office?: Record<string, unknown> & { jwtSecret?: string };
    };
    // An empty/missing secret keeps the stored one; send `null` to clear it.
    const secret = incoming.office?.jwtSecret;
    const office = {
      ...(incoming.office ?? {}),
      jwtSecret: secret === null ? "" : secret ? String(secret) : current.office.jwtSecret,
    };
    const incomingOd = (incoming.onedrive ?? {}) as Record<string, unknown> & { clientSecret?: string | null };
    const odSecret = incomingOd.clientSecret;
    const onedrive = {
      ...incomingOd,
      clientSecret: odSecret === null ? "" : odSecret ? String(odSecret) : current.onedrive.clientSecret,
    };
    const next = servicesSchema.parse({ ...incoming, office, onedrive });
    saveServices(next);
    return c.json(publicServices(next, true));
  })

  .post("/services/test", async (c) => {
    const body = z
      .object({
        service: z.enum(["nextcloud", "paperless", "immich", "office"]),
        url: z.string().trim(),
        internalUrl: z.string().trim().default(""),
        insecureTls: z.boolean().default(false),
      })
      .parse(await c.req.json());
    const target: Target = {
      url: body.url.replace(/\/+$/, ""),
      internalUrl: body.internalUrl.replace(/\/+$/, ""),
      insecureTls: body.insecureTls,
    };
    const started = Date.now();
    try {
      const res = await call(body.service, target, probes[body.service], { raw: true, timeoutMs: 8000 });
      const text = await res.text();
      let detail: string | undefined;
      if (body.service === "nextcloud") {
        try {
          const s = JSON.parse(text) as { versionstring?: string; productname?: string };
          detail = [s.productname, s.versionstring].filter(Boolean).join(" ");
        } catch {
          /* ignore */
        }
      }
      // Paperless answers with 401 when unauthenticated – that still proves it is there.
      const ok = res.ok || (body.service === "paperless" && res.status === 401);
      return c.json({
        ok,
        status: res.status,
        ms: Date.now() - started,
        detail: ok ? detail : `HTTP ${res.status}`,
      });
    } catch (err) {
      const e = err as ServiceError;
      return c.json({ ok: false, status: 0, ms: Date.now() - started, detail: `${e.code}: ${e.message}` });
    }
  });
