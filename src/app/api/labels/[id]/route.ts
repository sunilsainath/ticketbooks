import { z } from "zod";
import { db } from "@/lib/db";
import { authRoute, parseBody, ok } from "@/lib/api";
import { conflict, forbidden, notFound } from "@/lib/errors";
import { audit, recordHistory } from "@/lib/history";
import { forget } from "@/lib/cache";
import { canManageLabels } from "@/lib/tickets/labels";

type Ctx = { params: Promise<{ id: string }> };

const patchSchema = z.object({
  name: z.string().trim().min(1).max(40).optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
});

/** Rename or recolor a tag. */
export const PATCH = authRoute(async (req, user, ctx: Ctx) => {
  if (!canManageLabels(user)) throw forbidden();
  const { id } = await ctx.params;
  const data = await parseBody(req, patchSchema);
  const label = await db.label.findUnique({ where: { id } });
  if (!label) throw notFound("Tag not found");
  if (data.name && data.name.toLowerCase() !== label.name.toLowerCase()) {
    const clash = await db.label.findFirst({
      where: {
        id: { not: id }, name: { equals: data.name, mode: "insensitive" },
        // a project tag clashes with its project's tags and global ones; a global tag with every tag
        ...(label.projectId ? { OR: [{ projectId: label.projectId }, { projectId: null }] } : {}),
      },
    });
    if (clash) throw conflict(`A tag named "${clash.name}" already exists`);
  }
  const updated = await db.label.update({ where: { id }, data });
  forget("meta");
  await audit({ userId: user.id, action: "LABEL_UPDATED", entityType: "Label", entityId: id, metadata: { from: { name: label.name, color: label.color }, to: data } });
  return ok(updated);
});

/** Delete a tag. It comes off every ticket, and each ticket's activity says so. */
export const DELETE = authRoute(async (_req, user, ctx: Ctx) => {
  if (!canManageLabels(user)) throw forbidden();
  const { id } = await ctx.params;
  const label = await db.label.findUnique({ where: { id }, include: { tickets: { select: { ticketId: true } } } });
  if (!label) throw notFound("Tag not found");
  await db.label.delete({ where: { id } });
  for (const t of label.tickets) {
    await recordHistory(db, { ticketId: t.ticketId, userId: user.id, field: "labels", oldValue: label.name, newValue: null, message: `removed ${label.name} (tag deleted)` });
  }
  forget("meta");
  await audit({ userId: user.id, action: "LABEL_DELETED", entityType: "Label", entityId: id, metadata: { name: label.name, tickets: label.tickets.length } });
  return ok({ success: true, ticketsAffected: label.tickets.length });
});
