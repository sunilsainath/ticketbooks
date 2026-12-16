import { authRoute, ok } from "@/lib/api";
import { releaseReport } from "@/lib/releases/insights";

export const GET = authRoute(async (_req, user, ctx: { params: Promise<{ key: string }> }) => ok(await releaseReport(user, (await ctx.params).key)));
