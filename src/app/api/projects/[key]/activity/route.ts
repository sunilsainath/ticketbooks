import { authRoute, ok } from "@/lib/api";
import { activityQuerySchema, projectActivity } from "@/lib/tickets/activity";

type Ctx = { params: Promise<{ key: string }> };

/** Project-wide activity feed, scoped to the tickets the caller can see. */
export const GET = authRoute(async (req, user, ctx: Ctx) => {
  const q = activityQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams.entries()));
  return ok(await projectActivity(user, (await ctx.params).key, q));
});
