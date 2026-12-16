import { authRoute, parseBody, ok } from "@/lib/api";
import { badRequest } from "@/lib/errors";
import { createPage, createPageSchema, listPages } from "@/lib/wiki/service";

export const GET = authRoute(async (req, user) => {
  const space = new URL(req.url).searchParams.get("space");
  if (!space) throw badRequest("space is required: a project key or org");
  return ok(await listPages(user, space));
});
export const POST = authRoute(async (req, user) => ok(await createPage(user, await parseBody(req, createPageSchema)), { status: 201 }));
