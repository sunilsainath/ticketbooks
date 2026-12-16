import { authRoute, ok } from "@/lib/api";
import { listSpaces } from "@/lib/wiki/service";

export const GET = authRoute(async (_req, user) => ok(await listSpaces(user)));
