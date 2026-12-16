import { z } from "zod";
import { db } from "@/lib/db";
import { authRoute, parseBody, ok } from "@/lib/api";
import { forbidden, notFound } from "@/lib/errors";
import { audit } from "@/lib/history";
import { forget } from "@/lib/cache";
import { canManageLabels, canTagTickets, labelsForProject } from "@/lib/tickets/labels";

type Ctx = { params: Promise<{ key: string }> };

async function projectOr404(key: string) {
  const project = await db.project.findUnique({ where: { key: key.toUpperCase() } });
  if (!project) throw notFound("Project not found");
  return project;
}

/** Tags available in this project (its own plus global), and what the caller may do with them. */
export const GET = authRoute(async (_req, user, ctx: Ctx) => {
  const project = await projectOr404((await ctx.params).key);
  return ok({ labels: await labelsForProject(project.id), canCreate: canTagTickets(user), canManage: canManageLabels(user) });
});

const createLabelSchema = z.object({
  name: z.string().trim().min(1).max(40),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
});

/** Create a project tag. A tag with the same name (any case) is returned instead of duplicated. */
export const POST = authRoute(async (req, user, ctx: Ctx) => {
  if (!canTagTickets(user)) throw forbidden();
  const project = await projectOr404((await ctx.params).key);
  const data = await parseBody(req, createLabelSchema);
  const existing = await db.label.findFirst({
    where: { name: { equals: data.name, mode: "insensitive" }, OR: [{ projectId: project.id }, { projectId: null }] },
  });
  if (existing) return ok(existing);
  const label = await db.label.create({ data: { name: data.name, color: data.color ?? "#6366f1", projectId: project.id } });
  forget("meta");
  await audit({ userId: user.id, action: "LABEL_CREATED", entityType: "Label", entityId: label.id, metadata: { name: label.name, project: project.key } });
  return ok(label, { status: 201 });
});
