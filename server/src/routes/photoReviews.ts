import { Hono, type Context } from "hono";
import { z } from "zod";
import { requireUser, type AppEnv } from "../auth.js";
import { resolve } from "../services/connections.js";
import { ServiceError } from "../services/http.js";
import { faceBoxes } from "../services/photoFaces.js";
import { personPhotos, reviews, tripPhotos, withCurrentPeople } from "../services/photoReviews.js";

/** Reviews of trips and people, made from the user's own photos. */

function immichOf(c: Context<AppEnv>) {
  const r = resolve(c.get("user").id, "immich");
  return { ctx: { target: r.target, creds: r.creds }, source: `${r.target.url}|${r.account}` };
}

const uuid = z.string().regex(/^[0-9a-f-]{36}$/i);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const photoReviewRoutes = new Hono<AppEnv>()
  .use(requireUser)
  /** `pending` while they are worked out for the first time (up to a minute): ask again. */
  .get("/", async (c) => {
    const { ctx, source } = immichOf(c);
    const found = reviews(c.get("user").id, source, ctx);
    return c.json(found ? await withCurrentPeople(ctx, found) : { trips: [], people: [], pending: true });
  })
  .get("/trips/:day", async (c) => {
    const id = day.parse(c.req.param("day"));
    const { ctx, source } = immichOf(c);
    const found = reviews(c.get("user").id, source, ctx);
    if (!found) return c.json({ highlights: [], film: [], assets: [], pending: true });
    const trip = (await withCurrentPeople(ctx, found)).trips.find((t) => t.id === id);
    if (!trip) throw new ServiceError("not_found", "immich");
    return c.json({ ...(await tripPhotos(ctx, trip)), trip });
  })
  .get("/people/:id", async (c) => c.json(await personPhotos(immichOf(c).ctx, uuid.parse(c.req.param("id")))))
  /** Where the faces are on these photos: a film moves its picture so that they stay in it. */
  .post("/faces", async (c) => {
    const { ids } = z.object({ ids: z.array(uuid).max(100) }).parse(await c.req.json());
    return c.json(await faceBoxes(immichOf(c).ctx, ids));
  });
