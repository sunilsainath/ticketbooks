import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { createTicket, updateTicket } from "@/lib/tickets/service";
import type { SessionUser } from "@/lib/rbac";

const db = new PrismaClient();
const stamp = String(Date.now()).slice(-7);
let admin: SessionUser, userId = "", a = "", b = "", typeId = "", sprintA = "", sprintB = "";

beforeAll(async () => {
  const role = await db.role.findUniqueOrThrow({ where: { name: "Employee" } });
  userId = (await db.user.create({ data: { firstName: "T", lastName: "sp", email: `sp-${stamp}@t.io`, passwordHash: "x", roleId: role.id, status: "ACTIVE" } })).id;
  admin = { id: userId, email: "x@t.io", firstName: "T", lastName: "U", avatarUrl: null, jobTitle: null, timeZone: null, phone: null, status: "ACTIVE", teamId: null, teamName: null, managedTeamIds: [], roleId: "r", roleName: "x", permissions: ["*"], prefs: {} };
  a = (await db.project.create({ data: { key: `SA${stamp}`, name: "Sprint A" } })).id;
  b = (await db.project.create({ data: { key: `SB${stamp}`, name: "Sprint B" } })).id;
  sprintA = (await db.sprint.create({ data: { name: "A1", state: "ACTIVE", projectId: a } })).id;
  sprintB = (await db.sprint.create({ data: { name: "B1", state: "ACTIVE", projectId: b } })).id;
  typeId = (await db.ticketType.findFirstOrThrow({ where: { name: { not: "Sub-task" } } })).id;
});
afterAll(async () => {
  await db.ticketHistory.deleteMany({ where: { ticket: { projectId: { in: [a, b] } } } });
  await db.ticket.deleteMany({ where: { projectId: { in: [a, b] } } });
  await db.project.deleteMany({ where: { id: { in: [a, b] } } });
  await db.auditLog.deleteMany({ where: { userId } });
  await db.user.delete({ where: { id: userId } });
  await db.$disconnect();
});

describe("sprints stay inside their project", () => {
  it("refuses another project's sprint on create and on update, accepts its own", async () => {
    await expect(createTicket(admin, { projectId: a, typeId, title: "Wrong sprint", sprintId: sprintB })).rejects.toMatchObject({ status: 400 });
    const t = await createTicket(admin, { projectId: a, typeId, title: "Right sprint", sprintId: sprintA });
    await expect(updateTicket(admin, t.key, { sprintId: sprintB })).rejects.toMatchObject({ status: 400 });
    const back = await updateTicket(admin, t.key, { sprintId: null });
    expect(back.sprintId).toBeNull();
  });
});
