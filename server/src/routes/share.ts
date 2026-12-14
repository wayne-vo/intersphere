import { z } from "zod";

/** Options for public links, shared by photos (Immich) and documents (Paperless). */
export const shareSchema = z.object({
  /** null = never expires */
  expiresDays: z.number().int().min(1).max(3650).nullable().default(null),
  allowDownload: z.boolean().default(true),
  password: z.string().max(200).optional(),
  description: z.string().max(500).optional(),
});

export function expiry(days: number | null) {
  return days ? new Date(Date.now() + days * 86400_000).toISOString() : null;
}
