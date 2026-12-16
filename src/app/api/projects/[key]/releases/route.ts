import { authRoute, parseBody, ok } from "@/lib/api";
import { createRelease, createReleaseSchema, listReleases } from "@/lib/releases/service";

type Ctx = { params: Promise<{ key: string }> };

export const GET = authRoute(async (_req, user, ctx: Ctx) => ok(await listReleases(user, (await ctx.params).key)));

export const POST = authRoute(async (req, user, ctx: Ctx) => {
  const data = await parseBody(req, createReleaseSchema);
  return ok(await createRelease(user, (await ctx.params).key, data), { status: 201 });
});
