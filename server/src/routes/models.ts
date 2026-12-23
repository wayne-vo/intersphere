import fs from "node:fs";
import { Readable } from "node:stream";
import { Hono } from "hono";
import { requireUser, type AppEnv } from "../auth.js";
import { ServiceError } from "../services/http.js";
import { getModel, MODELS, modelVersion } from "../services/models.js";

/** How long a request waits for a download before it reports the progress. */
const WAIT_MS = 700;

/** AI models for the browser (see services/models.ts). */
export const modelRoutes = new Hono<AppEnv>()
  .use(requireUser)
  .get("/", (c) => c.json(Object.fromEntries(Object.entries(MODELS).map(([name, m]) => [name, { version: modelVersion(name), bytes: m.bytes }]))))
  /** The model, or 202 with the progress while the server is still downloading it – then ask again. */
  .get("/:name", async (c) => {
    const name = c.req.param("name");
    const m = getModel(name);
    if (!m) return c.json({ error: "not_found" }, 404);
    let file = "file" in m ? m.file : null;
    if ("promise" in m) {
      file = await Promise.race([m.promise, new Promise<null>((r) => setTimeout(() => r(null), WAIT_MS))]).catch((err: Error) => {
        throw new ServiceError("unreachable", "models", err.message);
      });
      if (!file) return c.json({ progress: m.progress }, 202);
    }
    // The page keeps models in its own cache; the browser's cache would hold them a second time.
    return new Response(Readable.toWeb(fs.createReadStream(file!)) as ReadableStream, {
      headers: { "content-type": "application/octet-stream", "content-length": String(fs.statSync(file!).size), "cache-control": "no-store", "x-content-type-options": "nosniff" },
    });
  });
