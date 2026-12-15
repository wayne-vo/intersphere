import path from "node:path";

/** INTERSPHERE_* variables; the former NEXDESK_* names keep working for existing installations. */
export function env(name: string): string | undefined {
  return process.env[`INTERSPHERE_${name}`] ?? process.env[`NEXDESK_${name}`];
}

function required(name: string): string {
  const value = env(name);
  if (!value || value.trim() === "") {
    console.error(`[intersphere] Missing required environment variable INTERSPHERE_${name}.`);
    process.exit(1);
  }
  return value.trim();
}

const secret = required("SECRET");
if (secret.length < 32) {
  console.error("[intersphere] INTERSPHERE_SECRET must be at least 32 characters long (e.g. `openssl rand -hex 32`).");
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
  version: env("VERSION") ?? "dev",
  templatesDir: path.resolve(process.env.TEMPLATES_DIR ?? path.join(import.meta.dirname, "../templates")),
};
