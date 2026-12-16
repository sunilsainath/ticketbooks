import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import type { SessionUser } from "@/lib/rbac";
import { createTicket } from "@/lib/tickets/service";
import * as rel from "@/lib/releases/service";
import { projectHealth, releaseCalendar, releaseReport } from "@/lib/releases/insights";
import { notesToText } from "@/lib/releases/notifications";

/** Reports, health, calendar and PROD notifications against the real database, with scratch data removed afterwards. */
const db = new PrismaClient();
const stamp = String(Date.now()).slice(-7);
const DAY = 86400000;
let admin: SessionUser, nobody: SessionUser, userA: string, userB: string, userC: string, projectId = "", projectKey = "", typeId = "", bugId = "", doneId = "";
const ids: string[] = [];

const actor = (id: string, permissions: string[]): SessionUser => ({
  id, email: `${id}@t.io`, firstName: "T", lastName: "U", avatarUrl: null, jobTitle: null, timeZone: null, phone: null,
  status: "ACTIVE", teamId: null, teamName: null, managedTeamIds: [], roleId: "r", roleName: "x", permissions, prefs: {},
});
const mk = async (n: string, roleId: string) => { const u = await db.user.create({ data: { firstName: "T", lastName: n, email: `rh-${n}-${stamp}@t.io`, passwordHash: "x", roleId, status: "ACTIVE" } }); ids.push(u.id); return u.id; };
const done = async (type = typeId, extra: object = {}) => { const t = await createTicket(admin, { projectId, typeId: type, title: "Scratch" }); await db.ticket.update({ where: { id: t.id }, data: { statusId: doneId, ...extra } }); return t; };

beforeAll(async () => {
  const role = await db.role.findUniqueOrThrow({ where: { name: "Employee" } });
  const [a, b, c, n] = await Promise.all([mk("a", role.id), mk("b", role.id), mk("c", role.id), mk("nobody", role.id)]);
  userA = a; userB = b; userC = c;
  admin = actor(await mk("admin", role.id), ["*"]);
  nobody = actor(n, []);
  projectKey = `RH${stamp}`;
  projectId = (await db.project.create({ data: { key: projectKey, name: "Reports scratch" } })).id;
  typeId = (await db.ticketType.findFirstOrThrow({ where: { isSubtask: false, name: { not: "Bug" } } })).id;
  bugId = (await db.ticketType.findFirstOrThrow({ where: { name: "Bug" } })).id;
  doneId = (await db.status.findFirstOrThrow({ where: { category: "DONE" } })).id;
});
afterAll(async () => {
  await db.release.deleteMany({ where: { projectId } });
  await db.ticket.deleteMany({ where: { projectId } });
  await db.project.deleteMany({ where: { id: projectId } });
  await db.emailEvent.deleteMany({ where: { recipients: { contains: stamp } } });
  await db.auditLog.deleteMany({ where: { userId: { in: ids } } });
  await db.notification.deleteMany({ where: { OR: [{ userId: { in: ids } }, { actorId: { in: ids } }] } });
  await db.user.deleteMany({ where: { id: { in: ids } } });
  await db.$disconnect();
});

describe("PROD deploy notifications", () => {
  it("one notification and email per involved user, listing only their tickets, none for others", async () => {
    const t1 = await done(typeId, { assigneeId: userA });
    const t2 = await done(typeId, { assigneeId: userB });
    const t3 = await done();
    await db.ticketWatcher.createMany({ data: [{ ticketId: t1.id, userId: userB }, { ticketId: t3.id, userId: userB }] });
    const r = await rel.createRelease(admin, projectKey, { version: "1.0.0" });
    await rel.addTickets(admin, r.id, [t1.key, t2.key, t3.key]);
    await rel.signOff(admin, r.id, true);
    await rel.recordDeployment(admin, await rel.findRelease(r.id), { environment: "PROD", status: "SUCCESS" }, false);

    const notes = await db.notification.findMany({ where: { type: "RELEASE_SHIPPED", userId: { in: [userA, userB, userC, admin.id] } } });
    expect(notes.map((n) => n.userId).sort()).toEqual([userA, userB].sort()); // admin (actor/reporter) and C get nothing
    const a = notes.find((n) => n.userId === userA)!, b = notes.find((n) => n.userId === userB)!;
    expect(a.body).toBe(`${t1.key} shipped in 1.0.0`);
    expect(b.body).toContain(t1.key); expect(b.body).toContain(t2.key); expect(b.body).toContain(t3.key);
    expect(a.body).not.toContain(t2.key);
    await new Promise((res) => setTimeout(res, 300));
    const mails = await db.emailEvent.findMany({ where: { templateKey: "release_shipped", recipients: { contains: stamp } } });
    expect(mails).toHaveLength(2);

    // a second PROD deployment record does not notify again
    await rel.recordDeployment(admin, await rel.findRelease(r.id), { environment: "PROD", status: "SUCCESS" }, false);
    expect(await db.notification.count({ where: { type: "RELEASE_SHIPPED", userId: { in: [userA, userB] } } })).toBe(2);
  });

  it("emails release notes to project members as escaped plain text", async () => {
    await db.projectMember.create({ data: { projectId, userId: userC } });
    const r = await db.release.findFirstOrThrow({ where: { projectId, version: "1.0.0" } });
    await rel.updateRelease(admin, r.id, { notes: "## Features\n- **Fast** <script>alert(1)</script> login\n" });
    expect(await rel.emailNotes(admin, r.id)).toEqual({ sent: 1 });
    await expect(rel.emailNotes(nobody, r.id)).rejects.toThrow();
    const open = await rel.createRelease(admin, projectKey, { version: "1.1.0" });
    await expect(rel.emailNotes(admin, open.id)).rejects.toThrow(/PROD/);
    await new Promise((res) => setTimeout(res, 300));
    const mail = await db.emailEvent.findFirstOrThrow({ where: { templateKey: "release_notes", recipients: { contains: stamp } } });
    expect(mail.body).not.toContain("<script>");
    expect(mail.body).toContain("Fast");
    expect(notesToText("## Features\n- **a** b\n\n\n\ntext")).toBe("Features\n- a b\n\ntext");
  });
});

describe("release report", () => {
  it("counts by type, late scope, median cycle time, escaped defects, scoped for others", async () => {
    const r = await rel.createRelease(admin, projectKey, { version: "2.0.0", plannedDate: new Date(Date.now() - 2 * DAY).toISOString() });
    const t1 = await done(typeId, { createdAt: new Date(Date.now() - 10 * DAY) });
    const t2 = await done(bugId, { createdAt: new Date(Date.now() - 20 * DAY) });
    await rel.addTickets(admin, r.id, [t1.key, t2.key]);
    await db.releaseTicket.update({ where: { releaseId_ticketId: { releaseId: r.id, ticketId: t1.id } }, data: { addedAt: new Date(Date.now() - 3 * DAY) } });
    await rel.signOff(admin, r.id, true);
    await rel.recordDeployment(admin, await rel.findRelease(r.id), { environment: "PROD", status: "SUCCESS" }, false);
    const esc = await done(bugId);
    await db.ticket.update({ where: { id: esc.id }, data: { foundInReleaseId: r.id } });

    const rep = await releaseReport(admin, projectKey);
    const row = rep.releases.find((x) => x.version === "2.0.0")!;
    expect(rep.aggregate).toBe(true);
    expect(row.ticketCount).toBe(2);
    expect(Object.values(row.byType).reduce((s, n) => s + n, 0)).toBe(2);
    expect(row.byType.Bug).toBe(1);
    expect(row.scopeAdded).toBe(1);
    expect(row.cycleTimeDays).toBeCloseTo(15, 0);
    expect(row.escapedDefects).toBe(1);
    const other = await releaseReport(nobody, projectKey);
    expect(other.aggregate).toBe(false);
    expect(other.releases.find((x) => x.version === "2.0.0")).toMatchObject({ ticketCount: 0, escapedDefects: 0, cycleTimeDays: null });
  });
});

describe("project health", () => {
  it("summarises prod, open release, overdue, SLA, bugs by component, pending migration", async () => {
    const comp = await db.component.create({ data: { projectId, name: "Checkout" } });
    const todo = await db.status.findFirstOrThrow({ where: { category: "TODO" } });
    const bug = await createTicket(admin, { projectId, typeId: bugId, title: "Open bug" });
    await db.ticket.update({ where: { id: bug.id }, data: { statusId: todo.id, componentId: comp.id, dueDate: new Date(Date.now() - DAY), slaFlaggedAt: new Date() } });
    const m = await rel.createRelease(admin, projectKey, { version: "3.0.0", hasMigration: true });
    const t = await done();
    await rel.addTickets(admin, m.id, [t.key]);
    await rel.signOff(admin, m.id, true);
    await rel.recordDeployment(admin, await rel.findRelease(m.id), { environment: "PROD", status: "SUCCESS" }, false);
    await rel.createRelease(admin, projectKey, { version: "3.1.0" });

    const h = await projectHealth(admin, projectKey);
    expect(h.latestProd).toMatchObject({ version: "3.0.0", daysAgo: 0 });
    expect(h.openRelease).toMatchObject({ version: "1.1.0", ready: false }) // the lowest open version is next to ship;
    expect(h.overdue).toBe(1);
    expect(h.slaBreaches).toBe(1);
    expect(h.openBugsByComponent).toEqual([{ component: "Checkout", count: 1 }]);
    expect(h.migrationPending).toEqual(["3.0.0"]);
    expect(h.testPlan).toBeNull();
    expect((await projectHealth(nobody, projectKey)).overdue).toBe(0);
  });
});

describe("calendar", () => {
  it("lists open releases and dated ones in the window, filterable by project", async () => {
    const planned = await rel.createRelease(admin, projectKey, { version: "9.0.0", plannedDate: new Date(Date.now() + 5 * DAY).toISOString() });
    const cal = await releaseCalendar(admin, { project: projectKey, from: new Date(Date.now() - DAY), to: new Date(Date.now() + 30 * DAY) });
    expect(cal.releases.map((r) => r.version)).toContain("9.0.0");
    expect(cal.upcoming.map((r) => r.id)).toContain(planned.id);
    expect(cal.upcoming.every((r) => r.projectKey === projectKey)).toBe(true);
    const far = await releaseCalendar(admin, { project: projectKey, from: new Date(Date.now() + 400 * DAY), to: new Date(Date.now() + 430 * DAY) });
    expect(far.releases).toHaveLength(0);
    expect(far.upcoming.length).toBeGreaterThan(0);
  });
});
