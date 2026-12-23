import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import zlib from "node:zlib";
import { config } from "../config.js";

/**
 * AI models. Pictures never leave the device or this server: the models are downloaded once from where they are
 * published, on first use, checked against their SHA-256 and kept in `/data/models`. Browsers get them only from here.
 *
 * To add one: a line in MODELS with an address pinned to a fixed version, and a licence that allows any use
 * (MIT, Apache-2.0, BSD, MPL-2.0 – no "non-commercial", no (A)GPL).
 */
export interface ModelFile {
  url: string;
  /** Of the stored (unpacked) file. */
  sha256: string;
  /** Size of the stored file, for the progress. */
  bytes: number;
  license: string;
  /** Published gzipped: unpacked while downloading. */
  gzip?: boolean;
}

export const MODELS: Record<string, ModelFile> = {
  // Subject cut-out (IS-Net, general use, half precision). Input 1024 × 1024.
  "isnet-general": {
    url: "https://huggingface.co/imgly/isnet-general-onnx/resolve/440dea96dd4a3b06bbbf5abec3e26569dd7ec49f/onnx/model_fp16.onnx",
    sha256: "2eb4b5dda7ec41c617e59706e5aafa1f978c9a5f983d2518d9f0ae4d6eb04f20",
    bytes: 88152708,
    license: "MIT",
  },
};

const dir = path.join(config.dataDir, "models");
/** The checksum is part of the file name: a new version of a model replaces the old file. */
const fileOf = (name: string, m: ModelFile) => path.join(dir, `${name}-${m.sha256.slice(0, 12)}`);

const running = new Map<string, { done: number; bytes: number; promise: Promise<string> }>();

async function fetchModel(name: string, m: ModelFile, onBytes: (n: number) => void) {
  const file = fileOf(name, m);
  fs.mkdirSync(dir, { recursive: true });
  const part = `${file}.${crypto.randomBytes(4).toString("hex")}.part`;
  // Given up when nothing arrives for a while; a slow line may take as long as it needs.
  const stop = new AbortController();
  const wait = () => setTimeout(() => stop.abort(new Error("Timeout")), 60_000);
  let timer = wait();
  try {
    const res = await fetch(m.url, { signal: stop.signal, headers: { "user-agent": "Intersphere" } });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    const hash = crypto.createHash("sha256");
    const check = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        clearTimeout(timer);
        timer = wait();
        hash.update(chunk);
        onBytes(chunk.length);
        cb(null, chunk);
      },
    });
    const body = Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]);
    const out = fs.createWriteStream(part);
    if (m.gzip) await pipeline(body, zlib.createGunzip(), check, out);
    else await pipeline(body, check, out);
    if (hash.digest("hex") !== m.sha256) throw new Error("Checksum does not match");
    fs.renameSync(part, file);
    for (const old of fs.readdirSync(dir)) {
      if (old.slice(0, -13) === name && old !== path.basename(file)) fs.rmSync(path.join(dir, old), { force: true });
    }
    return file;
  } finally {
    clearTimeout(timer);
    fs.rmSync(part, { force: true });
  }
}

/** The stored model, or the download that is on its way (started when needed). */
export function getModel(name: string): { file: string } | { progress: number; promise: Promise<string> } | null {
  const m = Object.hasOwn(MODELS, name) ? MODELS[name] : undefined;
  if (!m) return null;
  const file = fileOf(name, m);
  if (fs.existsSync(file)) return { file };
  let job = running.get(name);
  if (!job) {
    const started = { done: 0, bytes: m.bytes, promise: Promise.resolve("") };
    started.promise = fetchModel(name, m, (n) => (started.done += n)).finally(() => running.delete(name));
    // Callers may come and go; a failure nobody waits for must not end the process.
    started.promise.catch((err: Error) => console.error(`[intersphere] Model ${name}: ${err.message}`));
    running.set(name, started);
    job = started;
  }
  return { progress: Math.min(1, job.done / job.bytes), promise: job.promise };
}

export const modelVersion = (name: string) => MODELS[name].sha256.slice(0, 12);
