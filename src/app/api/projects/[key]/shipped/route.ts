import { authRoute, ok } from "@/lib/api";
import { shippedTickets } from "@/lib/releases/service";

/** "What's on prod": every ticket shipped in a RELEASED version, newest first. ?q= searches key and title. */
export const GET = authRoute(async (req, user, ctx: { params: Promise<{ key: string }> }) =>
  ok({ tickets: await shippedTickets(user, (await ctx.params).key, new URL(req.url).searchParams.get("q") ?? undefined) }));
