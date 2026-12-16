import { authRoute, ok } from "@/lib/api";
import { publishReleaseNotes } from "@/lib/wiki/service";

type Ctx = { params: Promise<{ id: string }> };

/** Publish (or republish) the release notes as a wiki page. */
export const POST = authRoute(async (_req, user, ctx: Ctx) => ok(await publishReleaseNotes(user, (await ctx.params).id)));
