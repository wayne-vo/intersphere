import fs from "node:fs";
import { createRequire } from "node:module";
import { Worker } from "node:worker_threads";
import { ServiceError } from "./http.js";
import { storedModel } from "./models.js";
import { TRANSLATION_MODELS } from "./translationModels.js";

/**
 * Translation on this server with the engine and the models Firefox uses (Bergamot as WebAssembly): no text leaves it.
 * It runs in a thread of its own, so nothing else waits, and ends after a minute without work: only that gives the
 * memory back (up to about 700 MB with two models).
 */

/** What the language detection calls it → our models. Croatian, Bosnian and Serbian share one model. */
const ALIAS: Record<string, string> = { hr: "hbs", sr: "hbs", bs: "hbs", nb: "no", nn: "no" };
export const SOURCES = ["en", ...Object.keys(TRANSLATION_MODELS).filter((k) => k.endsWith("-en")).map((k) => k.slice(0, -3))];
export const TARGETS = ["de", "en"] as const;
export type Target = (typeof TARGETS)[number];

/** In a thread that ends right after: the detection's tables take 150 MB. */
const DETECT = `
const { parentPort, workerData } = require("node:worker_threads");
import(workerData.lib).then(({ eld }) => parentPort.postMessage(eld.detect(workerData.text).language));`;

/** Null when the text is too short or in a language we have no model for. */
async function detect(text: string) {
  const worker = new Worker(DETECT, { eval: true, workerData: { lib: import.meta.resolve("eld/small"), text: text.slice(0, 4000) } });
  const code = await new Promise<string>((resolve, reject) => {
    worker.once("message", resolve);
    worker.once("error", reject);
    worker.once("exit", () => reject(new Error("Language detection stopped")));
  }).finally(() => void worker.terminate());
  const lang = ALIAS[code] ?? code;
  return SOURCES.includes(lang) ? lang : null;
}

/** Models from one language to the other, in the order they are used. */
function route(from: string, to: Target) {
  if (`${from}-${to}` in TRANSLATION_MODELS) return [`${from}-${to}`];
  return [`${from}-en`, `en-${to}`];
}

const PARTS = ["model", "shortlist", "vocab"] as const;

/** Files of these models; or, while they are being downloaded, how far that is. */
function files(pairs: string[]): { files: Record<string, string[]> } | { progress: number; promise: Promise<unknown> } {
  let done = 0;
  let total = 0;
  const waiting: Promise<string>[] = [];
  const out: Record<string, string[]> = {};
  for (const pair of pairs) {
    out[pair] = PARTS.map((part) => {
      const m = TRANSLATION_MODELS[pair][part];
      const s = storedModel(`translate-${pair}-${part}`, m);
      total += m.bytes;
      if ("file" in s) {
        done += m.bytes;
        return s.file;
      }
      done += m.bytes * s.progress;
      waiting.push(s.promise);
      return "";
    });
  }
  return waiting.length ? { progress: done / total, promise: Promise.all(waiting) } : { files: out };
}

// ---- The engine --------------------------------------------------------------------------

/** The package's worker is CommonJS inside an ES module package, so Node cannot start it directly. */
const START = `
const { workerData } = require("node:worker_threads");
const source = require("node:fs").readFileSync(workerData, "utf8");
new Function("require", "__dirname", "__filename", source)(require, require("node:path").dirname(workerData), workerData);`;

const IDLE_MS = 60_000;
/** Loaded at the same time; the memory of the engine never shrinks. */
const MAX_LOADED = 3;

class Engine {
  private worker: Worker;
  private jobs = new Map<number, { resolve: (v: never) => void; reject: (e: Error) => void }>();
  private nextId = 1;
  private ready: Promise<unknown>;
  loaded: string[] = [];
  dead = false;

  constructor() {
    const script = createRequire(import.meta.url).resolve("@browsermt/bergamot-translator/worker/translator-worker.js");
    this.worker = new Worker(START, { eval: true, workerData: script });
    this.worker.unref();
    this.worker.on("message", (m: { id: number; result?: unknown; error?: { message?: string } }) => {
      const job = this.jobs.get(m.id);
      this.jobs.delete(m.id);
      if (m.error) job?.reject(new Error(m.error.message ?? "translation failed"));
      else job?.resolve(m.result as never);
    });
    this.worker.on("error", (err) => this.stop(err as Error));
    this.worker.on("exit", () => this.stop(new Error("Translation stopped")));
    this.ready = this.call("initialize", {});
    this.ready.catch(() => undefined);
  }

  private call<T>(name: string, ...args: unknown[]): Promise<T> {
    if (this.dead) return Promise.reject(new Error("Translation stopped"));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.jobs.set(id, { resolve, reject });
      this.worker.postMessage({ id, name, args });
    });
  }

  stop(err: Error) {
    if (this.dead) return;
    this.dead = true;
    for (const j of this.jobs.values()) j.reject(err);
    this.jobs.clear();
    void this.worker.terminate();
  }

  async translate(pairs: Record<string, string[]>, texts: string[]) {
    await this.ready;
    const models = Object.keys(pairs).map((p) => ({ from: p.split("-")[0], to: p.split("-")[1] }));
    for (const [pair, [model, shortlist, vocab]] of Object.entries(pairs)) {
      if (this.loaded.includes(pair)) continue;
      const [from, to] = pair.split("-");
      const read = (f: string) => new Uint8Array(fs.readFileSync(f)).buffer;
      await this.call("loadTranslationModel", { from, to }, { model: read(model), shortlist: read(shortlist), vocabs: [read(vocab)] });
      this.loaded.push(pair);
    }
    const res = await this.call<{ target: { text: string } }[]>("translate", { models, texts: texts.map((text) => ({ text, html: false })) });
    return res.map((r) => r.target.text);
  }
}

let engine: Engine | null = null;
let idle: NodeJS.Timeout | undefined;
let queue: Promise<unknown> = Promise.resolve();

function runEngine(pairs: Record<string, string[]>, texts: string[]) {
  const job = queue.then(async () => {
    clearTimeout(idle);
    const missing = Object.keys(pairs).filter((p) => !engine?.loaded.includes(p)).length;
    if (engine && (engine.dead || engine.loaded.length + missing > MAX_LOADED)) {
      engine.stop(new Error("Replaced"));
      engine = null;
    }
    engine ??= new Engine();
    try {
      return await engine.translate(pairs, texts);
    } catch (err) {
      // After an error inside the WebAssembly its memory cannot be trusted.
      engine?.stop(err as Error);
      engine = null;
      throw err;
    } finally {
      idle = setTimeout(() => {
        engine?.stop(new Error("Idle"));
        engine = null;
      }, IDLE_MS).unref();
    }
  });
  queue = job.catch(() => undefined);
  return job;
}

// ---- For the route --------------------------------------------------------------------------

export type Translation = { from: string; to: Target; texts: string[] } | { from: string; to: Target; progress: number };

/**
 * Translates paragraphs. `from` empty = find out. While models are still being downloaded (first time with a language)
 * the answer is the progress; ask again then.
 */
export async function translate(texts: string[], to: Target | undefined, from: string | undefined, preferred: Target, waitMs: number): Promise<Translation> {
  const source = from ?? (await detect(texts.join("\n")));
  if (!source) throw new ServiceError("invalid", "translate", "unknown_language");
  // Text in the reader's own language is most likely wanted in the other one.
  const target = to ?? (source === preferred ? (preferred === "de" ? "en" : "de") : preferred);
  if (source === target) return { from: source, to: target, texts };

  const pairs = route(source, target);
  let ready = files(pairs);
  if ("promise" in ready) {
    const { promise } = ready;
    const done = await Promise.race([promise.then(() => true), new Promise<false>((r) => setTimeout(() => r(false), waitMs))]).catch((err: Error) => {
      throw new ServiceError("unreachable", "translate", err.message);
    });
    ready = files(pairs);
    if (!done || "promise" in ready) return { from: source, to: target, progress: "progress" in ready ? ready.progress : 1 };
  }
  // Prices, numbers and the like stay as they are.
  const wordy = texts.map((t) => /\p{L}{2}/u.test(t));
  const out = await runEngine(ready.files, texts.filter((_, i) => wordy[i])).catch((err: Error) => {
    console.error(`[intersphere] Translation ${source} → ${target}: ${err.message}`);
    throw new ServiceError("bad_response", "translate", err.message);
  });
  let n = 0;
  return { from: source, to: target, texts: texts.map((t, i) => (wordy[i] ? out[n++] : t)) };
}
