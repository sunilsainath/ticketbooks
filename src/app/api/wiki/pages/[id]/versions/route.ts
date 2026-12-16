import { authRoute, ok } from "@/lib/api";
import { listVersions } from "@/lib/wiki/service";

type Ctx = { params: Promise<{ id: string }> };

export const GET = authRoute(async (_req, user, ctx: Ctx) => ok(await listVersions(user, (await ctx.params).id)));
