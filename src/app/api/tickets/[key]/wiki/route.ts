import { authRoute, ok } from "@/lib/api";
import { pagesMentioning } from "@/lib/wiki/service";

type Ctx = { params: Promise<{ key: string }> };

/** Wiki pages that mention this ticket key. */
export const GET = authRoute(async (_req, user, ctx: Ctx) => ok(await pagesMentioning(user, (await ctx.params).key)));
