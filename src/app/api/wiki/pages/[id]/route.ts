import { authRoute, parseBody, ok } from "@/lib/api";
import { deletePage, getPage, updatePage, updatePageSchema } from "@/lib/wiki/service";

type Ctx = { params: Promise<{ id: string }> };

export const GET = authRoute(async (_req, user, ctx: Ctx) => ok(await getPage(user, (await ctx.params).id)));
export const PATCH = authRoute(async (req, user, ctx: Ctx) => ok(await updatePage(user, (await ctx.params).id, await parseBody(req, updatePageSchema))));
export const DELETE = authRoute(async (_req, user, ctx: Ctx) => {
  await deletePage(user, (await ctx.params).id);
  return ok({ success: true });
});
