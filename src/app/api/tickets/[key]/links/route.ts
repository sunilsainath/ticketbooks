import { authRoute, parseBody, ok } from "@/lib/api";
import { addLink, linkSchema, removeLink } from "@/lib/tickets/links";

type Ctx = { params: Promise<{ key: string }> };

/** type is from this ticket's point of view: BLOCKS, BLOCKED_BY, RELATES, DUPLICATES, DUPLICATED_BY. */
export const POST = authRoute(async (req, user, ctx: Ctx) => ok(await addLink(user, (await ctx.params).key, await parseBody(req, linkSchema)), { status: 201 }));

export const DELETE = authRoute(async (req, user, ctx: Ctx) => ok(await removeLink(user, (await ctx.params).key, await parseBody(req, linkSchema))));
