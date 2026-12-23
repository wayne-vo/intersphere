/// <reference lib="webworker" />
import type { InferenceSession, Tensor } from "onnxruntime-web";
import type { Backend, FromWorker, SessionOptions, TensorData, ToWorker } from "./runtime";

/**
 * Runs the AI models away from the page, so it stays smooth. See runtime.ts for the functions to call.
 * WebGPU where the browser has it, otherwise (or when a model fails on it) WebAssembly.
 */

type Ort = typeof import("onnxruntime-web");
const post = (m: FromWorker, transfer: Transferable[] = []) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m, transfer);

const CACHE = "intersphere-models";

/** The model from the page's cache, otherwise from our server (which may have to download it first). */
async function modelBytes(name: string, onProgress: (p: number) => void): Promise<ArrayBuffer> {
  const cache = await caches.open(CACHE).catch(() => null);
  const list = await fetch("/api/models")
    .then((r) => (r.ok ? (r.json() as Promise<Record<string, { version: string; bytes: number }>>) : null))
    .catch(() => null);
  const url = `/api/models/${name}`;
  const info = list?.[name];
  if (list && !info) throw new Error("model_unknown");
  const key = `${url}?v=${info?.version ?? ""}`;
  // Offline: any stored version will do.
  const hit = await cache?.match(key, { ignoreSearch: !info });
  if (hit) return hit.arrayBuffer();

  // First half of the progress: the server's own download (only the very first time), second half: ours.
  let start = 0;
  for (;;) {
    const res = await fetch(url);
    if (res.status === 202) {
      const { progress } = (await res.json()) as { progress: number };
      start = 0.5;
      onProgress(progress * 0.5);
      await new Promise((r) => setTimeout(r, 300));
      continue;
    }
    if (!res.ok || !res.body) throw new Error("model_unavailable");
    const total = info?.bytes ?? (Number(res.headers.get("content-length")) || 1);
    const data = new Uint8Array(total);
    let at = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (at + value.length > total) throw new Error("model_unavailable");
      data.set(value, at);
      at += value.length;
      onProgress(start + (1 - start) * (at / total));
    }
    if (at !== total) throw new Error("model_unavailable");
    if (cache) {
      for (const old of await cache.keys()) if (new URL(old.url).pathname === url) await cache.delete(old);
      // No room on the device: works anyway, it is just loaded again next time.
      await cache.put(key, new Response(data)).catch(() => undefined);
    }
    return data.buffer;
  }
}

let gpu: Promise<boolean> | null = null;
function hasGpu() {
  gpu ??= (async () => {
    const g = (navigator as { gpu?: { requestAdapter(): Promise<{ features: { has(f: string): boolean }; isFallbackAdapter?: boolean; info?: { isFallbackAdapter?: boolean } } | null> } }).gpu;
    const adapter = await g?.requestAdapter().catch(() => null);
    // Models are stored in half precision; a software "GPU" is slower than WebAssembly.
    return !!adapter && adapter.features.has("shader-f16") && !(adapter.isFallbackAdapter ?? adapter.info?.isFallbackAdapter);
  })();
  return gpu;
}

const loadOrt = {
  webgpu: () => import("onnxruntime-web/webgpu") as Promise<Ort>,
  wasm: () => import("onnxruntime-web/wasm") as Promise<Ort>,
};

interface Loaded {
  ort: Ort;
  session: InferenceSession;
  backend: Backend;
}
const sessions = new Map<string, Promise<Loaded>>();
/** Models that failed on WebGPU here. */
const noGpu = new Set<string>();

function load(name: string, want: Backend | undefined, extra: SessionOptions | undefined, onProgress: (p: number) => void): Promise<Loaded> {
  const known = sessions.get(name);
  if (known) return known;
  const loading = (async (): Promise<Loaded> => {
    let bytes = await modelBytes(name, onProgress);
    onProgress(1);
    if (want !== "wasm" && !noGpu.has(name) && (want === "webgpu" || (await hasGpu()))) {
      try {
        const ort = await loadOrt.webgpu();
        return { ort, session: await ort.InferenceSession.create(bytes, { ...extra, executionProviders: ["webgpu"] }), backend: "webgpu" };
      } catch (err) {
        console.warn(`[ai] ${name}: WebGPU failed, using WebAssembly`, err);
        noGpu.add(name);
        // The runtime may have taken the buffer over.
        if (bytes.byteLength === 0) bytes = await modelBytes(name, () => undefined);
      }
    }
    const ort = await loadOrt.wasm();
    // The page is not cross-origin isolated, so there are no threads to use.
    ort.env.wasm.numThreads = 1;
    // Without the arena memory is given back between steps – phones close a page that takes too much.
    const session = await ort.InferenceSession.create(bytes, { enableCpuMemArena: false, enableMemPattern: false, ...extra, executionProviders: ["wasm"] });
    return { ort, session, backend: "wasm" };
  })();
  sessions.set(name, loading);
  loading.catch(() => sessions.delete(name));
  return loading;
}

async function release(name: string) {
  const s = sessions.get(name);
  sessions.delete(name);
  await (await s?.catch(() => null))?.session.release();
}

async function run(l: Loaded, inputs: Record<string, TensorData>) {
  const feeds: Record<string, Tensor> = {};
  for (const [k, v] of Object.entries(inputs)) feeds[k] = new l.ort.Tensor(v.type, v.data as never, v.dims) as Tensor;
  const res = await l.session.run(feeds);
  const out: Record<string, TensorData> = {};
  for (const [k, v] of Object.entries(res)) out[k] = { type: v.type, data: v.data, dims: [...v.dims] } as TensorData;
  return out;
}

/** One job at a time: the runtime cannot run two at once. */
let queue: Promise<unknown> = Promise.resolve();
self.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  queue = queue.then(async () => {
    try {
      if (m.kind === "release") {
        await release(m.name);
        return post({ id: m.id, kind: "done" });
      }
      const progress = (value: number) => post({ id: m.id, kind: "progress", value });
      let l = await load(m.name, m.backend, m.session, progress);
      if (m.kind === "load") return post({ id: m.id, kind: "done", backend: l.backend });
      let outputs: Record<string, TensorData>;
      try {
        outputs = await run(l, m.inputs);
      } catch (err) {
        if (l.backend !== "webgpu") throw err;
        console.warn(`[ai] ${m.name}: WebGPU failed, using WebAssembly`, err);
        noGpu.add(m.name);
        await release(m.name).catch(() => undefined);
        l = await load(m.name, "wasm", m.session, progress);
        outputs = await run(l, m.inputs);
      }
      post({ id: m.id, kind: "done", backend: l.backend, outputs }, [...new Set(Object.values(outputs).map((o) => o.data.buffer as ArrayBuffer))]);
    } catch (err) {
      post({ id: m.id, kind: "error", message: (err as Error)?.message ?? String(err) });
    }
  });
};
