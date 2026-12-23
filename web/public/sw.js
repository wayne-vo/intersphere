/*
 * Intersphere service worker – offline shell.
 *
 * - App pages: network first, the last good index.html when offline (the app opens anyway).
 * - Build files (/assets/*, hashed): cache first, they never change.
 * - Lists (files, photos, documents, settings): network first, the last answer when offline.
 * - Thumbnails: cache first (their URLs change when the picture changes), size-limited.
 * - Never cached: downloads, originals, videos, office, uploads and anything that is not GET.
 * Logging out clears everything personal (message "clear" from the page).
 */
const VERSION = "v1";
const SHELL = `intersphere-shell-${VERSION}`;
// "-2": new app icon (Facetten) – /icons are cached first, so a new name drops the old ones.
const ASSETS = `intersphere-assets-${VERSION}-2`;
const DATA = `intersphere-data-${VERSION}`;
const THUMBS = `intersphere-thumbs-${VERSION}`;
/** AI models, filled by the page itself (src/lib/ai/worker.ts). */
const MODELS = "intersphere-models";
const KEEP = [SHELL, ASSETS, DATA, THUMBS, MODELS];
const MAX_THUMBS = 2500;
const MAX_ASSETS = 300;

const LISTS = [
  /^\/api\/auth\/status$/,
  /^\/api\/connections$/,
  /^\/api\/dashboard$/,
  /^\/api\/me\/prefs$/,
  /^\/api\/drives$/,
  /^\/api\/files\/(list|recent|favorites|shares|trash)$/,
  /^\/api\/drives\/[^/]+\/fs\/list$/,
  /^\/api\/photos\/(buckets|bucket|albums|people|favorites|memories)$/,
  /^\/api\/photos\/albums\/[^/]+$/,
  /^\/api\/paperless\/(documents|meta)$/,
  /^\/api\/paperless\/documents\/\d+$/,
  /^\/api\/areas(\/[^/]+)?$/,
];
const THUMB = [/^\/api\/photos\/assets\/[^/]+\/thumb$/, /^\/api\/photos\/people\/[^/]+\/thumb$/, /^\/api\/files\/preview$/, /^\/api\/paperless\/documents\/\d+\/thumb$/, /^\/api\/avatars\//];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((c) => c.addAll(["/", "/manifest.webmanifest"]))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("intersphere-") && !KEEP.includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "clear") {
    event.waitUntil(Promise.all([caches.delete(DATA), caches.delete(THUMBS)]));
  }
});

async function trim(name, max) {
  const cache = await caches.open(name);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}

/** Listing thousands of entries is slow: once after a burst of new pictures, not after each of them. */
const trimming = new Map();
function trimSoon(name, max) {
  clearTimeout(trimming.get(name));
  trimming.set(name, setTimeout(() => (trimming.delete(name), trim(name, max).catch(() => undefined)), 3000));
}

async function networkFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const res = await fetch(request);
    if (res.ok) cache.put(request, res.clone()).catch(() => undefined);
    return res;
  } catch (err) {
    const hit = await cache.match(request);
    if (hit) {
      // Mark answers from the cache so the page can say it is showing an older state.
      const headers = new Headers(hit.headers);
      headers.set("x-intersphere-offline", "1");
      return new Response(hit.body, { status: hit.status, statusText: hit.statusText, headers });
    }
    throw err;
  }
}

async function cacheFirst(request, cacheName, max) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  // Photos of the locked folder come with "no-store" and must not stay on the device.
  if (res.status === 200 && !/no-store/.test(res.headers.get("cache-control") || "")) {
    cache.put(request, res.clone()).then(() => trimSoon(cacheName, max)).catch(() => undefined);
  }
  return res;
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const path = url.pathname;

  // Pages of the app (SPA): fresh when possible, the cached shell when offline.
  if (req.mode === "navigate") {
    if (path.startsWith("/api/")) return;
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) caches.open(SHELL).then((c) => c.put("/", res.clone())).catch(() => undefined);
          return res;
        })
        .catch(() => caches.open(SHELL).then((c) => c.match("/")).then((hit) => hit || Response.error())),
    );
    return;
  }
  if (path.startsWith("/assets/") || path.startsWith("/icons/")) {
    event.respondWith(cacheFirst(req, ASSETS, MAX_ASSETS));
    return;
  }
  if (THUMB.some((r) => r.test(path))) {
    event.respondWith(cacheFirst(req, THUMBS, MAX_THUMBS));
    return;
  }
  if (LISTS.some((r) => r.test(path))) {
    event.respondWith(networkFirst(req, DATA));
  }
  // Everything else (downloads, originals, video, office, search …) goes straight to the network.
});
