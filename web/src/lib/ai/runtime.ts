/**
 * AI models in the browser (onnxruntime-web in a worker). Pictures stay on the device: only the model files are
 * loaded, from our own server, which lists them in server/src/services/models.ts. A model is kept in the page's
 * cache and used offline too.
 *
 *   const out = await runModel("isnet-general", { input: { type: "float32", data, dims: [1, 3, 1024, 1024] } }, { onProgress });
 */

import type { InferenceSession } from "onnxruntime-web";

export type Backend = "webgpu" | "wasm";

export type TensorData =
  | { type: "float32"; data: Float32Array; dims: number[] }
  | { type: "uint8"; data: Uint8Array; dims: number[] }
  | { type: "int64"; data: BigInt64Array; dims: number[] }
  | { type: "bool"; data: Uint8Array; dims: number[] };

export interface ModelOptions {
  /** 0 … 1 while the model is loaded for the first time; not called with less than 1 when it is there already. */
  onProgress?: (value: number) => void;
  /** Default: WebGPU where it works, else WebAssembly. */
  backend?: Backend;
  /** Further options for the session, e.g. `{ extra: { session: { disable_quant_qdq: "1" } } }`. Count when the model is loaded. */
  session?: SessionOptions;
}

export type SessionOptions = Omit<InferenceSession.SessionOptions, "executionProviders">;

export type ToWorker =
  | { id: number; kind: "load"; name: string; backend?: Backend; session?: SessionOptions }
  | { id: number; kind: "run"; name: string; backend?: Backend; session?: SessionOptions; inputs: Record<string, TensorData> }
  | { id: number; kind: "release"; name: string };
export type FromWorker =
  | { id: number; kind: "progress"; value: number }
  | { id: number; kind: "done"; backend?: Backend; outputs?: Record<string, TensorData> }
  | { id: number; kind: "error"; message: string };

/** `code` fits errorMessage() (lib/i18n.ts). */
export class ModelError extends Error {
  constructor(
    public code: "model_unavailable" | "model_failed",
    message: string,
  ) {
    super(message);
  }
}

interface Job {
  resolve: (m: Extract<FromWorker, { kind: "done" }>) => void;
  reject: (err: Error) => void;
  onProgress?: (value: number) => void;
}

/** The memory a model needs is only given back when the worker ends, so it goes after a pause. */
const IDLE_MS = 60_000;

let worker: Worker | null = null;
let nextId = 1;
let idle = 0;
const jobs = new Map<number, Job>();

function stop(err?: Error) {
  worker?.terminate();
  worker = null;
  window.clearTimeout(idle);
  const open = [...jobs.values()];
  jobs.clear();
  for (const j of open) j.reject(err ?? new ModelError("model_failed", "stopped"));
}

function start() {
  const w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: "intersphere-ai" });
  w.onmessage = (e: MessageEvent<FromWorker>) => {
    const m = e.data;
    const job = jobs.get(m.id);
    if (!job) return;
    if (m.kind === "progress") return job.onProgress?.(m.value);
    jobs.delete(m.id);
    if (jobs.size === 0) idle = window.setTimeout(() => stop(), IDLE_MS);
    if (m.kind === "done") job.resolve(m);
    else job.reject(new ModelError(m.message.startsWith("model_un") ? "model_unavailable" : "model_failed", m.message));
  };
  // Script not loaded, or the worker ran out of memory.
  w.onerror = (e) => {
    e.preventDefault();
    if (worker === w) stop(new ModelError("model_failed", e.message || "worker"));
  };
  return w;
}

type WithoutId<M> = M extends unknown ? Omit<M, "id"> : never;

function send(m: WithoutId<ToWorker>, onProgress?: (value: number) => void) {
  window.clearTimeout(idle);
  worker ??= start();
  const id = nextId++;
  return new Promise<Extract<FromWorker, { kind: "done" }>>((resolve, reject) => {
    jobs.set(id, { resolve, reject, onProgress });
    worker!.postMessage({ ...m, id });
  });
}

/** Loads a model ahead of time. Resolves to where it runs. */
export async function loadModel(name: string, { onProgress, backend, session }: ModelOptions = {}): Promise<Backend> {
  return (await send({ kind: "load", name, backend, session }, onProgress)).backend!;
}

/** Runs a model (loads it first when needed). The inputs are copied and can be used again. */
export async function runModel(name: string, inputs: Record<string, TensorData>, { onProgress, backend, session }: ModelOptions = {}): Promise<Record<string, TensorData>> {
  return (await send({ kind: "run", name, backend, session, inputs }, onProgress)).outputs!;
}

/** Frees a model's memory; with nothing left to do the whole worker goes. Happens by itself after a minute. */
export async function releaseModel(name: string) {
  if (!worker) return;
  if (jobs.size === 0) stop();
  else await send({ kind: "release", name });
}
