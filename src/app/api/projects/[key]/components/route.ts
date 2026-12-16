import { authRoute, parseBody, ok } from "@/lib/api";
import { componentSchema, createComponent, listComponents } from "@/lib/tickets/components";

type Ctx = { params: Promise<{ key: string }> };

/** Components of a project with open ticket and bug counts. */
export const GET = authRoute(async (_req, user, ctx: Ctx) => ok(await listComponents(user, (await ctx.params).key)));

export const POST = authRoute(async (req, user, ctx: Ctx) => {
  const data = await parseBody(req, componentSchema);
  return ok(await createComponent(user, (await ctx.params).key, data), { status: 201 });
});
