import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { requireUser, type AppEnv } from "../auth.js";
import { config } from "../config.js";
import { signJwt, verifyJwt } from "../jwt.js";
import { resolve } from "../services/connections.js";
import * as files from "../services/files.js";
import { call, ServiceError } from "../services/http.js";
import { basicAuth } from "../services/nextcloud.js";
import { getServices } from "../settings.js";

/** Key for Intersphere's own short-lived file tokens (independent of the office JWT secret). */
// Salt keeps the former name, so links handed out before the rename stay valid.
// Salt from the former project name – never change (signed Euro-Office links depend on it).
const linkKey = crypto.createHash("sha256").update(`nexdesk:office:${config.secret}`).digest("hex");
const LINK_TTL = 7 * 24 * 3600;

const WORD = ["docx", "doc", "odt", "rtf", "docm", "dotx", "dot", "ott", "txt"];
const CELL = ["xlsx", "xls", "ods", "csv", "xlsm", "xltx", "ots"];
const SLIDE = ["pptx", "ppt", "odp", "ppsx", "potx", "otp"];
const EDITABLE = ["docx", "xlsx", "pptx", "odt", "ods", "odp", "docm", "xlsm", "csv", "txt", "rtf"];

function docType(ext: string) {
  if (WORD.includes(ext)) return "word";
  if (CELL.includes(ext)) return "cell";
  if (SLIDE.includes(ext)) return "slide";
  return null;
}

interface LinkClaims {
  u: string; // Intersphere user id
  p: string; // file path
  exp: number;
}

function officeConfig() {
  const o = getServices().office;
  if (!o.enabled || !o.url || !o.jwtSecret) throw new ServiceError("not_configured", "office");
  return o;
}

/** Address the Document Server uses to reach Intersphere. */
function intersphereBase() {
  const o = getServices().office;
  const base = o.intersphereUrl || config.publicUrl;
  if (!base) throw new HTTPException(400, { message: "public_url_missing" });
  return base;
}

/** Callback URLs point at the public Document Server address; use the internal one if configured. */
function toInternal(url: string) {
  const o = getServices().office;
  if (o.internalUrl && url.startsWith(o.url)) return o.internalUrl + url.slice(o.url.length);
  return url;
}

function docKey(fileId: number | null, etag: string, p: string) {
  return crypto.createHash("sha256").update(`${fileId ?? p}:${etag}`).digest("base64url").slice(0, 32);
}

export const officeRoutes = new Hono<AppEnv>()
  // ---- Called by the Document Server (no session; authenticated by signed tokens) ----
  .get("/file/:token", async (c) => {
    const claims = verifyJwt<LinkClaims>(c.req.param("token"), linkKey);
    if (!claims) throw new HTTPException(403, { message: "invalid_token" });
    const r = resolve(claims.u, "nextcloud");
    const ctx = { target: r.target, creds: r.creds };
    const res = await call("nextcloud", ctx.target, files.davUrl(ctx, claims.p), {
      headers: { authorization: basicAuth(r.creds.loginName, r.creds.appPassword) },
      raw: true,
      stream: true,
      timeoutMs: 60000,
    });
    if (!res.ok) throw new ServiceError(res.status === 404 ? "not_found" : "bad_response", "nextcloud", `HTTP ${res.status}`, res.status);
    return new Response(res.body as unknown as ReadableStream, {
      headers: { "content-type": res.headers.get("content-type") ?? "application/octet-stream", ...(res.headers.get("content-length") ? { "content-length": res.headers.get("content-length")! } : {}) },
    });
  })

  .post("/callback/:token", async (c) => {
    const claims = verifyJwt<LinkClaims>(c.req.param("token"), linkKey);
    if (!claims) return c.json({ error: 1, message: "invalid_token" }, 403);
    const o = officeConfig();
    let body = (await c.req.json()) as { status?: number; url?: string; token?: string; key?: string };

    // The Document Server signs callbacks with the shared secret, either in the body or in a header.
    let verified: Record<string, unknown> | null = null;
    if (body.token) verified = verifyJwt(body.token, o.jwtSecret);
    else {
      const header = c.req.header(o.jwtHeader || "Authorization") ?? c.req.header("authorization");
      const tok = header?.replace(/^Bearer\s+/i, "");
      const p = tok ? verifyJwt<{ payload?: Record<string, unknown> }>(tok, o.jwtSecret) : null;
      verified = p ? (p.payload ?? p) : null;
    }
    if (!verified) return c.json({ error: 1, message: "invalid_signature" }, 403);
    body = verified as typeof body;

    const status = Number(body.status);
    if ((status === 2 || status === 6) && body.url) {
      try {
        const doc = await call("office", o, toInternal(body.url), { raw: true, timeoutMs: 120000 });
        if (!doc.ok) throw new Error(`download HTTP ${doc.status}`);
        const data = Buffer.from(await doc.arrayBuffer());
        const r = resolve(claims.u, "nextcloud");
        const ctx = { target: r.target, creds: r.creds };
        const put = await call("nextcloud", ctx.target, files.davUrl(ctx, claims.p), {
          method: "PUT",
          headers: { authorization: basicAuth(r.creds.loginName, r.creds.appPassword), "content-type": "application/octet-stream" },
          body: data,
          raw: true,
          timeoutMs: 120000,
        });
        await put.body?.cancel();
        if (!put.ok) throw new Error(`upload HTTP ${put.status}`);
      } catch (err) {
        console.error("[office] save failed", claims.p, err);
        return c.json({ error: 1 });
      }
    }
    return c.json({ error: 0 });
  })

  // ---- Called by the Intersphere web app -------------------------------------------------
  .use("/config", requireUser)
  .get("/config", async (c) => {
    const q = z
      .object({ path: z.string(), mobile: z.enum(["0", "1"]).default("0"), dark: z.enum(["0", "1"]).default("0") })
      .parse(c.req.query());
    const user = c.get("user");
    const o = officeConfig();
    const r = resolve(user.id, "nextcloud");
    const ctx = { target: r.target, creds: r.creds };
    const entry = await files.stat(ctx, q.path);
    const ext = entry.name.toLowerCase().split(".").pop() ?? "";
    const documentType = docType(ext);
    if (entry.type !== "file" || !documentType) throw new ServiceError("invalid", "office", "unsupported_type");

    const canEdit = EDITABLE.includes(ext) && (entry.permissions === "" || /[WNV]/.test(entry.permissions));
    const exp = Math.floor(Date.now() / 1000) + LINK_TTL;
    const link = signJwt({ u: user.id, p: entry.path, exp } satisfies LinkClaims, linkKey);
    const base = intersphereBase();

    const editorConfig = {
      document: {
        fileType: ext,
        key: docKey(entry.fileId, entry.etag, entry.path),
        title: entry.name,
        url: `${base}/api/office/file/${link}`,
        permissions: { edit: canEdit, download: true, print: true, comment: canEdit, review: canEdit },
      },
      documentType,
      editorConfig: {
        callbackUrl: `${base}/api/office/callback/${link}`,
        lang: user.locale,
        mode: canEdit ? "edit" : "view",
        user: { id: r.creds.userId, name: user.display_name },
        customization: {
          autosave: true,
          forcesave: true,
          compactHeader: true,
          toolbarNoTabs: q.mobile === "1",
          uiTheme: q.dark === "1" ? "theme-dark" : "theme-light",
          hideRightMenu: q.mobile === "1",
        },
      },
      type: q.mobile === "1" ? "mobile" : "desktop",
    };
    const token = signJwt(editorConfig, o.jwtSecret);
    return c.json({ docServerUrl: o.url, config: { ...editorConfig, token }, entry, canEdit });
  })

  .use("/new", requireUser)
  .post("/new", async (c) => {
    const body = z
      .object({ dir: z.string(), name: z.string().trim().min(1).max(200), type: z.enum(["docx", "xlsx", "pptx"]) })
      .parse(await c.req.json());
    const r = resolve(c.get("user").id, "nextcloud");
    const ctx = { target: r.target, creds: r.creds };
    const template = fs.readFileSync(path.join(config.templatesDir, `new.${body.type}`));
    const baseName = body.name.replace(/\.(docx|xlsx|pptx)$/i, "");
    for (let i = 1; i < 50; i++) {
      const name = `${baseName}${i > 1 ? ` (${i})` : ""}.${body.type}`;
      const target = files.joinPath(files.cleanPath(body.dir), name);
      const res = await call("nextcloud", ctx.target, files.davUrl(ctx, target), {
        method: "PUT",
        headers: {
          authorization: basicAuth(r.creds.loginName, r.creds.appPassword),
          "if-none-match": "*",
          "content-type": "application/octet-stream",
        },
        body: template,
        raw: true,
      });
      await res.body?.cancel();
      if (res.status === 412) continue;
      if (!res.ok) throw new ServiceError("bad_response", "nextcloud", `HTTP ${res.status}`, res.status);
      return c.json(await files.stat(ctx, target));
    }
    throw new ServiceError("conflict", "nextcloud", "exists");
  });
