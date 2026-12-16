import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import type { SessionUser } from "@/lib/rbac";
import { createTicket, updateTicket } from "@/lib/tickets/service";
import * as tc from "@/lib/testcases/service";
import * as rel from "@/lib/releases/service";

/** Integration tests against the real database, using scratch data removed afterwards. */
const db = new PrismaClient();
const stamp = String(Date.now()).slice(-7);
let projectId = "", projectKey = "", otherProjectId = "", typeId = "", doneId = "", todoId = "";
let admin: SessionUser, manager: SessionUser, approver: SessionUser, nobody: SessionUser;

const actor = (id: string, permissions: string[]): SessionUser => ({
  id, email: `${id}@t.io`, firstName: "T", lastName: "U", avatarUrl: null, jobTitle: null, timeZone: null, phone: null,
  status: "ACTIVE", teamId: null, teamName: null, managedTeamIds: [], roleId: "r", roleName: "x", permissions, prefs: {},
});
const history = (ticketId: string) => db.ticketHistory.findMany({ where: { ticketId, field: "release" }, orderBy: { createdAt: "asc" } });
const newTicket = async (done = true, pid = projectId) => {
  const t = await createTicket(admin, { projectId: pid, typeId, title: "Scratch work" });
  await db.ticket.update({ where: { id: t.id }, data: { statusId: done ? doneId : todoId } });
  return t;
};
const open = (r: { id: string }) => rel.findRelease(r.id);
const failing = async (r: { id: string }) => (await rel.checklistFor(await open(r), admin)).items.filter((i) => !i.ok).map((i) => i.id);
/** A release that passes every check except what a test breaks. */
const ready = async (version: string, extra: { hasMigration?: boolean } = {}) => {
  const r = await rel.createRelease(manager, projectKey, { version, ...extra });
  const t = await newTicket();
  await rel.addTickets(manager, r.id, [t.key]);
  await rel.signOff(approver, r.id, true);
  return { r, t };
};

beforeAll(async () => {
  const role = await db.role.findUniqueOrThrow({ where: { name: "Employee" } });
  const mk = (n: string) => db.user.create({ data: { firstName: "T", lastName: n, email: `rel-${n}-${stamp}@t.io`, passwordHash: "x", roleId: role.id, status: "ACTIVE" } });
  const [a, m, p, n] = await Promise.all([mk("admin"), mk("manager"), mk("approver"), mk("nobody")]);
  admin = actor(a.id, ["*"]);
  manager = actor(m.id, ["release.manage"]);
  approver = actor(p.id, ["release.deploy_prod"]);
  nobody = actor(n.id, []);
  projectKey = `RL${stamp}`;
  const [pr, other] = await Promise.all([
    db.project.create({ data: { key: projectKey, name: "Release scratch" } }),
    db.project.create({ data: { key: `RO${stamp}`, name: "Other scratch" } }),
  ]);
  projectId = pr.id; otherProjectId = other.id;
  typeId = (await db.ticketType.findFirstOrThrow({ where: { isSubtask: false } })).id;
  doneId = (await db.status.findFirstOrThrow({ where: { category: "DONE" } })).id;
  todoId = (await db.status.findFirstOrThrow({ where: { category: "TODO" } })).id;
});

afterAll(async () => {
  const pids = [projectId, otherProjectId];
  await db.release.deleteMany({ where: { projectId: { in: pids } } });
  await db.testCase.deleteMany({ where: { projectId } });
  await db.testPlan.deleteMany({ where: { projectId } });
  await db.ticket.deleteMany({ where: { projectId: { in: pids } } });
  await db.testCounter.deleteMany({ where: { projectId } });
  await db.project.deleteMany({ where: { id: { in: pids } } });
  const ids = [admin.id, manager.id, approver.id, nobody.id];
  await db.auditLog.deleteMany({ where: { userId: { in: ids } } });
  await db.notification.deleteMany({ where: { OR: [{ userId: { in: ids } }, { actorId: { in: ids } }] } });
  await db.user.deleteMany({ where: { id: { in: ids } } });
  await db.$disconnect();
});

describe("permissions", () => {
  it("needs release.manage to create, edit and manage tickets", async () => {
    await expect(rel.createRelease(nobody, projectKey, { version: "9.0.0" })).rejects.toMatchObject({ status: 403 });
    await expect(rel.createRelease(approver, projectKey, { version: "9.0.0" })).rejects.toMatchObject({ status: 403 });
    const r = await rel.createRelease(manager, projectKey, { version: "9.0.0" });
    await expect(rel.updateRelease(nobody, r.id, { name: "x" })).rejects.toMatchObject({ status: 403 });
    await expect(rel.addTickets(nobody, r.id, ["X-1"])).rejects.toMatchObject({ status: 403 });
    await expect(rel.deleteRelease(nobody, r.id)).rejects.toMatchObject({ status: 403 });
    await rel.deleteRelease(manager, r.id);
  });

  it("keeps sign-off, PROD, rollback and migration for release.deploy_prod", async () => {
    const { r } = await ready("9.1.0", { hasMigration: true });
    const row = await open(r);
    await expect(rel.signOff(manager, r.id, true)).rejects.toMatchObject({ status: 403 });
    await expect(rel.recordDeployment(manager, row, { environment: "PROD", status: "SUCCESS" }, false)).rejects.toMatchObject({ status: 403 });
    await expect(rel.rollback(manager, r.id)).rejects.toMatchObject({ status: 403 });
    await expect(rel.markMigration(manager, r.id)).rejects.toMatchObject({ status: 403 });
    await expect(rel.recordDeployment(approver, row, { environment: "QA", status: "SUCCESS" }, false)).rejects.toMatchObject({ status: 403 });
    await db.release.update({ where: { id: r.id }, data: { version: "0.0.1" } }); // keep it out of the order tests below
  });
});

describe("create and tickets", () => {
  it("keeps versions unique per project and strict semver", async () => {
    await rel.createRelease(manager, projectKey, { version: "1.0.0" });
    await expect(rel.createRelease(manager, projectKey, { version: "1.0.0" })).rejects.toMatchObject({ status: 409 });
    expect(rel.createReleaseSchema.safeParse({ version: "v1.0" }).success).toBe(false);
    expect(rel.createReleaseSchema.safeParse({ version: "1.0.1" }).success).toBe(true);
  });

  it("adds tickets once, only from its own project, and records activity", async () => {
    const r = await rel.createRelease(manager, projectKey, { version: "1.1.0" });
    const t = await newTicket();
    const foreign = await newTicket(true, otherProjectId);
    await expect(rel.addTickets(manager, r.id, [foreign.key])).rejects.toMatchObject({ status: 400 });
    await expect(rel.addTickets(manager, r.id, ["NOPE-1"])).rejects.toMatchObject({ status: 400 });
    await rel.addTickets(manager, r.id, [t.key]);
    const second = await rel.createRelease(manager, projectKey, { version: "1.2.0" });
    await expect(rel.addTickets(manager, second.id, [t.key])).rejects.toThrow(/already in release 1\.1\.0/);
    await rel.removeTickets(manager, r.id, [t.key]);
    await rel.addTickets(manager, second.id, [t.key]);
    const rows = await history(t.id);
    expect(rows.map((h) => h.message)).toEqual(["Added to release 1.1.0", "Removed from release 1.1.0", "Added to release 1.2.0"]);
    expect(rows.every((h) => h.userId === manager.id)).toBe(true);
    await rel.removeTickets(manager, second.id, [t.key]);
  });

  it("deletes only a planned release without deployments", async () => {
    const r = await rel.createRelease(manager, projectKey, { version: "1.3.0" });
    await rel.recordDeployment(manager, await open(r), { environment: "QA", status: "SUCCESS" }, false);
    expect((await open(r)).status).toBe("IN_QA");
    await expect(rel.deleteRelease(manager, r.id)).rejects.toMatchObject({ status: 409 });
  });
});

describe("the PROD gate blocks", () => {
  it("an open ticket, a missing sign-off, an empty release and a failing or unrun test plan", async () => {
    const r = await rel.createRelease(manager, projectKey, { version: "2.0.0" });
    expect(await failing(r)).toEqual(["tickets", "signoff"]); // empty + unsigned

    const open1 = await newTicket(false);
    await rel.addTickets(manager, r.id, [open1.key]);
    await rel.signOff(approver, r.id, true);
    expect(await failing(r)).toEqual(["tickets"]);
    await expect(rel.recordDeployment(approver, await open(r), { environment: "PROD", status: "SUCCESS" }, false)).rejects.toThrow(/Not ready for PROD.*not done/);

    await db.ticket.update({ where: { id: open1.id }, data: { statusId: doneId } });
    expect(await failing(r)).toEqual([]);

    // test plan: unrun point blocks, failed blocks, pass clears
    const plan = await tc.createPlan(admin, { projectId, name: "Gate plan" });
    const root = (await db.testSuite.findFirstOrThrow({ where: { planId: plan.id, parentId: null } })).id;
    const c = await tc.createCase(admin, { projectId, title: "Gate case works", steps: [{ action: "Do it", expected: "Done" }] });
    await tc.addPoints(admin, root, { testCaseKeys: [c.key] });
    await rel.updateRelease(manager, r.id, { testPlanId: plan.id });
    expect(await failing(r)).toEqual(["plan", "signoff"]); // linking the plan also asked for a new sign-off
    await rel.signOff(approver, r.id, true);
    expect(await failing(r)).toEqual(["plan"]);
    const point = await db.testPoint.findFirstOrThrow({ where: { suiteId: root } });
    await tc.recordResult(admin, { pointId: point.id, outcome: "FAIL" }, "MANUAL");
    expect(await failing(r)).toEqual(["plan"]);
    await expect(rel.recordDeployment(approver, await open(r), { environment: "PROD", status: "SUCCESS" }, false)).rejects.toMatchObject({ status: 409 });
    await tc.recordResult(admin, { pointId: point.id, outcome: "PASS" }, "MANUAL");
    expect(await failing(r)).toEqual([]);
    await expect(rel.updateRelease(manager, r.id, { testPlanId: "nope" })).rejects.toMatchObject({ status: 400 });
  });

  it("a sign-off goes stale when tickets change", async () => {
    const { r } = await ready("2.1.0");
    expect(await failing(r)).toEqual([]);
    const extra = await newTicket();
    await rel.addTickets(manager, r.id, [extra.key]);
    expect(await failing(r)).toEqual(["signoff"]);
  });
});

describe("PROD deployment", () => {
  it("releases the version, snapshots tickets, locks the list and logs on each ticket", async () => {
    const { r, t } = await ready("3.0.0", { hasMigration: true });
    await rel.recordDeployment(manager, await open(r), { environment: "QA", status: "SUCCESS", commitSha: "abc123" }, false);
    expect((await open(r)).status).toBe("READY"); // a QA deploy never lowers a ready release

    const d = await rel.recordDeployment(approver, await open(r), { environment: "PROD", status: "SUCCESS", commitSha: "def456" }, true);
    expect(d).toMatchObject({ source: "CI", deployedById: null, environment: "PROD" });
    const after = await open(r);
    expect(after.status).toBe("RELEASED");
    expect(after.releasedAt).toBeInstanceOf(Date);

    await db.ticket.update({ where: { id: t.id }, data: { title: "Renamed after release", statusId: todoId } });
    const snap = await db.releaseTicket.findFirstOrThrow({ where: { releaseId: r.id, ticketId: t.id } });
    expect(snap.shippedTitle).toBe("Scratch work");
    expect(snap.shippedStatus).not.toBe("");
    const shipped = await rel.shippedTickets(admin, projectKey, t.key.toLowerCase());
    expect(shipped).toMatchObject([{ key: t.key, title: "Scratch work", version: "3.0.0" }]);

    const extra = await newTicket();
    await expect(rel.addTickets(manager, r.id, [extra.key])).rejects.toMatchObject({ status: 409 });
    await expect(rel.removeTickets(manager, r.id, [t.key])).rejects.toMatchObject({ status: 409 });
    await expect(rel.updateRelease(manager, r.id, { hasMigration: false })).rejects.toMatchObject({ status: 409 });

    expect((await history(t.id)).map((h) => h.message)).toEqual(["Added to release 3.0.0", "Shipped to QA in 3.0.0", "Shipped to PROD in 3.0.0"]);

    // migration is pending until ticked by an approver
    expect((await rel.listReleases(admin, projectKey)).releases.find((x) => x.id === r.id)!.migrationPending).toBe(true);
    const done = await rel.markMigration(approver, r.id);
    expect(done.release).toMatchObject({ migrationPending: false, migrationRunById: approver.id });
    await expect(rel.markMigration(approver, r.id)).rejects.toMatchObject({ status: 409 });
    expect((await history(t.id)).at(-1)!.message).toBe("Migration for 3.0.0 run on PROD");
  });

  it("refuses a migration tick before PROD or when there is no migration", async () => {
    const { r } = await ready("3.0.1");
    await expect(rel.markMigration(approver, r.id)).rejects.toThrow(/no manual migration/);
    await db.release.update({ where: { id: r.id }, data: { hasMigration: true } });
    await expect(rel.markMigration(approver, r.id)).rejects.toThrow(/after the PROD deployment/);
    await db.release.update({ where: { id: r.id }, data: { version: "0.0.2" } });
  });

  it("enforces version order, with the hotfix exception", async () => {
    const { r: v5 } = await ready("5.0.0");
    await rel.recordDeployment(approver, await open(v5), { environment: "PROD", status: "SUCCESS" }, false);
    const { r: old } = await ready("4.9.0");
    await expect(rel.recordDeployment(approver, await open(old), { environment: "PROD", status: "SUCCESS" }, false)).rejects.toThrow(/not higher than the latest release 5\.0\.0/);
    expect(await failing(old)).toEqual(["order"]);
    // hotfix on the 5.0 line is fine, even with a newer 5.1.0 still unreleased
    const { r: fix } = await ready("5.0.1");
    await ready("5.1.0");
    await rel.recordDeployment(approver, await open(fix), { environment: "PROD", status: "SUCCESS" }, false);
    expect((await open(fix)).status).toBe("RELEASED");
    // once 5.1.0 is out, 5.0.2 is still a valid hotfix; 4.9.1 (no released 4.9 line) is not
    const { r: v51 } = await db.release.findFirstOrThrow({ where: { projectId, version: "5.1.0" } }).then((x) => ({ r: x }));
    await rel.recordDeployment(approver, await open(v51), { environment: "PROD", status: "SUCCESS" }, false);
    const { r: fix2 } = await ready("5.0.2");
    expect(await failing(fix2)).toEqual([]);
    const { r: nope } = await ready("4.9.1");
    expect(await failing(nope)).toEqual(["order"]);
  });

  it("records a failed PROD deployment without releasing", async () => {
    const { r } = await ready("6.0.0");
    await rel.recordDeployment(approver, await open(r), { environment: "PROD", status: "FAILED" }, false);
    expect((await open(r)).status).not.toBe("RELEASED");
  });
});

describe("rollback", () => {
  it("rolls back, logs on tickets, blocks a redeploy, and frees tickets for a newer version", async () => {
    const { r, t } = await ready("7.0.0");
    await expect(rel.rollback(approver, r.id)).rejects.toMatchObject({ status: 409 }); // not on PROD yet
    await rel.recordDeployment(approver, await open(r), { environment: "PROD", status: "SUCCESS" }, false);
    const out = await rel.rollback(approver, r.id, "bad migration");
    expect(out.release.status).toBe("ROLLED_BACK");
    expect(out.deployments[0]).toMatchObject({ status: "ROLLED_BACK", environment: "PROD", deployedById: approver.id });
    await expect(rel.recordDeployment(approver, await open(r), { environment: "PROD", status: "SUCCESS" }, false)).rejects.toThrow(/rolled back/);

    const next = await rel.createRelease(manager, projectKey, { version: "7.0.1" });
    await rel.addTickets(manager, next.id, [t.key]);
    expect((await history(t.id)).map((h) => h.message)).toEqual([
      "Added to release 7.0.0", "Shipped to PROD in 7.0.0", "Rolled back from PROD in 7.0.0", "Added to release 7.0.1",
    ]);
    expect(await rel.shippedTickets(admin, projectKey, t.key)).toEqual([]); // rolled back is no longer on prod
  });
});

describe("found in version and ticket releases", () => {
  it("accepts only a released version of the same project, and records it", async () => {
    const released = await db.release.findFirstOrThrow({ where: { projectId, status: "RELEASED" } });
    const planned = await rel.createRelease(manager, projectKey, { version: "8.0.0" });
    const t = await newTicket();
    await expect(updateTicket(admin, t.key, { foundInReleaseId: planned.id })).rejects.toThrow(/released version/);
    await updateTicket(admin, t.key, { foundInReleaseId: released.id });
    const h = await db.ticketHistory.findFirstOrThrow({ where: { ticketId: t.id, field: "found in version" } });
    expect(h.newValue).toBe(released.version);
    await updateTicket(admin, t.key, { foundInReleaseId: null });
    expect(await db.ticketHistory.count({ where: { ticketId: t.id, field: "found in version" } })).toBe(2);
    const shippedOne = await db.releaseTicket.findFirstOrThrow({ where: { releaseId: released.id } });
    expect(await rel.releasesOfTicket(admin, shippedOne.ticketId)).toEqual(expect.arrayContaining([expect.objectContaining({ version: released.version, status: "RELEASED", prodDeployedAt: expect.any(Date) })]));
  });
});

describe("visibility and live status", () => {
  it("an employee who cannot see tickets gets none of them, only counts, but the gate stays correct", async () => {
    const r = await rel.createRelease(manager, projectKey, { version: "10.0.0" });
    const secret = await newTicket(false); // reported by nobody, no team: out of the employee's scope
    await db.ticket.update({ where: { id: secret.id }, data: { assigneeId: admin.id, reporterId: admin.id } });
    await rel.addTickets(manager, r.id, [secret.key]);
    await rel.signOff(approver, r.id, true);

    const seenByAdmin = await rel.getRelease(admin, r.id);
    expect(seenByAdmin.tickets.map((t) => t.key)).toEqual([secret.key]);
    const emp = await rel.getRelease(nobody, r.id);
    expect(emp.tickets).toEqual([]);
    expect(emp.hiddenTicketCount).toBe(1);
    expect(JSON.stringify(emp)).not.toContain(secret.key);
    const item = emp.checklist.items.find((i) => i.id === "tickets")!;
    expect(item.ok).toBe(false); // still blocked: computed over all tickets
    expect(item.reason).toBe("1 not done: 1 you can't see");

    await db.ticket.update({ where: { id: secret.id }, data: { statusId: doneId } });
    await rel.signOff(approver, r.id, true);
    await rel.recordDeployment(approver, await open(r), { environment: "PROD", status: "SUCCESS" }, false);
    expect(await rel.shippedTickets(nobody, projectKey, secret.key)).toEqual([]);
    expect(await rel.shippedTickets(nobody, projectKey)).toEqual([]);
    expect((await rel.shippedTickets(admin, projectKey, secret.key)).length).toBe(1);
  });

  it("the list and ticket releases show the live status, not the last stored one", async () => {
    const { r, t } = await ready("11.0.0");
    const status = async () => (await rel.listReleases(admin, projectKey)).releases.find((x) => x.id === r.id)!.status;
    expect(await status()).toBe("READY");
    await db.ticket.update({ where: { id: t.id }, data: { statusId: todoId } });
    expect(await status()).toBe("PLANNED"); // never been in QA, so not IN_QA
    expect((await rel.releasesOfTicket(admin, t.id))[0].status).toBe("PLANNED");
    await db.ticket.update({ where: { id: t.id }, data: { statusId: doneId } });
    expect(await status()).toBe("READY");
  });
});
