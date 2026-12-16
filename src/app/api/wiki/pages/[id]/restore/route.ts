import { authRoute, parseBody, ok } from "@/lib/api";
import { restoreSchema, restoreVersion } from "@/lib/wiki/service";

type Ctx = { params: Promise<{ id: string }> };

export const POST = authRoute(async (req, user, ctx: Ctx) => ok(await restoreVersion(user, (await ctx.params).id, await parseBody(req, restoreSchema))));
