import { callJson, ServiceError } from "./http.js";
import { headers, type Ctx } from "./immich.js";
import { update } from "./photoDetails.js";

const S = "immich";

export interface Person {
  id: string;
  name: string;
  hidden: boolean;
}

/** All people, hidden ones included. `like`: sorted by how similar their face is to this person's. */
export async function listPeople(ctx: Ctx, like?: string): Promise<Person[]> {
  // Someone without a stored face has nothing to compare: then the usual order.
  if (like) return load(ctx, like).catch(() => load(ctx));
  return load(ctx);
}

async function load(ctx: Ctx, like?: string): Promise<Person[]> {
  const out: Person[] = [];
  for (let page = 1; page <= 10; page++) {
    const q = new URLSearchParams({ withHidden: "true", size: "1000", page: String(page), ...(like ? { closestPersonId: like } : {}) });
    const res = await callJson<{ people: { id: string; name: string; isHidden: boolean }[]; hasNextPage?: boolean }>(S, ctx.target, `/api/people?${q}`, { headers: headers(ctx.creds) });
    for (const p of res.people) out.push({ id: p.id, name: p.name, hidden: p.isHidden });
    if (!res.hasNextPage) break;
  }
  return out;
}

export async function setName(ctx: Ctx, id: string, name: string) {
  await update(ctx, `/api/people/${encodeURIComponent(id)}`, { name });
}

type BulkResult = { id: string; success: boolean }[];

export async function setHidden(ctx: Ctx, ids: string[], hidden: boolean) {
  const res = await callJson<BulkResult>(S, ctx.target, "/api/people", {
    method: "PUT",
    headers: { ...headers(ctx.creds), "content-type": "application/json" },
    body: JSON.stringify({ people: ids.map((id) => ({ id, isHidden: hidden })) }),
    timeoutMs: 60_000,
  });
  if (Array.isArray(res) && res.length && res.every((r) => !r.success)) throw new ServiceError("bad_response", S, "not_updated");
}

/** Merges people and reports the ones Immich refused. */
export async function mergePeople(ctx: Ctx, into: string, ids: string[]): Promise<{ failed: string[] }> {
  const post = (path: string, list: string[]) =>
    callJson<BulkResult>(S, ctx.target, path, {
      method: "POST",
      headers: { ...headers(ctx.creds), "content-type": "application/json" },
      body: JSON.stringify({ ids: list }),
      timeoutMs: 120_000,
    });
  let res: BulkResult;
  try {
    // The first person in the list stays.
    res = await post("/api/people/merge", [into, ...ids]);
  } catch (err) {
    // Before Immich 3.4 there was only the version with the person in the address.
    if (!(err instanceof ServiceError) || err.code !== "not_found") throw err;
    res = await post(`/api/people/${encodeURIComponent(into)}/merge`, ids);
  }
  const done = new Set(res.filter((r) => r.success).map((r) => r.id));
  const failed = ids.filter((id) => !done.has(id));
  if (failed.length === ids.length) throw new ServiceError("bad_response", S, "not_merged");
  return { failed };
}
