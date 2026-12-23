import { callJson, ServiceError } from "./http.js";
import { headers, paged, searchMetadata, type Asset, type Ctx, type SearchResult } from "./immich.js";

const S = "immich";

type Page = { items: Asset[]; nextPage: number | null };

/**
 * Photos with this text in the picture. Immich reads the text itself (since 2.2); an older one does not know
 * the filter and refuses the request – that simply means no results.
 */
export async function textSearch(ctx: Ctx, text: string, page: number): Promise<Page> {
  try {
    return paged(await searchMetadata(ctx, { ocr: text }, page));
  } catch (err) {
    if (err instanceof ServiceError && err.status === 400) return { items: [], nextPage: null };
    throw err;
  }
}

const SIMILAR = 100;

/**
 * Photos that look like this one, best first. Immich ranks its whole library, so only the top counts.
 * `ready: false` = Immich has not analysed the photo yet (or smart search is off).
 */
export async function similar(ctx: Ctx, id: string): Promise<{ items: Asset[]; ready: boolean }> {
  try {
    const res = await callJson<SearchResult>(S, ctx.target, "/api/search/smart", {
      method: "POST",
      headers: { ...headers(ctx.creds), "content-type": "application/json" },
      body: JSON.stringify({ queryAssetId: id, page: 1, size: SIMILAR + 1, withExif: true, visibility: "timeline" }),
    });
    return { items: paged(res).items.filter((a) => a.id !== id).slice(0, SIMILAR), ready: true };
  } catch (err) {
    if (err instanceof ServiceError && err.status === 400) return { items: [], ready: false };
    throw err;
  }
}
