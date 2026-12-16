import { authRoute, ok } from "@/lib/api";
import { signOff } from "@/lib/releases/service";

type Ctx = { params: Promise<{ id: string }> };

export const POST = authRoute(async (_req, user, ctx: Ctx) => ok(await signOff(user, (await ctx.params).id, true)));
export const DELETE = authRoute(async (_req, user, ctx: Ctx) => ok(await signOff(user, (await ctx.params).id, false)));
