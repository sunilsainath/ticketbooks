import { z } from "zod";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { badRequest, conflict, forbidden, notFound } from "@/lib/errors";
import { audit, recordHistory } from "@/lib/history";
import { can, ticketScopeFor, type SessionUser } from "@/lib/rbac";

/** Components (modules) are managed like tags: by project.manage. */
export const canManageComponents = (u: SessionUser) => can(u, "project.manage");

export const componentSchema = z.object({
  name: z.string().trim().min(1).max(60),
  description: z.string().trim().max(500).nullish(),
  wikiPageId: z.string().nullish(),
});
export const componentPatchSchema = componentSchema.partial();

/** Rejects a component id that doesn't exist or belongs to another project. */
export async function assertComponentForProject(projectId: string, componentId: string) {
  const c = await db.component.findFirst({ where: { id: componentId, projectId } });
  if (!c) throw badRequest("Component not found in this project");
  return c;
}

async function assertWikiPage(projectId: string, wikiPageId: string | null | undefined) {
  if (!wikiPageId) return;
  const p = await db.wikiPage.findFirst({ where: { id: wikiPageId, projectId, deletedAt: null }, select: { id: true } });
  if (!p) throw badRequest("Wiki page not found in this project's wiki");
}

async function projectOr404(key: string) {
  const p = await db.project.findUnique({ where: { key: key.toUpperCase() } });
  if (!p) throw notFound("Project not found");
  return p;
}
const need = (u: SessionUser) => { if (!canManageComponents(u)) throw forbidden("You need the project.manage permission"); };
const dupMessage = (name: string) => conflict(`A component named "${name}" already exists in this project`);

/** A project's components with open-ticket and open-bug counts (only tickets the viewer can see). */
export async function listComponents(actor: SessionUser, projectKey: string) {
  const project = await projectOr404(projectKey);
  const comps = await db.component.findMany({ where: { projectId: project.id }, orderBy: { name: "asc" }, include: { wikiPage: { select: { id: true, slug: true, title: true, deletedAt: true } } } });
  const open = { deletedAt: null, projectId: project.id, status: { category: { not: "DONE" } }, ...ticketScopeFor(actor) };
  const [openRows, bugRows] = await Promise.all([
    db.ticket.groupBy({ by: ["componentId"], where: { ...open, componentId: { not: null } }, _count: true }),
    db.ticket.groupBy({ by: ["componentId"], where: { ...open, componentId: { not: null }, type: { name: { contains: "bug", mode: "insensitive" } } }, _count: true }),
  ]);
  const n = (rows: typeof openRows, id: string) => rows.find((r) => r.componentId === id)?._count ?? 0;
  return {
    components: comps.map((c) => ({
      id: c.id, name: c.name, description: c.description, wikiPageId: c.wikiPageId,
      wikiPage: c.wikiPage && !c.wikiPage.deletedAt ? { id: c.wikiPage.id, slug: c.wikiPage.slug, title: c.wikiPage.title, space: project.key } : null,
      openTickets: n(openRows, c.id), openBugs: n(bugRows, c.id),
    })),
    canManage: canManageComponents(actor),
  };
}

export async function createComponent(actor: SessionUser, projectKey: string, input: z.infer<typeof componentSchema>) {
  need(actor);
  const project = await projectOr404(projectKey);
  await assertWikiPage(project.id, input.wikiPageId);
  try {
    const c = await db.component.create({ data: { projectId: project.id, name: input.name, description: input.description || null, wikiPageId: input.wikiPageId || null } });
    await audit({ userId: actor.id, action: "COMPONENT_CREATED", entityType: "Component", entityId: c.id, metadata: { project: project.key, name: c.name } });
    return c;
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw dupMessage(input.name);
    throw e;
  }
}

export async function updateComponent(actor: SessionUser, id: string, patch: z.infer<typeof componentPatchSchema>) {
  need(actor);
  const c = await db.component.findUnique({ where: { id } });
  if (!c) throw notFound("Component not found");
  if (patch.wikiPageId !== undefined) await assertWikiPage(c.projectId, patch.wikiPageId);
  try {
    const u = await db.component.update({ where: { id }, data: {
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.description !== undefined ? { description: patch.description || null } : {}),
      ...(patch.wikiPageId !== undefined ? { wikiPageId: patch.wikiPageId || null } : {}),
    } });
    await audit({ userId: actor.id, action: "COMPONENT_UPDATED", entityType: "Component", entityId: id, metadata: { name: u.name, fields: Object.keys(patch) } });
    return u;
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw dupMessage(patch.name ?? c.name);
    throw e;
  }
}

/** Tickets keep existing; they just lose the component, and each one gets a history row saying so. */
export async function deleteComponent(actor: SessionUser, id: string) {
  need(actor);
  const c = await db.component.findUnique({ where: { id } });
  if (!c) throw notFound("Component not found");
  const tickets = await db.ticket.findMany({ where: { componentId: id }, select: { id: true } });
  await Promise.all(tickets.map((t) => recordHistory(db, { ticketId: t.id, userId: actor.id, field: "component", oldValue: c.name, newValue: "None", message: "Component deleted" })));
  await db.component.delete({ where: { id } });
  await audit({ userId: actor.id, action: "COMPONENT_DELETED", entityType: "Component", entityId: id, metadata: { name: c.name, tickets: tickets.length } });
}
