import { call, callJson } from "./http.js";
import * as immich from "./immich.js";
import type { Asset, BucketView, Ctx } from "./immich.js";

/** Trash, archive and duplicates of Immich. Everything here acts on Immich itself, so both apps show the same. */

const S = "immich";
const json = (ctx: Ctx) => ({ ...immich.headers(ctx.creds), "content-type": "application/json" });

/** Every photo counts here, also the ones inside a stack. */
export const TRASH: BucketView = { isTrashed: "true", withStacked: "false" };
export const ARCHIVE: BucketView = { visibility: "archive", withStacked: "false" };

const PAGE_MIN = 100;

/** Pages made of whole months, newest first: `page` is the position of its first month. */
export async function monthPage(ctx: Ctx, view: BucketView, page: number): Promise<{ items: Asset[]; nextPage: number | null }> {
  const months = await immich.buckets(ctx, view);
  let end = page - 1;
  for (let n = 0; end < months.length && n < PAGE_MIN; end++) n += months[end].count;
  const lists = await Promise.all(months.slice(page - 1, end).map((m) => immich.bucket(ctx, m.bucket, view)));
  return { items: lists.flat(), nextPage: end < months.length ? end + 1 : null };
}

export async function countOf(ctx: Ctx, view: BucketView) {
  return (await immich.buckets(ctx, view)).reduce((n, m) => n + m.count, 0);
}

/** Days until Immich deletes trashed photos for good (null = unknown). */
export async function trashDays(ctx: Ctx) {
  const cfg = await callJson<{ trashDays?: number }>(S, ctx.target, "/api/server/config", { headers: immich.headers(ctx.creds) }).catch(() => null);
  return cfg?.trashDays ?? null;
}

export async function restoreAll(ctx: Ctx) {
  await call(S, ctx.target, "/api/trash/restore", { method: "POST", headers: immich.headers(ctx.creds), timeoutMs: 60_000 });
}

/** Deletes everything in the trash for good. */
export async function emptyTrash(ctx: Ctx) {
  await call(S, ctx.target, "/api/trash/empty", { method: "POST", headers: immich.headers(ctx.creds), timeoutMs: 60_000 });
}

/** Deletes photos for good, without the trash. */
export async function deleteForever(ctx: Ctx, ids: string[]) {
  await call(S, ctx.target, "/api/assets", { method: "DELETE", headers: json(ctx), body: JSON.stringify({ ids, force: true }), timeoutMs: 60_000 });
}

export async function setVisibility(ctx: Ctx, ids: string[], visibility: "timeline" | "archive" | "locked") {
  await call(S, ctx.target, "/api/assets", { method: "PUT", headers: json(ctx), body: JSON.stringify({ ids, visibility }), timeoutMs: 60_000 });
}
