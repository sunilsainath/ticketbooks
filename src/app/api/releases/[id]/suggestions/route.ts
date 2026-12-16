import { authRoute, ok } from "@/lib/api";
import { suggestTickets } from "@/lib/releases/insights";

/** Tickets with commits on the QA/PROD branch since the last PROD release that are in no release yet. */
export const GET = authRoute(async (_req, user, ctx: { params: Promise<{ id: string }> }) => ok(await suggestTickets(user, (await ctx.params).id)));
