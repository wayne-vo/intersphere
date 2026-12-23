import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { requireUser, type AppEnv } from "../auth.js";
import { decrypt, encrypt, randomId } from "../crypto.js";
import { db, now } from "../db.js";
import {
  deleteConnection,
  getConnection,
  listConnections,
  resolve,
  saveConnection,
} from "../services/connections.js";
import * as immich from "../services/immich.js";
import { endSession } from "../services/photoLocked.js";
import * as nextcloud from "../services/nextcloud.js";
import * as paperless from "../services/paperless.js";
import { getServices, SERVICE_NAMES, type ServiceName } from "../settings.js";

const FLOW_TTL = 20 * 60 * 1000;

function enabledTarget(service: ServiceName) {
  const cfg = getServices()[service];
  if (!cfg.enabled || !cfg.url) throw new HTTPException(400, { message: "service_not_configured" });
  return cfg;
}

export const connectionRoutes = new Hono<AppEnv>()
  .use(requireUser)

  .get("/", (c) => {
    const user = c.get("user");
    const cfg = getServices();
    const conns = new Map(listConnections(user.id).map((r) => [r.service, r]));
    return c.json(
      SERVICE_NAMES.map((s) => ({
        service: s,
        enabled: cfg[s].enabled && cfg[s].url !== "",
        url: cfg[s].url,
        connected: conns.has(s),
        account: conns.get(s)?.account ?? null,
        connectedAt: conns.get(s)?.created_at ?? null,
      })),
    );
  })

  /** Re-checks a stored connection against the live service. */
  .post("/:service/verify", async (c) => {
    const user = c.get("user");
    const service = z.enum(["nextcloud", "paperless", "immich"]).parse(c.req.param("service"));
    if (service === "nextcloud") {
      const r = resolve(user.id, "nextcloud");
      return c.json({ ok: true, ...(await nextcloud.stats(r.target, r.creds)) });
    }
    if (service === "paperless") {
      const r = resolve(user.id, "paperless");
      return c.json({ ok: true, ...(await paperless.getProfile(r.target, r.creds)) });
    }
    const r = resolve(user.id, "immich");
    return c.json({ ok: true, ...(await immich.getMe(r.target, r.creds)) });
  })

  .delete("/:service", async (c) => {
    const user = c.get("user");
    const service = z.enum(["nextcloud", "paperless", "immich"]).parse(c.req.param("service"));
    if (service === "nextcloud") {
      const conn = getConnection(user.id, "nextcloud");
      if (conn) await nextcloud.revokeAppPassword(getServices().nextcloud, conn.creds);
    }
    if (service === "immich") {
      const session = getConnection(user.id, "immich")?.creds.session;
      if (session) await endSession(user.id, session).catch(() => undefined);
    }
    deleteConnection(user.id, service);
    return c.json({ ok: true });
  })

  // ---- Nextcloud ---------------------------------------------------------
  .post("/nextcloud/flow", async (c) => {
    const user = c.get("user");
    const target = enabledTarget("nextcloud");
    const flow = await nextcloud.startLoginFlow(target);
    const id = randomId();
    db.prepare("DELETE FROM login_flows WHERE user_id = ? OR created_at < ?").run(user.id, now() - FLOW_TTL);
    db.prepare("INSERT INTO login_flows (id, user_id, data_enc, created_at) VALUES (?, ?, ?, ?)").run(
      id,
      user.id,
      encrypt({ pollToken: flow.pollToken, pollEndpoint: flow.pollEndpoint }),
      now(),
    );
    return c.json({ flowId: id, loginUrl: flow.loginUrl });
  })

  .post("/nextcloud/flow/:id/poll", async (c) => {
    const user = c.get("user");
    const row = db
      .prepare("SELECT data_enc, created_at FROM login_flows WHERE id = ? AND user_id = ?")
      .get(c.req.param("id"), user.id) as { data_enc: string; created_at: number } | undefined;
    if (!row || row.created_at < now() - FLOW_TTL) return c.json({ status: "expired" });
    const target = enabledTarget("nextcloud");
    const data = decrypt<{ pollToken: string; pollEndpoint: string }>(row.data_enc);
    const result = await nextcloud.pollLoginFlow(target, data.pollEndpoint, data.pollToken);
    if (!result) return c.json({ status: "pending" });
    const ncUser = await nextcloud.getUser(target, result);
    saveConnection(user.id, "nextcloud", ncUser.displayname || ncUser.id, { ...result, userId: ncUser.id });
    db.prepare("DELETE FROM login_flows WHERE id = ?").run(c.req.param("id"));
    return c.json({ status: "connected", account: ncUser.displayname || ncUser.id });
  })

  .post("/nextcloud/password", async (c) => {
    const user = c.get("user");
    const target = enabledTarget("nextcloud");
    const body = z.object({ loginName: z.string().trim().min(1), password: z.string().min(1) }).parse(await c.req.json());
    // Accept app passwords directly; exchange regular passwords for an app password.
    let appPassword = body.password;
    try {
      appPassword = await nextcloud.exchangeAppPassword(target, body.loginName, body.password);
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code !== "forbidden") throw err; // 403 = it already is an app password
    }
    const ncUser = await nextcloud.getUser(target, { loginName: body.loginName, appPassword });
    saveConnection(user.id, "nextcloud", ncUser.displayname || ncUser.id, {
      loginName: body.loginName,
      appPassword,
      userId: ncUser.id,
    });
    return c.json({ ok: true, account: ncUser.displayname || ncUser.id });
  })

  // ---- Paperless ---------------------------------------------------------
  .post("/paperless", async (c) => {
    const user = c.get("user");
    const target = enabledTarget("paperless");
    const body = z
      .union([
        z.object({ token: z.string().trim().min(10) }),
        z.object({ username: z.string().trim().min(1), password: z.string().min(1) }),
      ])
      .parse(await c.req.json());
    const token = "token" in body ? body.token : await paperless.obtainToken(target, body.username, body.password);
    const profile = await paperless.getProfile(target, { token });
    saveConnection(user.id, "paperless", profile.account, { token });
    return c.json({ ok: true, account: profile.account });
  })

  // ---- Immich ------------------------------------------------------------
  .post("/immich", async (c) => {
    const user = c.get("user");
    const target = enabledTarget("immich");
    const body = z
      .union([
        z.object({ apiKey: z.string().trim().min(10) }),
        z.object({ email: z.string().trim().min(3), password: z.string().min(1) }),
      ])
      .parse(await c.req.json());
    const apiKey = "apiKey" in body ? body.apiKey : await immich.createApiKey(target, body.email, body.password);
    const me = await immich.getMe(target, { apiKey });
    saveConnection(user.id, "immich", me.account, { apiKey });
    return c.json({ ok: true, account: me.account });
  });
