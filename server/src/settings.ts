import { z } from "zod";
import { decrypt, encrypt } from "./crypto.js";
import { db } from "./db.js";

const url = z
  .string()
  .trim()
  .refine((v) => v === "" || /^https?:\/\/[^\s]+$/i.test(v), "invalid_url")
  .transform((v) => v.replace(/\/+$/, ""));

const baseService = z.object({
  enabled: z.boolean().default(false),
  /** Address users' browsers use (links, login pages). */
  url: url.default(""),
  /** Optional address NexDesk itself uses to reach the service (e.g. LAN IP). Falls back to url. */
  internalUrl: url.default(""),
  /** Allow self-signed certificates on the internal address. */
  insecureTls: z.boolean().default(false),
});

export const servicesSchema = z.object({
  nextcloud: baseService.default({ enabled: false, url: "", internalUrl: "", insecureTls: false }),
  paperless: baseService.default({ enabled: false, url: "", internalUrl: "", insecureTls: false }),
  immich: baseService.default({ enabled: false, url: "", internalUrl: "", insecureTls: false }),
  office: z
    .object({
      enabled: z.boolean().default(false),
      /** Public Euro-Office / ONLYOFFICE Document Server URL, e.g. https://cloud.example.com/eurooffice */
      url: url.default(""),
      internalUrl: url.default(""),
      insecureTls: z.boolean().default(false),
      jwtHeader: z.string().trim().default("Authorization"),
      /** How the Document Server reaches NexDesk (downloads + save callbacks). Empty = PUBLIC_URL. */
      nexdeskUrl: url.default(""),
      /** Stored encrypted; never returned to the client. */
      jwtSecret: z.string().default(""),
    })
    .default({ enabled: false, url: "", internalUrl: "", insecureTls: false, jwtHeader: "Authorization", nexdeskUrl: "", jwtSecret: "" }),
  /** Microsoft Graph app (Entra app registration) so users can add OneDrive as a drive. */
  onedrive: z
    .object({
      enabled: z.boolean().default(false),
      clientId: z.string().trim().max(100).default(""),
      /** Stored encrypted; never returned to the client. */
      clientSecret: z.string().max(500).default(""),
      /** "common" (all accounts), "consumers" (personal only), "organizations" or a tenant ID. */
      tenant: z.string().trim().max(100).default("common"),
    })
    .default({ enabled: false, clientId: "", clientSecret: "", tenant: "common" }),
});

export type ServicesConfig = z.infer<typeof servicesSchema>;
export type ServiceName = "nextcloud" | "paperless" | "immich";
export const SERVICE_NAMES: ServiceName[] = ["nextcloud", "paperless", "immich"];

const KEY = "services";

/** Read on every proxied request (e.g. each photo thumbnail), so it is kept decrypted in memory. */
let servicesCache: ServicesConfig | null = null;

export function getServices(): ServicesConfig {
  if (servicesCache) return servicesCache;
  servicesCache = loadServices();
  return servicesCache;
}

function loadServices(): ServicesConfig {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(KEY) as { value: string } | undefined;
  if (!row) return servicesSchema.parse({});
  try {
    return servicesSchema.parse(decrypt(row.value));
  } catch {
    return servicesSchema.parse({});
  }
}

export function saveServices(cfg: ServicesConfig) {
  servicesCache = null;
  db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(
    KEY,
    encrypt(cfg),
  );
}

/** Client-safe view: secrets are replaced by a flag. */
export function publicServices(cfg: ServicesConfig, forAdmin: boolean) {
  const { jwtSecret, ...office } = cfg.office;
  const { clientSecret, ...onedrive } = cfg.onedrive;
  const onedriveReady = onedrive.enabled && onedrive.clientId !== "" && clientSecret !== "";
  const strip = <T extends { internalUrl: string; insecureTls: boolean }>(s: T) =>
    forAdmin ? s : { ...s, internalUrl: undefined, insecureTls: undefined };
  return {
    nextcloud: strip(cfg.nextcloud),
    paperless: strip(cfg.paperless),
    immich: strip(cfg.immich),
    office: forAdmin
      ? { ...office, hasSecret: jwtSecret !== "" }
      : { enabled: office.enabled && jwtSecret !== "" && office.url !== "", url: office.url },
    onedrive: forAdmin ? { ...onedrive, hasSecret: clientSecret !== "" } : { enabled: onedriveReady },
  };
}

export function serverUrl(s: { url: string; internalUrl: string }) {
  return s.internalUrl || s.url;
}
