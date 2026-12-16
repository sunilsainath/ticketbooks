import { z } from "zod";
import { authRoute, parseBody, ok } from "@/lib/api";
import { rollback } from "@/lib/releases/service";

export const POST = authRoute(async (req, user, ctx: { params: Promise<{ id: string }> }) => {
  const { notes } = await parseBody(req, z.object({ notes: z.string().trim().max(2000).optional() }));
  return ok(await rollback(user, (await ctx.params).id, notes));
});
