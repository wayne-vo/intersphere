import path from "node:path";

function required(name: string): string {
  const value = process.env[name];
  if (!value || value.trim() === "") {
    console.error(`[nexdesk] Missing required environment variable ${name}.`);
    process.exit(1);
  }
  return value.trim();
}

const secret = required("NEXDESK_SECRET");
if (secret.length < 32) {
  console.error("[nexdesk] NEXDESK_SECRET must be at least 32 characters long (e.g. `openssl rand -hex 32`).");
  process.exit(1);
}

const publicUrl = (process.env.PUBLIC_URL ?? "").replace(/\/+$/, "");

export const config = {
  port: Number(process.env.PORT ?? 3000),
  host: process.env.HOST ?? "0.0.0.0",
  dataDir: path.resolve(process.env.DATA_DIR ?? "/data"),
  secret,
  /** Public base URL, e.g. https://app.example.com. Needed for office callbacks. */
  publicUrl,
  /** Send cookies with the Secure flag. Defaults to true when PUBLIC_URL is https. */
  secureCookies:
    process.env.SECURE_COOKIES !== undefined
      ? process.env.SECURE_COOKIES === "true"
      : publicUrl.startsWith("https://"),
  sessionDays: Number(process.env.SESSION_DAYS ?? 30),
  webDir: path.resolve(process.env.WEB_DIR ?? path.join(import.meta.dirname, "../../web/dist")),
  version: process.env.NEXDESK_VERSION ?? "dev",
  templatesDir: path.resolve(process.env.TEMPLATES_DIR ?? path.join(import.meta.dirname, "../templates")),
};
