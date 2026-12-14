import { spawn } from "node:child_process";
import { PassThrough, type Readable } from "node:stream";
import { ServiceError } from "../http.js";
import type { DriveConfig, Driver, RawEntry } from "./types.js";

const S = "drive";

/**
 * SMB through the smbclient command line tool (samba-client): it speaks SMB2/3 with
 * signing and encryption, which no maintained pure-JS library does.
 */

function mapStatus(text: string): ServiceError | null {
  const m = /NT_STATUS_[A-Z_]+/.exec(text);
  if (!m) return null;
  const s = m[0];
  if (/LOGON_FAILURE|WRONG_PASSWORD|ACCOUNT_|NO_SUCH_USER/.test(s)) return new ServiceError("unauthorized", S, "auth_failed");
  if (/ACCESS_DENIED|SHARING_VIOLATION/.test(s)) return new ServiceError("forbidden", S, s);
  if (/OBJECT_NAME_COLLISION/.test(s)) return new ServiceError("conflict", S, "exists", 412);
  if (/NOT_FOUND|NO_SUCH_FILE|BAD_NETWORK_NAME|OBJECT_PATH_INVALID/.test(s)) return new ServiceError("not_found", S, s);
  if (/DIRECTORY_NOT_EMPTY/.test(s)) return new ServiceError("conflict", S, s);
  if (/TIMEOUT|UNREACHABLE|CONNECTION_REFUSED|CONNECTION_RESET|NETWORK_UNREACHABLE|HOST_UNREACHABLE|INVALID_NETWORK_RESPONSE/.test(s)) return new ServiceError("unreachable", S, s);
  return new ServiceError("bad_response", S, s);
}

/** smbclient splits -c on ";" and uses double quotes for names – neither can be escaped. */
function q(path: string) {
  if (/["";\r\n]/.test(path)) throw new ServiceError("invalid", S, "invalid_name");
  return `"${path.replace(/\//g, "\\")}"`;
}

// "  name with spaces     D        0  Mon Dec 14 10:00:00 2026"
const LINE = /^ {2}(.+?)\s+([A-Za-z]*)\s+(\d+)\s+(\w{3} \w{3} [ \d]\d \d{2}:\d{2}:\d{2} \d{4})$/;

function parseLs(out: string): RawEntry[] {
  const entries: RawEntry[] = [];
  for (const line of out.split("\n")) {
    const m = LINE.exec(line.replace(/\r$/, ""));
    if (!m || m[1] === "." || m[1] === "..") continue;
    const isDir = m[2].includes("D");
    entries.push({ name: m[1], type: isDir ? "dir" : "file", size: isDir ? 0 : Number(m[3]), mtime: Date.parse(m[4].replace(/^\w{3} /, "")) || 0 });
  }
  return entries;
}

export async function connectSmb(cfg: DriveConfig): Promise<Driver> {
  if (!cfg.host || !cfg.share) throw new ServiceError("invalid", S, "missing_share");
  if (!/^[\w.\-:[\]]+$/.test(cfg.host) || !/^[^\\/"';\r\n]+$/.test(cfg.share)) throw new ServiceError("invalid", S, "invalid_host");

  // "-s /dev/null": no smb.conf needed in the container.
  const args = [`//${cfg.host}/${cfg.share}`, "-s", "/dev/null", "-m", "SMB3", "--option=client min protocol=SMB2"];
  if (cfg.port) args.push("-p", String(cfg.port));
  if (cfg.username) {
    args.push("-U", cfg.username);
    if (cfg.domain) args.push("-W", cfg.domain);
  } else args.push("-N");
  // The password travels in the environment, never on the command line.
  const env = { ...process.env, PASSWD: cfg.password ?? "", LANG: "C", LC_ALL: "C" };

  const spawnSmb = (command: string) => spawn("smbclient", [...args, "-c", command], { env, stdio: ["pipe", "pipe", "pipe"] });

  const run = (command: string, timeoutMs = 60000) =>
    new Promise<string>((resolve, reject) => {
      let child;
      try {
        child = spawnSmb(command);
      } catch (err) {
        return reject(new ServiceError("not_configured", S, (err as Error).message));
      }
      let out = "";
      child.stdout.on("data", (d: Buffer) => (out += d.toString("utf8")));
      child.stderr.on("data", (d: Buffer) => (out += d.toString("utf8")));
      child.stdin.end();
      const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
      child.on("error", (err: NodeJS.ErrnoException) =>
        reject(err.code === "ENOENT" ? new ServiceError("not_configured", S, "smbclient_missing") : new ServiceError("unreachable", S, err.message)),
      );
      child.on("close", (code) => {
        clearTimeout(timer);
        const err = mapStatus(out);
        if (err) return reject(err);
        if (code !== 0) return reject(new ServiceError("bad_response", S, out.trim().split("\n").pop() || `exit ${code}`));
        resolve(out);
      });
    });

  const stat = async (path: string): Promise<RawEntry> => {
    if (path === "/") return { name: "", type: "dir", size: 0, mtime: 0 };
    const name = path.split("/").pop()!;
    const hit = parseLs(await run(`ls ${q(path)}`)).find((e) => e.name === name);
    if (!hit) throw new ServiceError("not_found", S);
    return hit;
  };

  // Fail early on wrong credentials or share names.
  await run("ls", 20000);

  return {
    list: async (dir) => parseLs(await run(`ls ${q((dir === "/" ? "" : dir) + "/*")}`)),
    stat,
    read: async (path) => {
      const s = await stat(path);
      if (s.type === "dir") throw new ServiceError("invalid", S, "is_directory");
      const child = spawnSmb(`get ${q(path)} -`);
      child.stdin.end();
      const out = new PassThrough();
      let err = "";
      child.stderr.on("data", (d: Buffer) => (err += d.toString("utf8")));
      child.stdout.pipe(out, { end: false });
      child.on("close", (code) => {
        const e = mapStatus(err);
        if (e || code !== 0) out.destroy(e ?? new Error(err.trim() || `exit ${code}`));
        else out.end();
      });
      out.on("close", () => child.kill());
      return { stream: out, size: s.size };
    },
    write: (path, body: Readable) =>
      new Promise<void>((resolve, reject) => {
        const child = spawnSmb(`put - ${q(path)}`);
        let log = "";
        child.stdout.on("data", (d: Buffer) => (log += d.toString("utf8")));
        child.stderr.on("data", (d: Buffer) => (log += d.toString("utf8")));
        body.on("error", (e) => {
          child.kill();
          reject(e);
        });
        child.stdin.on("error", () => undefined);
        body.pipe(child.stdin);
        child.on("error", (e) => reject(new ServiceError("unreachable", S, e.message)));
        child.on("close", (code) => {
          const e = mapStatus(log);
          if (e) return reject(e);
          if (code !== 0) return reject(new ServiceError("bad_response", S, log.trim() || `exit ${code}`));
          resolve();
        });
      }),
    mkdir: async (path) => {
      await run(`mkdir ${q(path)}`);
    },
    remove: async (path, isDir) => {
      await run(isDir ? `deltree ${q(path)}` : `del ${q(path)}`);
    },
    rename: async (from, to) => {
      await run(`rename ${q(from)} ${q(to)}`);
    },
    close: async () => undefined,
  };
}
