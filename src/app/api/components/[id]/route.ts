import { authRoute, parseBody, ok } from "@/lib/api";
import { componentPatchSchema, deleteComponent, updateComponent } from "@/lib/tickets/components";

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = authRoute(async (req, user, ctx: Ctx) => ok(await updateComponent(user, (await ctx.params).id, await parseBody(req, componentPatchSchema))));

export const DELETE = authRoute(async (_req, user, ctx: Ctx) => {
  await deleteComponent(user, (await ctx.params).id);
  return ok({ success: true });
});
