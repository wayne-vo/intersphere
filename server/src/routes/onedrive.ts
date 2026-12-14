import { createHash, randomBytes } from "node:crypto";
import { Hono, type Context } from "hono";
import { z } from "zod";
import { requireUser, type AppEnv } from "../auth.js";
import { config } from "../config.js";
import { cleanPath } from "../services/files.js";
import { ServiceError } from "../services/http.js";
import { createDrive, getDrive, saveConfig, updateDrive } from "../services/drives/index.js";
import { authority, ONEDRIVE_SCOPES, onedriveApp, tokenRequest } from "../services/drives/onedrive.js";

/**
 * OAuth code flow (with PKCE) for OneDrive drives:
 * /start → Microsoft sign-in → /callback → drive created (or re-connected) → back to the settings.
 */

interface Pending {
  userId: string;
  name: string;
  root: string;
  driveId?: string;
  verifier: string;
  redirectUri: string;
  expires: number;
}

/** Single process, short-lived: memory is enough. */
const pending = new Map<string, Pending>();

function cleanup() {
  const ts = Date.now();
  for (const [k, v] of pending) if (v.expires < ts) pending.delete(k);
}

export function redirectUri(c: Context) {
  const base = config.publicUrl || new URL(c.req.url).origin;
  return `${base}/api/onedrive/callback`;
}

const b64url = (b: Buffer) => b.toString("base64url");

function back(c: Context, status: "ok" | "error", reason?: string) {
  const q = new URLSearchParams({ onedrive: status, ...(reason ? { reason } : {}) });
  return c.redirect(`/settings/drives?${q}`);
}

export const onedriveRoutes = new Hono<AppEnv>()
  .get("/start", requireUser, (c) => {
    const q = z
      .object({ name: z.string().trim().max(80).default(""), root: z.string().trim().max(500).default("/"), driveId: z.string().optional() })
      .parse(c.req.query());
    const app = onedriveApp();
    const user = c.get("user");
    if (q.driveId) getDrive(user.id, q.driveId); // must be one of the user's drives
    cleanup();
    const state = b64url(randomBytes(32));
    const verifier = b64url(randomBytes(48));
    const uri = redirectUri(c);
    pending.set(state, {
      userId: user.id,
      name: q.name,
      root: cleanPath(q.root || "/"),
      driveId: q.driveId,
      verifier,
      redirectUri: uri,
      expires: Date.now() + 10 * 60 * 1000,
    });
    const params = new URLSearchParams({
      client_id: app.clientId,
      response_type: "code",
      redirect_uri: uri,
      response_mode: "query",
      scope: ONEDRIVE_SCOPES,
      state,
      code_challenge: b64url(createHash("sha256").update(verifier).digest()),
      code_challenge_method: "S256",
      prompt: "select_account",
    });
    return c.json({ url: `${authority()}/authorize?${params}` });
  })

  .get("/callback", async (c) => {
    const q = c.req.query();
    const p = q.state ? pending.get(q.state) : undefined;
    if (q.state) pending.delete(q.state);
    if (!p || p.expires < Date.now()) return back(c, "error", "expired");
    // When the browser still has a session, it must be the user who started the sign-in.
    const user = c.get("user");
    if (user && user.id !== p.userId) return back(c, "error", "wrong_user");
    if (q.error || !q.code) return back(c, "error", q.error === "access_denied" ? "denied" : (q.error ?? "no_code"));
    try {
      const tokens = await tokenRequest({ grant_type: "authorization_code", code: q.code, redirect_uri: p.redirectUri, code_verifier: p.verifier });
      const me = (await fetch("https://graph.microsoft.com/v1.0/me?$select=displayName,mail,userPrincipalName", {
        headers: { authorization: `Bearer ${tokens.accessToken}` },
        signal: AbortSignal.timeout(15000),
      })
        .then((r) => r.json())
        .catch(() => ({}))) as { displayName?: string; mail?: string; userPrincipalName?: string };
      const account = me.mail || me.userPrincipalName || me.displayName || "OneDrive";
      if (p.driveId) {
        const prev = getDrive(p.userId, p.driveId);
        saveConfig(p.userId, p.driveId, { ...prev.config, ...tokens, account });
        if (p.name) updateDrive(p.userId, p.driveId, p.name, { ...prev.config, ...tokens, account });
      } else {
        createDrive(p.userId, p.name || "OneDrive", "onedrive", { ...tokens, account, root: p.root });
      }
      return back(c, "ok");
    } catch (err) {
      console.error("[nexdesk] OneDrive sign-in failed:", err instanceof ServiceError ? err.message : err);
      return back(c, "error", err instanceof ServiceError ? err.message : "failed");
    }
  });
