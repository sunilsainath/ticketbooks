import { authRoute, ok } from "@/lib/api";
import { commitsOfTicket } from "@/lib/releases/insights";

/** Commits and pull requests that mention this ticket (from the GitHub webhook). */
export const GET = authRoute(async (_req, user, ctx: { params: Promise<{ key: string }> }) => ok(await commitsOfTicket(user, (await ctx.params).key)));
