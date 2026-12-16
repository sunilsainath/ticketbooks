import { authRoute, ok } from "@/lib/api";
import { emailNotes } from "@/lib/releases/service";

export const POST = authRoute(async (_req, user, ctx: { params: Promise<{ id: string }> }) => ok(await emailNotes(user, (await ctx.params).id)));
