import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import type { SessionUser } from "@/lib/rbac";
import { createTicket, updateTicket } from "@/lib/tickets/service";
import { addLink, linksOf, removeLink } from "@/lib/tickets/links";
import * as comps from "@/lib/tickets/components";
import { projectActivity } from "@/lib/tickets/activity";
import * as rel from "@/lib/releases/service";
import * as wiki from "@/lib/wiki/service";
import { redactLinkHistory, HIDDEN_TICKET } from "@/lib/tickets/links";

/** Integration tests against the real database, using scratch data removed afterwards. */
const db = new PrismaClient();
const stamp = String(Date.now()).slice(-7);
let projectId = "", projectKey = "", otherProjectId = "", otherKey = "", typeId = "", bugTypeId = "", doneId = "", todoId = "";
let admin: SessionUser, emp: SessionUser, outsider: SessionUser, manager: SessionUser, wikier: SessionUser;
const orgTitle = `Org slug race ${stamp}`;

const actor = (id: string, permissions: string[]): SessionUser => ({
  id, email: `${id}@t.io`, firstName: "T", lastName: "U", avatarUrl: null, jobTitle: null, timeZone: null, phone: null,
  status: "ACTIVE", teamId: null, teamName: null, managedTeamIds: [], roleId: "r", roleName: "x", permissions, prefs: {},
});
const hist = (ticketId: string, field: string) => db.ticketHistory.findMany({ where: { ticketId, field }, orderBy: { createdAt: "asc" } });
const mkTicket = (extra: Partial<Parameters<typeof createTicket>[1]> = {}) => createTicket(admin, { projectId, typeId, title: "Scratch work", ...extra });

beforeAll(async () => {
  const role = await db.role.findUniqueOrThrow({ where: { name: "Employee" } });
  const mk = (n: string) => db.user.create({ data: { firstName: "T", lastName: n, email: `lc-${n}-${stamp}@t.io`, passwordHash: "x", roleId: role.id, status: "ACTIVE" } });
  const [a, e, o, m, w] = await Promise.all([mk("admin"), mk("emp"), mk("outsider"), mk("manager"), mk("wikier")]);
  admin = actor(a.id, ["*"]);
  emp = actor(e.id, ["ticket.edit.assigned", "ticket.comment", "ticket.view"]);
  outsider = actor(o.id, ["ticket.edit.assigned"]);
  manager = actor(m.id, ["release.manage", "project.manage"]);
  wikier = actor(w.id, ["wiki.edit", "project.view"]);
  projectKey = `LC${stamp}`; otherKey = `LD${stamp}`;
  const [p, o2] = await Promise.all([
    db.project.create({ data: { key: projectKey, name: "Links scratch" } }),
    db.project.create({ data: { key: otherKey, name: "Other scratch" } }),
  ]);
  projectId = p.id; otherProjectId = o2.id;
  typeId = (await db.ticketType.findFirstOrThrow({ where: { isSubtask: false } })).id;
  bugTypeId = (await db.ticketType.findFirstOrThrow({ where: { name: { contains: "bug", mode: "insensitive" } } })).id;
  doneId = (await db.status.findFirstOrThrow({ where: { category: "DONE" } })).id;
  todoId = (await db.status.findFirstOrThrow({ where: { category: "TODO" } })).id;
});

afterAll(async () => {
  const pids = [projectId, otherProjectId];
  await db.wikiPage.deleteMany({ where: { title: orgTitle } });
  await db.release.deleteMany({ where: { projectId: { in: pids } } });
  await db.ticket.deleteMany({ where: { projectId: { in: pids } } });
  await db.project.deleteMany({ where: { id: { in: pids } } });
  const uids = [admin, emp, outsider, manager, wikier].map((u) => u.id);
  await db.auditLog.deleteMany({ where: { userId: { in: uids } } });
  await db.notification.deleteMany({ where: { OR: [{ userId: { in: uids } }, { actorId: { in: uids } }] } });
  await db.user.deleteMany({ where: { id: { in: uids } } });
  await db.$disconnect();
});

describe("ticket links", () => {
  it("links both ways, shows each side its own wording and records history on both tickets", async () => {
    const a = await mkTicket(), b = await mkTicket();
    await addLink(admin, a.key, { ticketKey: b.key, type: "BLOCKS" });
    expect((await linksOf(admin, a.id)).links.map((l) => [l.relation, l.ticket.key])).toEqual([["BLOCKS", b.key]]);
    expect((await linksOf(admin, b.id)).links.map((l) => [l.relation, l.ticket.key])).toEqual([["BLOCKED_BY", a.key]]);
    const [ha] = await hist(a.id, "link"), [hb] = await hist(b.id, "link");
    expect(ha).toMatchObject({ userId: admin.id, newValue: `blocks ${b.key}`, oldValue: null });
    expect(hb).toMatchObject({ userId: admin.id, newValue: `is blocked by ${a.key}` });
    await removeLink(admin, b.key, { ticketKey: a.key, type: "BLOCKED_BY" }); // removable from either side
    expect(await linksOf(admin, a.id)).toEqual({ links: [], hidden: 0 });
    expect((await hist(a.id, "link")).at(-1)).toMatchObject({ newValue: null, oldValue: `blocks ${b.key}` });
    expect((await hist(b.id, "link")).at(-1)).toMatchObject({ newValue: null, oldValue: `is blocked by ${a.key}` });
    await expect(removeLink(admin, a.key, { ticketKey: b.key, type: "BLOCKS" })).rejects.toMatchObject({ status: 400 });
  });

  it("rejects self-links, repeats, reverse repeats and unknown tickets", async () => {
    const a = await mkTicket(), b = await mkTicket();
    await expect(addLink(admin, a.key, { ticketKey: a.key.toLowerCase(), type: "RELATES" })).rejects.toMatchObject({ status: 400 });
    await expect(addLink(admin, a.key, { ticketKey: "NOPE-1", type: "RELATES" })).rejects.toMatchObject({ status: 400 });
    await addLink(admin, a.key, { ticketKey: b.key, type: "BLOCKS" });
    await expect(addLink(admin, a.key, { ticketKey: b.key, type: "BLOCKS" })).rejects.toMatchObject({ status: 409 });
    await expect(addLink(admin, b.key, { ticketKey: a.key, type: "BLOCKS" })).rejects.toMatchObject({ status: 409 }); // would be a cycle
    await expect(addLink(admin, b.key, { ticketKey: a.key, type: "BLOCKED_BY" })).rejects.toMatchObject({ status: 409 }); // same link, other words
    expect(await hist(a.id, "link")).toHaveLength(1); // failures leave no history
  });

  it("needs edit rights on the ticket, and a linked ticket the caller can see", async () => {
    const mine = await mkTicket({ assigneeId: emp.id });
    const visible = await mkTicket({ assigneeId: emp.id });
    const hidden = await createTicket(admin, { projectId: otherProjectId, typeId, title: "Not yours" });
    await expect(addLink(outsider, mine.key, { ticketKey: visible.key, type: "RELATES" })).rejects.toMatchObject({ status: 403 });
    await expect(addLink(emp, mine.key, { ticketKey: hidden.key, type: "RELATES" })).rejects.toMatchObject({ status: 400 });
    await addLink(emp, mine.key, { ticketKey: visible.key, type: "RELATES" });
    // a link to a ticket the viewer later cannot see is left out of what they get
    await addLink(admin, mine.key, { ticketKey: hidden.key, type: "BLOCKS" });
    expect((await linksOf(emp, mine.id)).links.map((l) => l.ticket.key)).toEqual([visible.key]);
    expect((await linksOf(admin, mine.id)).links).toHaveLength(2);
    expect((await linksOf(emp, mine.id)).hidden).toBe(1);
  });

  it("holds a release back while a ticket in it is blocked by an open ticket", async () => {
    const r = await rel.createRelease(manager, projectKey, { version: "7.0.0" });
    const shipped = await mkTicket(), blocker = await mkTicket();
    await db.ticket.update({ where: { id: shipped.id }, data: { statusId: doneId } });
    await rel.addTickets(manager, r.id, [shipped.key]);
    const items = async (viewer: SessionUser) => (await rel.checklistFor(await rel.findRelease(r.id), viewer)).items.find((i) => i.id === "links")!;
    expect(await items(admin)).toMatchObject({ ok: true });
    await addLink(admin, blocker.key, { ticketKey: shipped.key, type: "BLOCKS" });
    expect(await items(admin)).toMatchObject({ ok: false, reason: expect.stringContaining(`${shipped.key} by ${blocker.key}`) });
    // a viewer who cannot see the blocker only learns that something blocks it
    const out = await items(outsider);
    expect(out.ok).toBe(false);
    expect(out.reason).not.toContain(blocker.key);
    // and the PROD gate refuses
    await db.release.update({ where: { id: r.id }, data: { signedOffById: manager.id } });
    await expect(rel.recordDeployment(actor(manager.id, ["release.manage", "release.deploy_prod"]), await rel.findRelease(r.id), { environment: "PROD", status: "SUCCESS" }, false)).rejects.toMatchObject({ status: 409 });
    // done blocker, or a link that is only RELATES, lets it through
    await updateTicket(admin, blocker.key, { statusId: doneId });
    expect(await items(admin)).toMatchObject({ ok: true });
  });
});

describe("link visibility", () => {
  it("RELATES can be removed from either side", async () => {
    const a = await mkTicket(), b = await mkTicket();
    await addLink(admin, a.key, { ticketKey: b.key, type: "RELATES" });
    expect((await removeLink(admin, b.key, { ticketKey: a.key, type: "RELATES" })).links).toEqual([]);
  });

  it("redacts link history and counts links for a viewer who cannot see the other ticket", async () => {
    const mine = await mkTicket({ assigneeId: emp.id });
    const secret = await mkTicket({ title: "Secret title" });
    await addLink(admin, secret.key, { ticketKey: mine.key, type: "BLOCKS" });
    const rows = await hist(mine.id, "link");
    expect(rows[0].newValue).toContain(secret.key);
    expect(rows[0].message).not.toContain("Secret title");
    const forEmp = await redactLinkHistory(emp, rows);
    expect(JSON.stringify(forEmp)).not.toContain(secret.key);
    expect(forEmp[0].newValue).toBe(`is blocked by ${HIDDEN_TICKET}`);
    expect((await redactLinkHistory(admin, rows))[0].newValue).toContain(secret.key);
    // the project feed redacts the same way
    const feed = await projectActivity(emp, projectKey, { field: "link", limit: 100 });
    expect(feed.history.length).toBeGreaterThan(0);
    expect(JSON.stringify(feed.history)).not.toContain(secret.key);
    expect((await linksOf(emp, mine.id))).toMatchObject({ links: [], hidden: 1 });
  });

  it("names neither end of a blocking link to a viewer who cannot see it, but the gate still counts it", async () => {
    const r = await rel.createRelease(manager, projectKey, { version: "7.9.0" });
    const shipped = await mkTicket({ assigneeId: emp.id }), blocker = await mkTicket();
    await db.ticket.update({ where: { id: shipped.id }, data: { statusId: doneId } });
    await rel.addTickets(manager, r.id, [shipped.key]);
    await addLink(admin, blocker.key, { ticketKey: shipped.key, type: "BLOCKS" });
    const item = async (v: SessionUser) => (await rel.checklistFor(await rel.findRelease(r.id), v)).items.find((i) => i.id === "links")!;
    const asEmp = await item(emp); // sees the blocked ticket, not the blocker
    expect(asEmp.ok).toBe(false);
    expect(asEmp.reason).not.toContain(blocker.key);
    expect(asEmp.reason).toContain("1 blocking link involving tickets you can't see");
    const asOut = await item(outsider); // sees neither
    expect(asOut.ok).toBe(false);
    expect(asOut.reason).not.toContain(shipped.key);
    expect(asOut.reason).not.toContain(blocker.key);
  });
});

describe("a ticket may ship again after it was released", () => {
  it("is refused only while it sits in another release that is neither RELEASED nor ROLLED_BACK", async () => {
    const t = await mkTicket();
    const [r1, r2, r3, r4] = await Promise.all(["7.1.0", "7.2.0", "7.3.0", "7.4.0"].map((version) => rel.createRelease(manager, projectKey, { version })));
    await rel.addTickets(manager, r1.id, [t.key]);
    await expect(rel.addTickets(manager, r2.id, [t.key])).rejects.toMatchObject({ status: 409 }); // still open in 7.1.0
    await db.release.update({ where: { id: r1.id }, data: { status: "RELEASED", releasedAt: new Date() } });
    await rel.addTickets(manager, r2.id, [t.key]); // shipped in 7.1.0, reopened, ships again
    await expect(rel.addTickets(manager, r3.id, [t.key])).rejects.toThrow(/already in release 7\.2\.0/);
    await db.release.update({ where: { id: r2.id }, data: { status: "ROLLED_BACK" } });
    await rel.addTickets(manager, r4.id, [t.key]);
    expect((await rel.releasesOfTicket(admin, t.id)).map((x) => x.version).sort()).toEqual(["7.1.0", "7.2.0", "7.4.0"]);
  });
});

describe("components", () => {
  it("are managed with project.manage, unique per project, and linked to a wiki page of that project only", async () => {
    await expect(comps.createComponent(emp, projectKey, { name: "Nope" })).rejects.toMatchObject({ status: 403 });
    const page = await wiki.createPage(wikier, { space: projectKey, title: "Billing", kind: "FUNCTIONALITY" });
    const orgPage = await wiki.createPage(wikier, { space: "org", title: orgTitle });
    const c = await comps.createComponent(manager, projectKey, { name: "Billing", description: "Invoices", wikiPageId: page.page.id });
    await expect(comps.createComponent(manager, projectKey, { name: "Billing" })).rejects.toMatchObject({ status: 409 });
    await expect(comps.createComponent(manager, projectKey, { name: "Other", wikiPageId: orgPage.page.id })).rejects.toMatchObject({ status: 400 });
    await comps.createComponent(manager, otherKey, { name: "Billing" }); // same name, other project
    const renamed = await comps.updateComponent(manager, c.id, { name: "Payments" });
    expect(renamed.name).toBe("Payments");
    const list = await comps.listComponents(manager, projectKey);
    expect(list.components[0]).toMatchObject({ name: "Payments", wikiPage: { title: "Billing", space: projectKey }, openTickets: 0 });
    await db.wikiPage.delete({ where: { id: orgPage.page.id } });
  });

  it("go on a ticket only from its own project, with history; deleting one clears tickets and says so", async () => {
    const mine = await comps.createComponent(manager, projectKey, { name: "Search" });
    const theirs = await comps.createComponent(manager, otherKey, { name: "Search2" });
    await expect(mkTicket({ componentId: theirs.id })).rejects.toMatchObject({ status: 400 });
    const t = await mkTicket({ componentId: mine.id });
    expect((await db.ticket.findUniqueOrThrow({ where: { id: t.id } })).componentId).toBe(mine.id);
    await expect(updateTicket(admin, t.key, { componentId: theirs.id })).rejects.toMatchObject({ status: 400 });
    await updateTicket(admin, t.key, { componentId: null });
    await updateTicket(admin, t.key, { componentId: mine.id });
    expect((await hist(t.id, "component")).map((h) => [h.oldValue, h.newValue, h.userId])).toEqual([["Search", "None", admin.id], ["None", "Search", admin.id]]);
    await comps.deleteComponent(manager, mine.id);
    expect((await db.ticket.findUniqueOrThrow({ where: { id: t.id } })).componentId).toBeNull();
    expect((await hist(t.id, "component")).at(-1)).toMatchObject({ oldValue: "Search", newValue: "None", userId: manager.id });
    await expect(comps.deleteComponent(emp, theirs.id)).rejects.toMatchObject({ status: 403 });
  });

  it("count open tickets and open bugs, only among tickets the viewer can see", async () => {
    const c = await comps.createComponent(manager, projectKey, { name: "Counted" });
    const open = await mkTicket({ componentId: c.id, assigneeId: emp.id });
    await mkTicket({ componentId: c.id, typeId: bugTypeId });
    const closed = await mkTicket({ componentId: c.id });
    await db.ticket.update({ where: { id: closed.id }, data: { statusId: doneId } });
    const row = async (v: SessionUser) => (await comps.listComponents(v, projectKey)).components.find((x) => x.id === c.id)!;
    expect(await row(admin)).toMatchObject({ openTickets: 2, openBugs: 1 });
    expect(await row(emp)).toMatchObject({ openTickets: 1, openBugs: 0 }); // only the one assigned to them
    expect(await db.ticket.count({ where: { componentId: c.id, id: open.id } })).toBe(1);
  });
});

describe("project activity feed", () => {
  it("is scoped to what the viewer can see, filters, and pages by cursor without gaps or repeats", async () => {
    const mine = await mkTicket({ assigneeId: emp.id });
    const theirs = await mkTicket();
    await updateTicket(admin, mine.key, { title: "Renamed mine" });
    await updateTicket(admin, theirs.key, { title: "Renamed theirs" });
    await updateTicket(admin, theirs.key, { storyPoints: 3 });
    const all = await projectActivity(admin, projectKey, { limit: 100 });
    const forEmp = await projectActivity(emp, projectKey, { limit: 100 });
    expect(all.history.some((h) => h.ticket.key === theirs.key)).toBe(true);
    expect(forEmp.history.length).toBeGreaterThan(0);
    expect(forEmp.history.every((h) => h.ticket.key !== theirs.key)).toBe(true);
    expect(forEmp.history.some((h) => h.ticket.key === mine.key && h.field === "title")).toBe(true);
    expect(all.history.every((h, i, a) => i === 0 || a[i - 1].createdAt >= h.createdAt)).toBe(true); // newest first
    // filters
    const titles = await projectActivity(admin, projectKey, { field: "title", limit: 100 });
    expect(titles.history.length).toBeGreaterThan(0);
    expect(titles.history.every((h) => h.field === "title")).toBe(true);
    expect((await projectActivity(admin, projectKey, { userId: outsider.id, limit: 100 })).history).toEqual([]);
    expect((await projectActivity(admin, projectKey, { userId: admin.id, limit: 100 })).history.length).toBeGreaterThan(0);
    const future = new Date(Date.now() + 86400000).toISOString();
    expect((await projectActivity(admin, projectKey, { from: future })).history).toEqual([]);
    expect((await projectActivity(admin, projectKey, { to: future, limit: 100 })).history.length).toBe(all.history.length);
    // cursor paging reproduces the full list
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const p = await projectActivity(admin, projectKey, { limit: 3, cursor });
      seen.push(...p.history.map((h) => h.id));
      cursor = p.nextCursor ?? undefined;
    } while (cursor);
    expect(seen).toEqual(all.history.map((h) => h.id));
    // another project's history never leaks in
    expect((await projectActivity(admin, otherKey, { limit: 100 })).history.every((h) => h.ticket.key.startsWith(otherKey))).toBe(true);
    await expect(projectActivity(admin, "NOPE99", {})).rejects.toMatchObject({ status: 404 });
  });
});

describe("org-wide wiki slugs", () => {
  it("stay unique when pages are created at the same moment", async () => {
    const made = await Promise.allSettled(Array.from({ length: 4 }, () => wiki.createPage(wikier, { space: "org", title: orgTitle })));
    expect(made.map((m) => m.status)).toEqual(Array(4).fill("fulfilled"));
    const slugs = (await db.wikiPage.findMany({ where: { projectId: null, title: orgTitle } })).map((p) => p.slug);
    expect(slugs).toHaveLength(4);
    expect(new Set(slugs).size).toBe(4);
  });
  it("is enforced by the database for pages without a project", async () => {
    const slug = `dup-${stamp}`;
    await db.wikiPage.create({ data: { slug, title: orgTitle } });
    await expect(db.wikiPage.create({ data: { slug, title: orgTitle } })).rejects.toMatchObject({ code: "P2002" });
  });
});
