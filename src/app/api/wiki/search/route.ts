import { authRoute, ok } from "@/lib/api";
import { searchPages } from "@/lib/wiki/service";

export const GET = authRoute(async (req, user) => ok(await searchPages(user, new URL(req.url).searchParams.get("q") ?? "")));
