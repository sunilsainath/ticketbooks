import { authRoute, parseBody, ok } from "@/lib/api";
import { deleteRelease, getRelease, updateRelease, updateReleaseSchema } from "@/lib/releases/service";

type Ctx = { params: Promise<{ id: string }> };

export const GET = authRoute(async (_req, user, ctx: Ctx) => ok(await getRelease(user, (await ctx.params).id)));
export const PATCH = authRoute(async (req, user, ctx: Ctx) => ok(await updateRelease(user, (await ctx.params).id, await parseBody(req, updateReleaseSchema))));
export const DELETE = authRoute(async (_req, user, ctx: Ctx) => {
  await deleteRelease(user, (await ctx.params).id);
  return ok({ success: true });
});
