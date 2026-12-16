import { authRoute, ok } from "@/lib/api";
import { markMigration } from "@/lib/releases/service";

export const POST = authRoute(async (_req, user, ctx: { params: Promise<{ id: string }> }) => ok(await markMigration(user, (await ctx.params).id)));
