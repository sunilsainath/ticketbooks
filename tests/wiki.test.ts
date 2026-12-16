import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import type { SessionUser } from "@/lib/rbac";
import { createTicket } from "@/lib/tickets/service";
import * as rel from "@/lib/releases/service";
import * as wiki from "@/lib/wiki/service";

/** Integration tests against the real database, using scratch data removed afterwards. */
const db = new PrismaClient();
const stamp = String(Date.now()).slice(-7);
let projectId = "", projectKey = "", typeId = "";
let admin: SessionUser, editor: SessionUser, viewer: SessionUser, outsider: SessionUser;

const actor = (id: string, permissions: string[]): SessionUser => ({
  id, email: `${id}@t.io`, firstName: "T", lastName: "U", avatarUrl: null, jobTitle: null, timeZone: null, phone: null,
  status: "ACTIVE", teamId: null, teamName: null, managedTeamIds: [], roleId: "r", roleName: "x", permissions, prefs: {},
});
const create = (title: string, extra: Partial<Parameters<typeof wiki.createPage>[1]> = {}) => wiki.createPage(editor, { space: projectKey, title, ...extra });
const code = async (p: Promise<unknown>) => { try { await p; return 0; } catch (e) { return (e as { status?: number }).status ?? -1; } };

beforeAll(async () => {
  const role = await db.role.findUniqueOrThrow({ where: { name: "Employee" } });
  const mk = (n: string) => db.user.create({ data: { firstName: "T", lastName: n, email: `wk-${n}-${stamp}@t.io`, passwordHash: "x", roleId: role.id, status: "ACTIVE" } });
  const [a, e, v, o] = await Promise.all([mk("admin"), mk("editor"), mk("viewer"), mk("outsider")]);
  admin = actor(a.id, ["*"]);
  editor = actor(e.id, ["project.view", "wiki.edit", "release.manage"]);
  viewer = actor(v.id, ["project.view"]);
  outsider = actor(o.id, []);
  projectKey = `WK${stamp}`;
  projectId = (await db.project.create({ data: { key: projectKey, name: "Wiki scratch" } })).id;
  typeId = (await db.ticketType.findFirstOrThrow({ where: { isSubtask: false } })).id;
});

afterAll(async () => {
  await db.wikiPage.deleteMany({ where: { OR: [{ projectId }, { createdById: { in: [admin.id, editor.id] } }] } });
  await db.release.deleteMany({ where: { projectId } });
  await db.ticket.deleteMany({ where: { projectId } });
  await db.project.deleteMany({ where: { id: projectId } });
  const ids = [admin.id, editor.id, viewer.id, outsider.id];
  await db.auditLog.deleteMany({ where: { userId: { in: ids } } });
  await db.notification.deleteMany({ where: { OR: [{ userId: { in: ids } }, { actorId: { in: ids } }] } });
  await db.user.deleteMany({ where: { id: { in: ids } } });
  await db.$disconnect();
});

describe("permissions", () => {
  it("needs wiki.edit to write and project.view to read", async () => {
    expect(await code(wiki.createPage(viewer, { space: projectKey, title: "Nope" }))).toBe(403);
    const { page } = await create("Readable");
    expect(await code(wiki.updatePage(viewer, page.id, { version: 1, body: "x" }))).toBe(403);
    expect(await code(wiki.movePage(viewer, page.id, null))).toBe(403);
    expect(await code(wiki.deletePage(viewer, page.id))).toBe(403);
    expect(await code(wiki.restoreVersion(viewer, page.id, { version: 1, restoreVersion: 1 }))).toBe(403);
    expect((await wiki.getPage(viewer, page.id)).page.title).toBe("Readable");
    expect((await wiki.getPage(viewer, page.id)).permissions.edit).toBe(false);
    expect(await code(wiki.getPage(outsider, page.id))).toBe(403);
    expect(await code(wiki.listPages(outsider, projectKey))).toBe(403);
    expect(await code(wiki.searchPages(outsider, "Readable"))).toBe(403);
    expect((await wiki.createPage(admin, { space: projectKey, title: "By admin" })).page.createdBy?.id).toBe(admin.id);
  });
  it("rejects an unknown space", async () => {
    expect(await code(wiki.createPage(editor, { space: "NOPE9999", title: "x" }))).toBe(404);
  });
});

describe("create, edit, versions", () => {
  it("writes version 1 on create and de-duplicates slugs", async () => {
    const a = (await create("Same Title", { body: "first" })).page;
    const b = (await create("Same Title")).page;
    expect([a.slug, b.slug]).toEqual(["same-title", "same-title-2"]);
    expect(a.version).toBe(1);
    const v = await wiki.listVersions(editor, a.id);
    expect(v.versions.map((x) => [x.version, x.editedBy?.id])).toEqual([[1, editor.id]]);
    expect((await wiki.getVersion(editor, a.id, 1)).version.body).toBe("first");
  });
  it("keeps a deleted page's slug reserved", async () => {
    const a = (await create("Gone")).page;
    await wiki.deletePage(editor, a.id);
    expect((await create("Gone")).page.slug).toBe("gone-2");
    expect(await code(wiki.getPage(editor, a.id))).toBe(404);
  });
  it("increments the version on save and rejects a stale one with 409", async () => {
    const { page } = await create("Locked");
    const saved = (await wiki.updatePage(editor, page.id, { version: 1, body: "mine" })).page;
    expect(saved.version).toBe(2);
    expect(saved.updatedBy?.id).toBe(editor.id);
    const err = await wiki.updatePage(admin, page.id, { version: 1, body: "theirs" }).catch((e) => e);
    expect(err.status).toBe(409);
    expect(err.message).toMatch(/Someone else saved this page/);
    expect((await wiki.getPage(editor, page.id)).page.body).toBe("mine");
    expect((await db.wikiPageVersion.count({ where: { pageId: page.id } }))).toBe(2);
  });
  it("lets only one of two concurrent saves win", async () => {
    const { page } = await create("Race");
    const res = await Promise.allSettled([wiki.updatePage(editor, page.id, { version: 1, body: "a" }), wiki.updatePage(admin, page.id, { version: 1, body: "b" })]);
    expect(res.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await wiki.getPage(editor, page.id)).page.version).toBe(2);
  });
  it("validates input", async () => {
    const { page } = await create("Valid");
    expect(wiki.updatePageSchema.safeParse({ version: 1 }).success).toBe(false);
    expect(wiki.updatePageSchema.safeParse({ version: 0, body: "x" }).success).toBe(false);
    expect(wiki.createPageSchema.safeParse({ space: "x", title: "   " }).success).toBe(false);
    expect(await code(wiki.updatePage(editor, "missing", { version: 1, body: "x" }))).toBe(404);
    expect(page.kind).toBe("PAGE");
  });
});

describe("history and restore", () => {
  it("lists who changed what and restores an old version as a new one", async () => {
    const { page } = await create("History", { body: "v1" });
    await wiki.updatePage(editor, page.id, { version: 1, body: "v2" });
    await wiki.updatePage(admin, page.id, { version: 2, body: "v3", title: "History renamed" });
    const list = (await wiki.listVersions(editor, page.id)).versions;
    expect(list.map((v) => v.version)).toEqual([3, 2, 1]);
    expect(list[0].editedBy?.id).toBe(admin.id);
    expect((await wiki.getVersion(editor, page.id, 2)).version.body).toBe("v2");
    expect(await code(wiki.getVersion(editor, page.id, 9))).toBe(404);
    const restored = (await wiki.restoreVersion(editor, page.id, { version: 3, restoreVersion: 1 })).page;
    expect([restored.version, restored.body, restored.title]).toEqual([4, "v1", "History"]);
    expect(await code(wiki.restoreVersion(editor, page.id, { version: 3, restoreVersion: 1 }))).toBe(409);
    expect(await code(wiki.restoreVersion(editor, page.id, { version: 4, restoreVersion: 99 }))).toBe(404);
  });
});

describe("tree", () => {
  it("moves pages, blocks cycles and cross-space parents, and guards delete", async () => {
    const root = (await create("Root")).page;
    const child = (await create("Child", { parentId: root.id })).page;
    const grand = (await create("Grand", { parentId: child.id })).page;
    expect((await wiki.getPage(viewer, root.id)).page.children.map((c) => c.id)).toEqual([child.id]);
    expect(await code(wiki.movePage(editor, root.id, grand.id))).toBe(400);
    expect(await code(wiki.movePage(editor, root.id, root.id))).toBe(400);
    const org = (await wiki.createPage(editor, { space: "org", title: `Org ${stamp}` })).page;
    expect(await code(wiki.movePage(editor, child.id, org.id))).toBe(400);
    expect(await code(wiki.createPage(editor, { space: projectKey, title: "x", parentId: org.id }))).toBe(400);
    const moved = (await wiki.movePage(editor, grand.id, root.id)).page;
    expect(moved.parentId).toBe(root.id);
    expect(moved.version).toBe(1);
    expect(await code(wiki.deletePage(editor, root.id))).toBe(409);
    await wiki.deletePage(editor, grand.id);
    await wiki.deletePage(editor, child.id);
    await wiki.deletePage(editor, root.id);
    const tree = (await wiki.listPages(viewer, projectKey)).pages.map((p) => p.id);
    expect(tree).not.toContain(root.id);
    expect(await db.wikiPage.count({ where: { id: root.id, deletedAt: { not: null } } })).toBe(1);
  });
  it("keeps the org space separate", async () => {
    const t = `Org only ${stamp}`;
    const a = (await wiki.createPage(editor, { space: "org", title: t })).page;
    const b = (await wiki.createPage(editor, { space: "ORG", title: t })).page;
    expect(b.slug).toBe(`${a.slug}-2`);
    expect(a.space).toBe("org");
    expect((await wiki.listPages(viewer, "org")).pages.map((p) => p.id)).toContain(a.id);
    expect((await wiki.listPages(viewer, projectKey)).pages.map((p) => p.id)).not.toContain(a.id);
    expect((await wiki.listSpaces(viewer)).spaces.find((s) => s.key === "org")!.pages).toBeGreaterThanOrEqual(2);
  });
});

describe("search", () => {
  it("finds by title and body with a snippet, and not deleted pages", async () => {
    const hit = (await create("Zebrafish guide", { body: `intro ${"words ".repeat(30)}the quokka lives here` })).page;
    const gone = (await create("Quokka secrets")).page;
    await wiki.deletePage(editor, gone.id);
    const byBody = (await wiki.searchPages(viewer, "QUOKKA")).results;
    expect(byBody.map((r) => r.id)).toEqual([hit.id]);
    expect(byBody[0].snippet).toContain("quokka");
    expect(byBody[0].space).toBe(projectKey);
    expect((await wiki.searchPages(viewer, "zebra")).results.map((r) => r.id)).toEqual([hit.id]);
    expect((await wiki.searchPages(viewer, "q")).results).toEqual([]);
  });
});

describe("referenced in wiki", () => {
  it("lists pages that mention the ticket, only for viewers who can see it", async () => {
    const t = await createTicket(admin, { projectId, typeId, title: "Wiki ticket" });
    const other = await createTicket(admin, { projectId, typeId, title: "Longer key" });
    const mentions = (await create("Mentions", { body: `Done in ${t.key}.` })).page;
    await create("Near miss", { body: `${t.key}9 is different, as is X${t.key}` });
    await create("No mention", { body: "nothing" });
    expect((await wiki.pagesMentioning(admin, t.key)).pages.map((p) => p.id)).toEqual([mentions.id]);
    expect((await wiki.pagesMentioning(admin, other.key)).pages).toEqual([]);
    // viewer has project.view but no access to this ticket
    expect(await code(wiki.pagesMentioning(viewer, t.key))).toBe(403);
    expect((await wiki.pagesMentioning(outsider, t.key)).pages).toEqual([]);
    expect(await code(wiki.pagesMentioning(admin, "ZZ-1"))).toBe(404);
  });
});

describe("release notes", () => {
  it("publishes once, then writes new versions, under a Release notes parent", async () => {
    const r = await rel.createRelease(editor, projectKey, { version: "1.0.0", notes: "## Features\n- one" });
    expect(await code(wiki.publishReleaseNotes(viewer, r.id))).toBe(403);
    const mgrOnly = actor(editor.id, ["project.view", "wiki.edit"]);
    expect(await code(wiki.publishReleaseNotes(mgrOnly, r.id))).toBe(403);
    const p1 = (await wiki.publishReleaseNotes(editor, r.id)).page;
    expect([p1.title, p1.kind, p1.body, p1.version, p1.release?.version]).toEqual(["Release 1.0.0", "RELEASE_NOTES", "## Features\n- one", 1, "1.0.0"]);
    expect(p1.parent?.title).toBe("Release notes");
    expect((await rel.getRelease(editor, r.id)).wikiPage?.id).toBe(p1.id);

    await rel.updateRelease(editor, r.id, { notes: "## Features\n- one\n- two" });
    const p2 = (await wiki.publishReleaseNotes(editor, r.id)).page;
    expect([p2.id, p2.version, p2.body]).toEqual([p1.id, 2, "## Features\n- one\n- two"]);
    const again = (await wiki.publishReleaseNotes(editor, r.id)).page;
    expect(again.version).toBe(2); // nothing changed, no empty version

    const r2 = await rel.createRelease(editor, projectKey, { version: "1.1.0", notes: "x" });
    const q = (await wiki.publishReleaseNotes(editor, r2.id)).page;
    expect(q.parent?.id).toBe(p1.parent?.id);
    expect(await db.wikiPage.count({ where: { projectId, title: "Release notes", deletedAt: null } })).toBe(1);

    // a deleted notes page is recreated on the next publish
    await wiki.deletePage(editor, q.id);
    expect((await rel.getRelease(editor, r2.id)).wikiPage).toBeNull();
    const q2 = (await wiki.publishReleaseNotes(editor, r2.id)).page;
    expect(q2.id).not.toBe(q.id);
    expect(q2.slug).toBe("release-1-1-0-2");
  });
});
