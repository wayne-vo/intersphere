import fs from "node:fs";
import path from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import { ZodError } from "zod";
import { config } from "./config.js";
import "./db.js";
import { csrfGuard, loadSession, pruneSessions, type AppEnv } from "./auth.js";
import { compressJson, pagePolicy } from "./delivery.js";
import { getServices } from "./settings.js";
import { ServiceError } from "./services/http.js";
import { authRoutes } from "./routes/auth.js";
import { meRoutes } from "./routes/me.js";
import { adminRoutes } from "./routes/admin.js";
import { connectionRoutes } from "./routes/connections.js";
import { dashboardRoutes } from "./routes/dashboard.js";
import { fileRoutes } from "./routes/files.js";
import { officeRoutes } from "./routes/office.js";
import { paperlessRoutes } from "./routes/paperless.js";
import { photoDetailRoutes } from "./routes/photoDetails.js";
import { photoPeopleRoutes } from "./routes/photoPeople.js";
import { photoFindRoutes } from "./routes/photoFind.js";
import { photoReviewRoutes } from "./routes/photoReviews.js";
import { photoRoutes } from "./routes/photos.js";
import { cleanupRoutes } from "./routes/photoCleanup.js";
import { folderRoutes } from "./routes/photoFolders.js";
import { areaRoutes } from "./routes/areas.js";
import { avatarRoutes } from "./routes/avatars.js";
import { driveRoutes } from "./routes/drives.js";
import { modelRoutes } from "./routes/models.js";
import { translateRoutes } from "./routes/translate.js";

const app = new Hono<AppEnv>();

app.use(
  "*",
  secureHeaders({
    // The office editor (later) is embedded from the document server, so framing rules live per route.
    xFrameOptions: "SAMEORIGIN",
    referrerPolicy: "same-origin",
    crossOriginResourcePolicy: false,
    crossOriginOpenerPolicy: false,
  }),
);

const api = new Hono<AppEnv>()
  .use(compressJson)
  .use(csrfGuard)
  .use(loadSession)
  .get("/health", (c) => c.json({ ok: true, version: config.version }))
  .route("/auth", authRoutes)
  .route("/me", meRoutes)
  .route("/admin", adminRoutes)
  .route("/connections", connectionRoutes)
  .route("/dashboard", dashboardRoutes)
  .route("/files", fileRoutes)
  .route("/office", officeRoutes)
  .route("/paperless", paperlessRoutes)
  .route("/photos/folders", folderRoutes)
  .route("/photos/details", photoDetailRoutes)
  .route("/photos/people", photoPeopleRoutes)
  .route("/photos/cleanup", cleanupRoutes)
  .route("/photos/find", photoFindRoutes)
  .route("/photos/reviews", photoReviewRoutes)
  .route("/photos", photoRoutes)
  .route("/areas", areaRoutes)
  .route("/avatars", avatarRoutes)
  .route("/drives", driveRoutes)
  .route("/models", modelRoutes)
  .route("/translate", translateRoutes);

api.notFound((c) => c.json({ error: "not_found" }, 404));

app.route("/api", api);

app.onError((err, c) => {
  if (err instanceof HTTPException) return c.json({ error: err.message }, err.status);
  if (err instanceof ZodError) {
    return c.json({ error: "validation", issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })) }, 400);
  }
  if (err instanceof ServiceError) {
    // Upstream problems are reported as 502 so the client never confuses them with its own session.
    const status = err.code === "conflict" ? 409 : err.code === "invalid" ? 400 : 502;
    return c.json({ error: err.code, service: err.service, detail: err.message }, status);
  }
  if (err instanceof SyntaxError) return c.json({ error: "invalid_json" }, 400);
  console.error("[intersphere]", err);
  return c.json({ error: "internal" }, 500);
});

// ---- Web app -------------------------------------------------------------
const indexFile = path.join(config.webDir, "index.html");
if (fs.existsSync(indexFile)) {
  const rel = path.relative(process.cwd(), config.webDir) || ".";
  const index = fs.readFileSync(indexFile, "utf8");
  const policy = pagePolicy(index);
  /** Euro-Office loads its editor script from the Document Server. */
  const officeOrigin = () => {
    const o = getServices().office;
    try {
      return o.enabled && o.url ? [new URL(o.url).origin] : [];
    } catch {
      return [];
    }
  };
  // Built files exist as .br/.gz too (web/scripts/precompress.mjs); the browser gets the small version.
  app.use(
    "/assets/*",
    serveStatic({
      root: rel,
      precompressed: true,
      onFound: (_p, c) => c.header("cache-control", "public, max-age=31536000, immutable"),
    }),
  );
  // Missing build files must be a real 404, not the HTML fallback – otherwise an old
  // tab that asks for a chunk from a previous version gets HTML and crashes.
  app.get("/assets/*", (c) => c.text("Not found", 404));
  app.use(
    "*",
    serveStatic({
      root: rel,
      precompressed: true,
      onFound: (p, c) => {
        c.header("cache-control", "no-cache");
        if (/index\.html(\.\w+)?$/.test(p)) c.header("content-security-policy", policy(officeOrigin()));
      },
    }),
  );
  // SPA fallback.
  app.get("*", (c) => {
    c.header("cache-control", "no-cache");
    c.header("content-security-policy", policy(officeOrigin()));
    return c.html(index);
  });
} else {
  console.warn(`[intersphere] Web build not found at ${config.webDir} – serving API only.`);
}

pruneSessions();
setInterval(pruneSessions, 24 * 3600_000).unref();

// No overall request time limit (Node's default is 5 minutes): large uploads and downloads may take longer.
serve({ fetch: app.fetch, port: config.port, hostname: config.host, serverOptions: { requestTimeout: 0 } }, (info) => {
  console.log(`[intersphere] ${config.version} listening on http://${info.address}:${info.port}`);
  if (!config.publicUrl) console.warn("[intersphere] PUBLIC_URL is not set. Set it to the address users open Intersphere at.");
});
