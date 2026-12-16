import { authRoute, parseBody, ok } from "@/lib/api";
import { movePage, movePageSchema } from "@/lib/wiki/service";

type Ctx = { params: Promise<{ id: string }> };

export const POST = authRoute(async (req, user, ctx: Ctx) => ok(await movePage(user, (await ctx.params).id, (await parseBody(req, movePageSchema)).parentId)));
