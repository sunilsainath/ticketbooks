import { z } from "zod";
import { db } from "@/lib/db";
import { notFound } from "@/lib/errors";
import { redactLinkHistory } from "@/lib/tickets/links";
import { ticketScopeFor, type SessionUser } from "@/lib/rbac";

export const activityQuerySchema = z.object({
  cursor: z.string().optional(),
  userId: z.string().optional(),
  field: z.string().max(40).optional(),
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

/** Activity of every ticket in a project the viewer can see, newest first. Cursor = id of the last row seen. */
export async function projectActivity(actor: SessionUser, projectKey: string, q: z.infer<typeof activityQuerySchema>) {
  const project = await db.project.findUnique({ where: { key: projectKey.toUpperCase() }, select: { id: true, key: true, name: true } });
  if (!project) throw notFound("Project not found");
  const limit = q.limit ?? 30;
  const rows = await db.ticketHistory.findMany({
    where: {
      ticket: { projectId: project.id, deletedAt: null, ...ticketScopeFor(actor) },
      ...(q.userId ? { userId: q.userId } : {}),
      ...(q.field ? { field: q.field } : {}),
      ...(q.from || q.to ? { createdAt: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lte: new Date(q.to) } : {}) } } : {}),
    },
    include: {
      user: { select: { id: true, firstName: true, lastName: true, avatarUrl: true } },
      ticket: { select: { key: true, title: true } },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
  });
  const page = rows.slice(0, limit);
  return { project, history: await redactLinkHistory(actor, page), nextCursor: rows.length > limit ? page[page.length - 1].id : null };
}
