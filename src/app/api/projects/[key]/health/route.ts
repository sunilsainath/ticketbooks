import { authRoute, ok } from "@/lib/api";
import { projectHealth } from "@/lib/releases/insights";

export const GET = authRoute(async (_req, user, ctx: { params: Promise<{ key: string }> }) => ok(await projectHealth(user, (await ctx.params).key)));
