import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, rm, stat as fsStat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { getServices } from "../../settings.js";
import { ServiceError } from "../http.js";
import type { DriveConfig, Driver, RawEntry } from "./types.js";

/**
 * OneDrive (personal and business) through Microsoft Graph.
 * The admin registers an app in Microsoft Entra and enters its client ID + secret;
 * each user connects their own account with the OAuth code flow (routes/onedrive.ts).
 */

const S = "drive";
const GRAPH = "https://graph.microsoft.com/v1.0";
export const ONEDRIVE_SCOPES = "offline_access User.Read Files.ReadWrite.All";
/** Simple upload limit; bigger files go through an upload session. */
const SIMPLE_MAX = 4 * 1024 * 1024;
/** Upload session chunks must be multiples of 320 KiB. */
const CHUNK = 32 * 320 * 1024;

export interface TokenSet {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

export function onedriveApp() {
  const o = getServices().onedrive;
  if (!o.enabled || !o.clientId || !o.clientSecret) throw new ServiceError("not_configured", "onedrive");
  return { clientId: o.clientId, clientSecret: o.clientSecret, tenant: o.tenant || "common" };
}

export function authority() {
  return `https://login.microsoftonline.com/${encodeURIComponent(onedriveApp().tenant)}/oauth2/v2.0`;
}

/** Exchanges an auth code or refresh token for tokens. */
export async function tokenRequest(params: Record<string, string>): Promise<TokenSet> {
  const app = onedriveApp();
  let res: Response;
  try {
    res = await fetch(`${authority()}/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: app.clientId, client_secret: app.clientSecret, scope: ONEDRIVE_SCOPES, ...params }),
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw new ServiceError("unreachable", "onedrive");
  }
  const data = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; error?: string; error_description?: string };
  if (!res.ok || !data.access_token) {
    // invalid_grant = refresh token revoked/expired: the user has to sign in again.
    throw new ServiceError("unauthorized", S, data.error === "invalid_grant" ? "auth_failed" : (data.error ?? `HTTP ${res.status}`), 401);
  }
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? params.refresh_token ?? "",
    expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
  };
}

/** Graph path of an item: "/me/drive/root" or "/me/drive/root:/a/b:". */
function item(p: string) {
  const clean = posix.normalize("/" + p).replace(/\/+$/, "");
  if (!clean || clean === "/") return "/me/drive/root";
  return `/me/drive/root:${clean.split("/").map(encodeURIComponent).join("/")}:`;
}

interface GraphItem {
  id: string;
  name: string;
  size?: number;
  lastModifiedDateTime?: string;
  folder?: { childCount: number };
  file?: { mimeType?: string };
  parentReference?: { driveId?: string; id?: string; path?: string };
}

const toRaw = (i: GraphItem): RawEntry => ({
  name: i.name,
  type: i.folder ? "dir" : "file",
  size: i.size ?? 0,
  mtime: Date.parse(i.lastModifiedDateTime ?? "") || 0,
  mime: i.file?.mimeType,
});

async function fail(res: Response): Promise<never> {
  const body = (await res.json().catch(() => ({}))) as { error?: { code?: string; message?: string } };
  const code = body.error?.code ?? "";
  if (res.status === 401) throw new ServiceError("unauthorized", S, "auth_failed", 401);
  if (res.status === 403) throw new ServiceError("forbidden", S, code || undefined, 403);
  if (res.status === 404) throw new ServiceError("not_found", S, undefined, 404);
  if (res.status === 409 || code === "nameAlreadyExists") throw new ServiceError("conflict", S, "exists", 412);
  if (res.status === 507 || code === "quotaLimitReached") throw new ServiceError("bad_response", S, "quota_exceeded", 507);
  if (res.status === 429 || res.status === 503) throw new ServiceError("bad_response", S, "throttled", res.status);
  throw new ServiceError("bad_response", S, code || `HTTP ${res.status}`, res.status);
}

/** Reads a stream in fixed-size buffers (the last one may be shorter). */
async function* chunks(stream: Readable, size: number) {
  let parts: Buffer[] = [];
  let len = 0;
  for await (const c of stream) {
    let buf = Buffer.isBuffer(c) ? c : Buffer.from(c as Uint8Array);
    while (buf.length) {
      const take = Math.min(size - len, buf.length);
      parts.push(buf.subarray(0, take));
      len += take;
      buf = buf.subarray(take);
      if (len === size) {
        yield Buffer.concat(parts, len);
        parts = [];
        len = 0;
      }
    }
  }
  if (len) yield Buffer.concat(parts, len);
}

export async function connectOnedrive(cfg: DriveConfig, onUpdate?: (cfg: DriveConfig) => void): Promise<Driver> {
  if (!cfg.refreshToken) throw new ServiceError("unauthorized", S, "auth_failed", 401);
  let tokens: TokenSet = { accessToken: cfg.accessToken ?? "", refreshToken: cfg.refreshToken, expiresAt: cfg.expiresAt ?? 0 };

  const refresh = async () => {
    tokens = await tokenRequest({ grant_type: "refresh_token", refresh_token: tokens.refreshToken });
    onUpdate?.({ ...cfg, ...tokens });
  };
  if (!tokens.accessToken || tokens.expiresAt < Date.now() + 120_000) await refresh();

  const graph = async (path: string, init: RequestInit & { timeoutMs?: number } = {}, retried = false): Promise<Response> => {
    let res: Response;
    try {
      res = await fetch(path.startsWith("https://") ? path : GRAPH + path, {
        ...init,
        headers: { authorization: `Bearer ${tokens.accessToken}`, ...(init.headers as Record<string, string> | undefined) },
        signal: AbortSignal.timeout(init.timeoutMs ?? 30000),
      });
    } catch (err) {
      throw new ServiceError((err as Error).name === "TimeoutError" ? "timeout" : "unreachable", S);
    }
    if (res.status === 401 && !retried) {
      await res.body?.cancel();
      await refresh();
      return graph(path, init, true);
    }
    return res;
  };
  const json = async <T>(path: string, init: RequestInit & { timeoutMs?: number } = {}) => {
    const res = await graph(path, init);
    if (!res.ok) await fail(res);
    return (await res.json()) as T;
  };
  const send = (method: string, body: unknown) => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const select = "$select=id,name,size,lastModifiedDateTime,folder,file,parentReference";

  const uploadSession = async (p: string, source: Readable, total: number) => {
    const { uploadUrl } = await json<{ uploadUrl: string }>(`${item(p)}/createUploadSession`, send("POST", { item: { "@microsoft.graph.conflictBehavior": "replace" } }));
    let offset = 0;
    for await (const buf of chunks(source, CHUNK)) {
      const end = offset + buf.length - 1;
      // The upload URL is pre-authorised: no bearer token here.
      let res: Response;
      try {
        res = await fetch(uploadUrl, {
          method: "PUT",
          headers: { "content-length": String(buf.length), "content-range": `bytes ${offset}-${end}/${total}` },
          body: buf,
          signal: AbortSignal.timeout(10 * 60 * 1000),
        });
      } catch {
        await fetch(uploadUrl, { method: "DELETE" }).catch(() => undefined);
        throw new ServiceError("unreachable", S);
      }
      if (!res.ok) {
        await fetch(uploadUrl, { method: "DELETE" }).catch(() => undefined);
        await fail(res);
      }
      await res.body?.cancel();
      offset = end + 1;
    }
    if (offset !== total) throw new ServiceError("bad_response", S, "size_mismatch");
  };

  return {
    async list(dir) {
      const out: RawEntry[] = [];
      let next: string | undefined = `${item(dir)}/children?$top=999&${select}`;
      while (next) {
        const page: { value: GraphItem[]; "@odata.nextLink"?: string } = await json(next);
        out.push(...page.value.map(toRaw));
        next = page["@odata.nextLink"];
      }
      return out;
    },
    async stat(p) {
      return toRaw(await json<GraphItem>(`${item(p)}?${select}`));
    },
    async read(p, range) {
      // /content answers with a redirect to a pre-authorised download URL.
      const res = await graph(`${item(p)}/content`, { redirect: "manual" });
      let dl = res;
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        await res.body?.cancel();
        if (!loc) throw new ServiceError("bad_response", S, "no_location");
        try {
          dl = await fetch(loc, {
            headers: range ? { range: `bytes=${range.start}-${range.end ?? ""}` } : {},
            signal: AbortSignal.timeout(60 * 60 * 1000),
          });
        } catch {
          throw new ServiceError("unreachable", S);
        }
      }
      if (!dl.ok) await fail(dl);
      const len = Number(dl.headers.get("content-length") ?? NaN);
      const cr = /bytes (\d+)-(\d+)\/(\d+)/.exec(dl.headers.get("content-range") ?? "");
      return {
        stream: Readable.fromWeb(dl.body as never),
        size: Number.isFinite(len) ? len : null,
        range: dl.status === 206 && cr ? { start: Number(cr[1]), end: Number(cr[2]), total: Number(cr[3]) } : undefined,
      };
    },
    write: async function write(p: string, body: Readable, size?: number): Promise<void> {
      if (size !== undefined && size <= SIMPLE_MAX) {
        const parts: Buffer[] = [];
        for await (const c of body) parts.push(Buffer.isBuffer(c) ? c : Buffer.from(c as Uint8Array));
        const res = await graph(`${item(p)}/content?@microsoft.graph.conflictBehavior=replace`, {
          method: "PUT",
          headers: { "content-type": "application/octet-stream" },
          body: Buffer.concat(parts),
          timeoutMs: 10 * 60 * 1000,
        });
        if (!res.ok) await fail(res);
        await res.body?.cancel();
        return;
      }
      if (size !== undefined) return uploadSession(p, body, size);
      // Unknown length (streamed from another drive): spool to disk first, the session needs the total.
      const dir = await mkdtemp(join(tmpdir(), "nexdesk-od-"));
      const file = join(dir, "upload");
      try {
        await pipeline(body, createWriteStream(file));
        const total = (await fsStat(file)).size;
        await write(p, createReadStream(file), total);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
    async mkdir(p) {
      const parent = posix.dirname(p);
      await json(`${item(parent)}/children`, send("POST", { name: posix.basename(p), folder: {}, "@microsoft.graph.conflictBehavior": "fail" }));
    },
    async remove(p) {
      const res = await graph(item(p), { method: "DELETE" });
      if (!res.ok && res.status !== 404) await fail(res);
      await res.body?.cancel();
    },
    async rename(from, to) {
      const parent = posix.dirname(to);
      await json(
        item(from),
        send("PATCH", {
          name: posix.basename(to),
          parentReference: { path: parent === "/" ? "/drive/root:" : `/drive/root:${parent}` },
          "@microsoft.graph.conflictBehavior": "fail",
        }),
      );
    },
    async copy(from, to) {
      const parent = await json<GraphItem>(`${item(posix.dirname(to))}?$select=id,parentReference`);
      const res = await graph(`${item(from)}/copy`, send("POST", { parentReference: { driveId: parent.parentReference?.driveId, id: parent.id }, name: posix.basename(to) }));
      if (res.status !== 202) await fail(res);
      const monitor = res.headers.get("location");
      await res.body?.cancel();
      if (!monitor) return;
      // Copies run in the background at Microsoft; wait a while so the new item shows up in the list.
      const until = Date.now() + 90_000;
      while (Date.now() < until) {
        await new Promise((r) => setTimeout(r, 1500));
        const st = (await fetch(monitor).then((r) => r.json()).catch(() => ({}))) as { status?: string; resourceId?: string };
        if (st.status === "completed" || st.resourceId) return;
        if (st.status === "failed") throw new ServiceError("bad_response", S, "copy_failed");
      }
    },
    async thumbnail(p, size) {
      // Graph answers with a redirect to the image (or the image itself).
      const res = await graph(`${item(p)}/thumbnails/0/${size === "large" ? "large" : "medium"}/content`, { redirect: "manual" });
      let img = res;
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        await res.body?.cancel();
        if (!loc) throw new ServiceError("not_found", S);
        img = await fetch(loc, { signal: AbortSignal.timeout(30000) }).catch(() => {
          throw new ServiceError("unreachable", S);
        });
      }
      if (!img.ok) await fail(img);
      const len = Number(img.headers.get("content-length") ?? NaN);
      return {
        stream: Readable.fromWeb(img.body as never),
        size: Number.isFinite(len) ? len : null,
        type: img.headers.get("content-type") ?? "image/jpeg",
      };
    },
    close: async () => undefined,
  };
}
