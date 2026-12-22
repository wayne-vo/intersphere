import { Readable } from "node:stream";
import { XMLParser } from "fast-xml-parser";
import { call, ServiceError, type Target } from "../http.js";
import type { DriveConfig, Driver, RawEntry } from "./types.js";

const S = "drive";

const parser = new XMLParser({
  removeNSPrefix: true,
  ignoreAttributes: true,
  parseTagValue: false,
  isArray: (name) => name === "response" || name === "propstat",
});

type Props = Record<string, unknown>;
type DavResponse = { href: string; propstat?: { status?: string; prop?: Props }[] };

const str = (v: unknown) => (v === undefined || v === null || typeof v === "object" ? "" : String(v));
const encodePath = (p: string) => p.split("/").map(encodeURIComponent).join("/");

function check(status: number) {
  if (status === 401) throw new ServiceError("unauthorized", S, "auth_failed", 401);
  if (status === 403) throw new ServiceError("forbidden", S, undefined, 403);
  if (status === 404 || status === 409) throw new ServiceError("not_found", S, undefined, status);
  if (status === 412 || status === 405) throw new ServiceError("conflict", S, "exists", 412);
  if (status === 507) throw new ServiceError("bad_response", S, "quota_exceeded", 507);
  if (status >= 300) throw new ServiceError("bad_response", S, `HTTP ${status}`, status);
}

export async function connectWebdav(cfg: DriveConfig): Promise<Driver> {
  if (!cfg.url || !/^https?:\/\//i.test(cfg.url)) throw new ServiceError("invalid", S, "invalid_url");
  const base = new URL(cfg.url.replace(/\/+$/, ""));
  const target: Target = { url: base.origin, internalUrl: "", insecureTls: !!cfg.insecureTls };
  const basePath = base.pathname.replace(/\/+$/, "");
  const auth: Record<string, string> = cfg.username
    ? { authorization: "Basic " + Buffer.from(`${cfg.username}:${cfg.password ?? ""}`).toString("base64") }
    : {};
  const urlPath = (p: string) => basePath + encodePath(p);

  const req = async (method: string, p: string, headers: Record<string, string> = {}, body?: unknown, timeoutMs = 30000) => {
    const res = await call(S, target, urlPath(p), { method, headers: { ...auth, ...headers }, body: body as never, raw: true, stream: method === "GET", timeoutMs, ...(body instanceof Readable ? { duplex: "half" } : {}) } as never);
    return res;
  };

  const propfind = async (p: string, depth: "0" | "1") => {
    const res = await req(
      "PROPFIND",
      p,
      { depth, "content-type": "application/xml; charset=utf-8" },
      `<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getcontentlength/><d:getlastmodified/><d:getcontenttype/></d:prop></d:propfind>`,
    );
    if (res.status !== 207) {
      await res.body?.cancel();
      check(res.status === 200 ? 500 : res.status);
    }
    const doc = parser.parse(await res.text()) as { multistatus?: { response?: DavResponse[] } };
    return (doc.multistatus?.response ?? []).map((r) => {
      const ok = r.propstat?.find((x) => String(x.status ?? "").includes(" 200 "))?.prop ?? {};
      const isDir = typeof ok.resourcetype === "object" && ok.resourcetype !== null && "collection" in (ok.resourcetype as object);
      let hrefPath: string;
      try {
        hrefPath = decodeURIComponent(new URL(r.href, base).pathname).replace(/\/+$/, "");
      } catch {
        hrefPath = r.href;
      }
      const entry: RawEntry = {
        name: hrefPath.split("/").pop() || "",
        type: isDir ? "dir" : "file",
        size: isDir ? 0 : Number(str(ok.getcontentlength) || 0),
        mtime: Date.parse(str(ok.getlastmodified)) || 0,
        mime: isDir ? undefined : str(ok.getcontenttype) || undefined,
      };
      return { hrefPath, entry };
    });
  };

  const selfPath = (p: string) => decodeURIComponent(urlPath(p)).replace(/\/+$/, "");

  return {
    list: async (dir) => {
      const rows = await propfind(dir, "1");
      const self = selfPath(dir);
      const selfIdx = rows.findIndex((r) => r.hrefPath === self);
      return rows.filter((_, i) => i !== (selfIdx >= 0 ? selfIdx : 0)).map((r) => r.entry);
    },
    stat: async (p) => {
      const rows = await propfind(p, "0");
      if (!rows.length) throw new ServiceError("not_found", S);
      return { ...rows[0].entry, name: p.split("/").pop() || "" };
    },
    read: async (p, range) => {
      const headers: Record<string, string> = range ? { range: `bytes=${range.start}-${range.end ?? ""}` } : {};
      const res = await req("GET", p, headers, undefined, 120000);
      if (!res.ok) {
        await res.body?.cancel();
        check(res.status);
      }
      const len = Number(res.headers.get("content-length") ?? NaN);
      const cr = /bytes (\d+)-(\d+)\/(\d+)/.exec(res.headers.get("content-range") ?? "");
      return {
        stream: Readable.fromWeb(res.body as never),
        size: Number.isFinite(len) ? len : null,
        range: res.status === 206 && cr ? { start: Number(cr[1]), end: Number(cr[2]), total: Number(cr[3]) } : undefined,
      };
    },
    write: async (p, body) => {
      const res = await req("PUT", p, { "content-type": "application/octet-stream" }, body, 60 * 60 * 1000);
      await res.body?.cancel();
      check(res.status);
    },
    mkdir: async (p) => {
      const res = await req("MKCOL", p);
      await res.body?.cancel();
      check(res.status);
    },
    remove: async (p) => {
      const res = await req("DELETE", p);
      await res.body?.cancel();
      check(res.status);
    },
    rename: async (from, to) => {
      const res = await req("MOVE", from, { destination: base.origin + urlPath(to), overwrite: "F" });
      await res.body?.cancel();
      check(res.status);
    },
    copy: async (from, to) => {
      const res = await req("COPY", from, { destination: base.origin + urlPath(to), overwrite: "F" });
      await res.body?.cancel();
      check(res.status);
    },
    close: async () => undefined,
  };
}
