import { authRoute, parseBody, ok } from "@/lib/api";
import { rolePermissionsSchema, updateRolePermissions } from "@/lib/roles";

/** Replace a role's permissions (super admin only). */
export const PATCH = authRoute(async (req, user, ctx: { params: Promise<{ id: string }> }) =>
  ok(await updateRolePermissions(user, (await ctx.params).id, (await parseBody(req, rolePermissionsSchema)).permissions)));
