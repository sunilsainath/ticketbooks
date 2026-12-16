import { db } from "@/lib/db";
import { badRequest } from "@/lib/errors";
import { can, type SessionUser } from "@/lib/rbac";

/** "added ui, backend; removed old" or null when nothing changed. Pure: unit tested. */
export function labelChangeMessage(before: string[], after: string[]): string | null {
  const added = after.filter((n) => !before.includes(n));
  const removed = before.filter((n) => !after.includes(n));
  const parts = [added.length ? `added ${added.join(", ")}` : "", removed.length ? `removed ${removed.join(", ")}` : ""].filter(Boolean);
  return parts.length ? parts.join("; ") : null;
}

/** Labels a ticket in this project may carry: the project's own plus global ones. */
export function labelsForProject(projectId: string) {
  return db.label.findMany({ where: { OR: [{ projectId }, { projectId: null }] }, orderBy: { name: "asc" } });
}

/**
 * Rejects ids that don't exist or belong to another project. Returns the labels, de-duplicated.
 * `alreadyOn`: tags the ticket carries today stay allowed, so tickets tagged across projects
 * before this check existed can still be edited.
 */
export async function assertLabelsForProject(projectId: string, labelIds: string[], alreadyOn: string[] = []) {
  const ids = [...new Set(labelIds)];
  if (!ids.length) return [];
  const found = await db.label.findMany({ where: { id: { in: ids }, OR: [{ projectId }, { projectId: null }, { id: { in: alreadyOn } }] } });
  if (found.length !== ids.length) throw badRequest("One or more labels don't exist or belong to another project");
  return found;
}

/** Who may add tags to tickets, and so create a new tag while doing it. */
export const canTagTickets = (u: SessionUser) => can(u, "ticket.edit.team") || can(u, "ticket.edit.assigned");
/** Who may rename, recolor or delete tags. */
export const canManageLabels = (u: SessionUser) => can(u, "project.manage");
