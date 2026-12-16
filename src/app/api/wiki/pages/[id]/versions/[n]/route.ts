import { authRoute, ok } from "@/lib/api";
import { badRequest } from "@/lib/errors";
import { getVersion } from "@/lib/wiki/service";

type Ctx = { params: Promise<{ id: string; n: string }> };

export const GET = authRoute(async (_req, user, ctx: Ctx) => {
  const { id, n } = await ctx.params;
  const version = Number(n);
  if (!Number.isInteger(version) || version < 1) throw badRequest("Version must be a positive integer");
  return ok(await getVersion(user, id, version));
});
