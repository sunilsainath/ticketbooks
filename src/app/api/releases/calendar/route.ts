import { z } from "zod";
import { authRoute, ok } from "@/lib/api";
import { releaseCalendar } from "@/lib/releases/insights";

const schema = z.object({ project: z.string().max(20).optional(), from: z.string().datetime({ offset: true }).optional(), to: z.string().datetime({ offset: true }).optional() });

/** Dated releases inside the window plus every open release, across projects. */
export const GET = authRoute(async (req, user) => {
  const q = schema.parse(Object.fromEntries(new URL(req.url).searchParams.entries()));
  return ok(await releaseCalendar(user, { project: q.project, from: q.from ? new Date(q.from) : undefined, to: q.to ? new Date(q.to) : undefined }));
});
