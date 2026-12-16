import { z } from "zod";
import { db } from "@/lib/db";
import { audit } from "@/lib/history";
import { badRequest, conflict, forbidden, notFound } from "@/lib/errors";
import { can, PERMISSION_CATALOG, type SessionUser } from "@/lib/rbac";

export const rolePermissionsSchema = z.object({ permissions: z.array(z.string().max(60)).max(100) });

const KNOWN = new Set(PERMISSION_CATALOG.map((p) => p.key));
const permsOf = (v: unknown): string[] => (Array.isArray(v) ? (v as string[]) : []);

/**
 * Replaces a role's permissions. Super admins only: anyone who could edit roles could grant themselves anything.
 * The last role in use that holds "*" can't lose it, or nobody could edit roles again.
 */
export async function updateRolePermissions(actor: SessionUser, roleId: string, permissions: string[]) {
  if (!can(actor, "*")) throw forbidden("Only a super admin can change role permissions");
  const role = await db.role.findUnique({ where: { id: roleId } });
  if (!role) throw notFound("Role not found");
  const before = permsOf(role.permissions);
  // keys a role already holds outside the catalog (old seeds, e.g. dashboard.view) may stay; new ones must be known
  const unknown = permissions.filter((p) => !KNOWN.has(p) && !before.includes(p));
  if (unknown.length) throw badRequest(`Unknown permission: ${unknown.join(", ")}`);
  const next = [...new Set(permissions)].sort();
  if (before.includes("*") && !next.includes("*")) {
    const others = (await db.role.findMany({ where: { id: { not: roleId } }, select: { permissions: true, _count: { select: { users: true } } } }))
      .filter((r) => permsOf(r.permissions).includes("*") && r._count.users > 0);
    if (!others.length) throw conflict("This is the only super admin role in use. Give another role All permissions first.");
  }
  const updated = await db.role.update({ where: { id: roleId }, data: { permissions: next } });
  await audit({
    userId: actor.id, action: "ROLE_PERMISSIONS_UPDATED", entityType: "Role", entityId: roleId,
    metadata: { role: role.name, added: next.filter((p) => !before.includes(p)), removed: before.filter((p) => !next.includes(p)) },
  });
  // ponytail: sessions cache permissions for 5s (lib/auth/session), so signed-in users pick the change up within seconds
  return { role: { id: updated.id, name: updated.name, permissions: next } };
}
