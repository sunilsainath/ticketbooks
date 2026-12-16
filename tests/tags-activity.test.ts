import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import type { SessionUser } from "@/lib/rbac";
import { createTicket, updateTicket } from "@/lib/tickets/service";
import { createCase, updateCase } from "@/lib/testcases/service";
import { labelChangeMessage } from "@/lib/tickets/labels";

/** Integration tests against the real database, using scratch data removed afterwards. */
const db = new PrismaClient();
const stamp = String(Date.now()).slice(-7);
let projectId = "";
let otherProjectId = "";
let typeId = "";
let admin: SessionUser;
const ids: Record<string, string> = {};

const actor = (id: string, permissions: string[]): SessionUser => ({
  id, email: `${id}@t.io`, firstName: "T", lastName: "U", avatarUrl: null, jobTitle: null, timeZone: null, phone: null,
  status: "ACTIVE", teamId: null, teamName: null, managedTeamIds: [], roleId: "r", roleName: "x", permissions, prefs: {},
});
const history = (ticketId: string, field: string) => db.ticketHistory.findMany({ where: { ticketId, field }, orderBy: { createdAt: "asc" } });

beforeAll(async () => {
  const role = await db.role.findUniqueOrThrow({ where: { name: "Employee" } });
  const u = await db.user.create({ data: { firstName: "T", lastName: "tags", email: `tags-${stamp}@t.io`, passwordHash: "x", roleId: role.id, status: "ACTIVE" } });
  admin = actor(u.id, ["*"]);
  const [p, o] = await Promise.all([
    db.project.create({ data: { key: `TG${stamp}`, name: "Tags scratch" } }),
    db.project.create({ data: { key: `TO${stamp}`, name: "Other scratch" } }),
  ]);
  projectId = p.id; otherProjectId = o.id;
  typeId = (await db.ticketType.findFirstOrThrow({ where: { isSubtask: false } })).id;
  const mk = (name: string, pid: string) => db.label.create({ data: { name: `${name}-${stamp}`, projectId: pid } });
  ids.ui = (await mk("ui", projectId)).id;
  ids.api = (await mk("api", projectId)).id;
  ids.foreign = (await mk("foreign", otherProjectId)).id;
});

afterAll(async () => {
  await db.testCase.deleteMany({ where: { projectId } });
  await db.ticket.deleteMany({ where: { projectId: { in: [projectId, otherProjectId] }, parentId: { not: null } } });
  await db.ticket.deleteMany({ where: { projectId: { in: [projectId, otherProjectId] } } });
  await db.label.deleteMany({ where: { projectId: { in: [projectId, otherProjectId] } } });
  await db.testCounter.deleteMany({ where: { projectId } });
  await db.project.deleteMany({ where: { id: { in: [projectId, otherProjectId] } } });
  await db.auditLog.deleteMany({ where: { userId: admin.id } });
  await db.notification.deleteMany({ where: { OR: [{ userId: admin.id }, { actorId: admin.id }] } });
  await db.user.delete({ where: { id: admin.id } });
  await db.$disconnect();
});

describe("labelChangeMessage", () => {
  it("names what was added and removed, or null when nothing changed", () => {
    expect(labelChangeMessage(["a", "b"], ["b", "c"])).toBe("added c; removed a");
    expect(labelChangeMessage([], ["x"])).toBe("added x");
    expect(labelChangeMessage(["x"], [])).toBe("removed x");
    expect(labelChangeMessage(["a", "b"], ["b", "a"])).toBeNull();
  });
});

describe("tags on tickets", () => {
  it("records added and removed tags, and nothing for a no-op save", async () => {
    const t = await createTicket(admin, { projectId, typeId, title: "Tag me", labelIds: [ids.ui] });
    await updateTicket(admin, t.key, { labelIds: [ids.api] });
    await updateTicket(admin, t.key, { labelIds: [ids.api] });
    const rows = await history(t.id, "labels");
    expect(rows).toHaveLength(1);
    expect(rows[0].message).toBe(`added api-${stamp}; removed ui-${stamp}`);
    expect(rows[0].userId).toBe(admin.id);
  });

  it("rejects tags from another project and unknown ids, before changing anything", async () => {
    const t = await createTicket(admin, { projectId, typeId, title: "Guarded" });
    await expect(updateTicket(admin, t.key, { title: "Changed title", labelIds: [ids.foreign] })).rejects.toThrow(/another project/);
    await expect(updateTicket(admin, t.key, { labelIds: ["nope"] })).rejects.toThrow(/another project/);
    expect((await db.ticket.findUniqueOrThrow({ where: { id: t.id } })).title).toBe("Guarded");
    await expect(createTicket(admin, { projectId, typeId, title: "Bad create", labelIds: [ids.foreign] })).rejects.toThrow(/another project/);
  });
});

describe("tickets tagged across projects before the check", () => {
  it("can still add and remove tags while keeping the old one", async () => {
    const t = await createTicket(admin, { projectId, typeId, title: "Legacy tags" });
    await db.ticketLabel.create({ data: { ticketId: t.id, labelId: ids.foreign } });
    await updateTicket(admin, t.key, { labelIds: [ids.foreign, ids.ui] });
    const now = await db.ticketLabel.findMany({ where: { ticketId: t.id } });
    expect(now.map((l) => l.labelId).sort()).toEqual([ids.foreign, ids.ui].sort());
  });
});

describe("activity on related work items", () => {
  it("shows a new sub-task on the parent", async () => {
    const parent = await createTicket(admin, { projectId, typeId, title: "Parent" });
    const child = await createTicket(admin, { projectId, typeId, title: "Child work", parentId: parent.id });
    const rows = await history(parent.id, "subtask");
    expect(rows).toHaveLength(1);
    expect(rows[0].newValue).toBe(child.key);
    expect(rows[0].userId).toBe(admin.id);
  });

  it("shows test case links and unlinks on the ticket", async () => {
    const t = await createTicket(admin, { projectId, typeId, title: "Tested" });
    const c = await createCase(admin, { projectId, title: "Case", steps: [{ action: "a", expected: "b" }], ticketKeys: [t.key] });
    await updateCase(admin, c.key, { ticketKeys: [] });
    const rows = await history(t.id, "test case");
    expect(rows.map((r) => [r.oldValue, r.newValue])).toEqual([[null, c.key], [c.key, null]]);
  });
});
