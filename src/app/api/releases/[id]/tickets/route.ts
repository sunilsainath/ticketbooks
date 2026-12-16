import { authRoute, parseBody, ok } from "@/lib/api";
import { badRequest } from "@/lib/errors";
import { addTickets, removeTickets, ticketKeysSchema } from "@/lib/releases/service";

type Ctx = { params: Promise<{ id: string }> };

export const POST = authRoute(async (req, user, ctx: Ctx) => ok(await addTickets(user, (await ctx.params).id, (await parseBody(req, ticketKeysSchema)).ticketKeys)));

/** Keys come in the JSON body, or as ?ticketKeys=A-1,A-2 (the MCP bridge sends DELETE arguments in the query). */
export const DELETE = authRoute(async (req, user, ctx: Ctx) => {
  const q = new URL(req.url).searchParams.get("ticketKeys");
  const keys = q ? q.split(",").map((k) => k.trim()).filter(Boolean) : (await parseBody(req, ticketKeysSchema)).ticketKeys;
  if (!keys.length) throw badRequest("ticketKeys is required");
  return ok(await removeTickets(user, (await ctx.params).id, keys));
});
