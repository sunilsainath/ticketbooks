import { z } from "zod";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { badRequest, conflict, forbidden, notFound } from "@/lib/errors";
import { audit } from "@/lib/history";
import { can, type SessionUser } from "@/lib/rbac";
import { canViewTicket } from "@/lib/tickets/service";
import { findRelease } from "@/lib/releases/service";
import { mentionsKey, slugify, snippet, uniqueSlug } from "./rules";

const userRef = { select: { id: true, firstName: true, lastName: true, avatarUrl: true } } as const;
const KINDS = ["PAGE", "RELEASE_NOTES", "FUNCTIONALITY"] as const;
const STALE = "Someone else saved this page. Reload to see their changes, then apply yours again.";

export const wikiPerms = (u: SessionUser) => ({ edit: can(u, "wiki.edit") });
function needView(u: SessionUser) {
  if (!can(u, "project.view")) throw forbidden("You need the project.view permission to read the wiki");
}
function needEdit(u: SessionUser) {
  if (!can(u, "wiki.edit")) throw forbidden("You need the wiki.edit permission");
}

// --- Input schemas ------------------------------------------------------------------

const title = z.string().trim().min(1).max(200);
const body = z.string().max(200000);
export const createPageSchema = z.object({
  space: z.string().trim().min(1), // project key or "org"
  title, body: body.optional(), parentId: z.string().nullish(), kind: z.enum(KINDS).optional(),
});
export const updatePageSchema = z.object({
  version: z.number().int().min(1),
  title: title.optional(), body: body.optional(), kind: z.enum(KINDS).optional(),
}).refine((v) => v.title !== undefined || v.body !== undefined || v.kind !== undefined, "Nothing to change");
export const movePageSchema = z.object({ parentId: z.string().nullable() });
export const restoreSchema = z.object({ version: z.number().int().min(1), restoreVersion: z.number().int().min(1) });

// --- Lookups ------------------------------------------------------------------------

/** "org" -> null (org-wide space); otherwise the project id for the key. */
async function spaceProjectId(space: string): Promise<string | null> {
  if (space.toLowerCase() === "org") return null;
  const p = await db.project.findUnique({ where: { key: space.toUpperCase() }, select: { id: true } });
  if (!p) throw notFound("Space not found");
  return p.id;
}

async function findPage(id: string) {
  const p = await db.wikiPage.findFirst({ where: { id, deletedAt: null }, include: { project: { select: { id: true, key: true, name: true } } } });
  if (!p) throw notFound("Page not found");
  return p;
}
type PageRow = Awaited<ReturnType<typeof findPage>>;
const spaceKey = (p: PageRow) => p.project?.key ?? "org";

async function freeSlug(projectId: string | null, title: string, tx: Prisma.TransactionClient | typeof db = db) {
  const base = slugify(title);
  // Deleted pages keep their slug (the unique index counts them), so they are included here.
  const rows = await tx.wikiPage.findMany({ where: { projectId, slug: { startsWith: base } }, select: { slug: true } });
  return uniqueSlug(base, new Set(rows.map((r) => r.slug)));
}

async function assertParent(projectId: string | null, parentId: string | null | undefined, selfId?: string) {
  if (!parentId) return;
  const parent = await db.wikiPage.findFirst({ where: { id: parentId, deletedAt: null }, select: { id: true, projectId: true, parentId: true } });
  if (!parent || parent.projectId !== projectId) throw badRequest("Parent page not found in this space");
  if (!selfId) return;
  // Walk up from the new parent: meeting selfId means the move would create a cycle.
  for (let cur: { id: string; parentId: string | null } | null = parent, hops = 0; cur && hops < 100; hops++) {
    if (cur.id === selfId) throw badRequest("A page cannot be moved under itself or one of its own child pages");
    cur = cur.parentId ? await db.wikiPage.findUnique({ where: { id: cur.parentId }, select: { id: true, parentId: true } }) : null;
  }
}

// --- Reads --------------------------------------------------------------------------

export async function listSpaces(actor: SessionUser) {
  needView(actor);
  const [projects, counts] = await Promise.all([
    db.project.findMany({ where: { archived: false }, select: { id: true, key: true, name: true }, orderBy: { key: "asc" } }),
    db.wikiPage.groupBy({ by: ["projectId"], where: { deletedAt: null }, _count: true }),
  ]);
  const n = (id: string | null) => counts.find((c) => c.projectId === id)?._count ?? 0;
  return {
    spaces: [{ key: "org", name: "Organization", pages: n(null) }, ...projects.map((p) => ({ key: p.key, name: p.name, pages: n(p.id) }))],
    permissions: wikiPerms(actor),
  };
}

export async function listPages(actor: SessionUser, space: string) {
  needView(actor);
  const projectId = await spaceProjectId(space);
  const pages = await db.wikiPage.findMany({
    where: { projectId, deletedAt: null }, orderBy: { title: "asc" },
    select: { id: true, parentId: true, slug: true, title: true, kind: true, version: true, updatedAt: true },
  });
  return { space: space.toLowerCase() === "org" ? "org" : space.toUpperCase(), pages, permissions: wikiPerms(actor) };
}

export async function getPage(actor: SessionUser, id: string) {
  needView(actor);
  const p = await findPage(id);
  const [parent, children, release, users] = await Promise.all([
    p.parentId ? db.wikiPage.findFirst({ where: { id: p.parentId, deletedAt: null }, select: { id: true, slug: true, title: true } }) : null,
    db.wikiPage.findMany({ where: { parentId: id, deletedAt: null }, select: { id: true, slug: true, title: true }, orderBy: { title: "asc" } }),
    p.releaseId ? db.release.findUnique({ where: { id: p.releaseId }, select: { id: true, version: true } }) : null,
    db.user.findMany({ where: { id: { in: [p.createdById, p.updatedById].filter((x): x is string => Boolean(x)) } }, select: userRef.select }),
  ]);
  const by = (uid: string | null) => users.find((u) => u.id === uid) ?? null;
  const { project, ...rest } = p;
  return { page: { ...rest, space: spaceKey(p), project, parent, children, release, createdBy: by(p.createdById), updatedBy: by(p.updatedById) }, permissions: wikiPerms(actor) };
}

export async function listVersions(actor: SessionUser, id: string) {
  needView(actor);
  await findPage(id);
  const rows = await db.wikiPageVersion.findMany({ where: { pageId: id }, orderBy: { version: "desc" }, select: { version: true, title: true, editedById: true, createdAt: true } });
  const users = await db.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.editedById).filter((x): x is string => Boolean(x)))] } }, select: userRef.select });
  return { versions: rows.map((r) => ({ version: r.version, title: r.title, createdAt: r.createdAt, editedBy: users.find((u) => u.id === r.editedById) ?? null })) };
}

export async function getVersion(actor: SessionUser, id: string, version: number) {
  needView(actor);
  await findPage(id);
  const v = await db.wikiPageVersion.findUnique({ where: { pageId_version: { pageId: id, version } } });
  if (!v) throw notFound("Version not found");
  const editedBy = v.editedById ? await db.user.findUnique({ where: { id: v.editedById }, select: userRef.select }) : null;
  return { version: { version: v.version, title: v.title, body: v.body, createdAt: v.createdAt, editedBy } };
}

/** ILIKE on title and body across every space the viewer can read. */
export async function searchPages(actor: SessionUser, q: string) {
  needView(actor);
  const term = q.trim();
  if (term.length < 2) return { results: [] };
  const rows = await db.wikiPage.findMany({
    where: { deletedAt: null, OR: [{ title: { contains: term, mode: "insensitive" } }, { body: { contains: term, mode: "insensitive" } }] },
    select: { id: true, slug: true, title: true, body: true, kind: true, updatedAt: true, project: { select: { key: true, name: true } } },
    orderBy: { updatedAt: "desc" }, take: 50,
  });
  return { results: rows.map(({ body: b, project, ...r }) => ({ ...r, space: project?.key ?? "org", spaceName: project?.name ?? "Organization", snippet: snippet(b, term) })) };
}

/** Pages that mention a ticket key. Only for viewers who can see the ticket. */
export async function pagesMentioning(actor: SessionUser, ticketKey: string) {
  if (!can(actor, "project.view")) return { pages: [] };
  const t = await db.ticket.findFirst({ where: { key: ticketKey.toUpperCase(), deletedAt: null }, select: { id: true, key: true } });
  if (!t) throw notFound("Ticket not found");
  if (!(await canViewTicket(actor, t.id))) throw forbidden("You do not have access to this ticket");
  const rows = await db.wikiPage.findMany({
    where: { deletedAt: null, body: { contains: t.key, mode: "insensitive" } },
    select: { id: true, slug: true, title: true, body: true, project: { select: { key: true } } }, orderBy: { updatedAt: "desc" }, take: 100,
  });
  return { pages: rows.filter((r) => mentionsKey(r.body, t.key)).map((r) => ({ id: r.id, slug: r.slug, title: r.title, space: r.project?.key ?? "org" })) };
}

// --- Writes -------------------------------------------------------------------------

export async function createPage(actor: SessionUser, input: z.infer<typeof createPageSchema>) {
  needEdit(actor);
  const projectId = await spaceProjectId(input.space);
  await assertParent(projectId, input.parentId);
  const page = await createIn(db, actor, { projectId, title: input.title, body: input.body ?? "", parentId: input.parentId ?? null, kind: input.kind ?? "PAGE" });
  await audit({ userId: actor.id, action: "WIKI_PAGE_CREATED", entityType: "WikiPage", entityId: page.id, metadata: { space: input.space, title: page.title } });
  return getPage(actor, page.id);
}

/**
 * Creates the page and its version 1. A slug race on a unique index (the (project, slug) one, or the partial
 * org-wide one, whose target Prisma reports as the index name) is retried with a fresh slug.
 */
async function createIn(client: typeof db, actor: SessionUser, d: { projectId: string | null; title: string; body: string; parentId: string | null; kind: string; releaseId?: string }) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await client.$transaction(async (tx) => {
        const page = await tx.wikiPage.create({
          data: { projectId: d.projectId, parentId: d.parentId, slug: await freeSlug(d.projectId, d.title, tx), title: d.title, body: d.body, kind: d.kind, releaseId: d.releaseId, createdById: actor.id, updatedById: actor.id },
        });
        await tx.wikiPageVersion.create({ data: { pageId: page.id, version: 1, title: d.title, body: d.body, editedById: actor.id } });
        return page;
      });
    } catch (e) {
      const target = String(e instanceof Prisma.PrismaClientKnownRequestError ? JSON.stringify(e.meta?.target ?? "") : "");
      if (attempt < 4 && e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002" && /slug/i.test(target)) continue;
      throw e;
    }
  }
}

/** Saves a new version if `expected` is still the current one (compare-and-set), else 409. */
async function saveVersion(actor: SessionUser, id: string, expected: number, patch: { title?: string; body?: string; kind?: string }) {
  return db.$transaction(async (tx) => {
    const hit = await tx.wikiPage.updateMany({ where: { id, version: expected, deletedAt: null }, data: { ...patch, version: { increment: 1 }, updatedById: actor.id } });
    if (!hit.count) {
      const exists = await tx.wikiPage.findFirst({ where: { id, deletedAt: null }, select: { id: true } });
      throw exists ? conflict(STALE) : notFound("Page not found");
    }
    const page = await tx.wikiPage.findUniqueOrThrow({ where: { id } });
    await tx.wikiPageVersion.create({ data: { pageId: id, version: page.version, title: page.title, body: page.body, editedById: actor.id } });
    return page;
  });
}

export async function updatePage(actor: SessionUser, id: string, input: z.infer<typeof updatePageSchema>) {
  needEdit(actor);
  const before = await findPage(id);
  if (before.kind === "RELEASE_NOTES" && input.kind && input.kind !== "RELEASE_NOTES") throw badRequest("Release notes pages stay release notes");
  const { version, ...patch } = input;
  const page = await saveVersion(actor, id, version, patch);
  await audit({ userId: actor.id, action: "WIKI_PAGE_UPDATED", entityType: "WikiPage", entityId: id, metadata: { space: spaceKey(before), title: page.title, version: page.version } });
  return getPage(actor, id);
}

/** A moved page keeps its content and version: only its place in the tree changes. */
export async function movePage(actor: SessionUser, id: string, parentId: string | null) {
  needEdit(actor);
  const p = await findPage(id);
  await assertParent(p.projectId, parentId, id);
  await db.wikiPage.update({ where: { id }, data: { parentId } });
  await audit({ userId: actor.id, action: "WIKI_PAGE_MOVED", entityType: "WikiPage", entityId: id, metadata: { space: spaceKey(p), title: p.title, from: p.parentId, to: parentId } });
  return getPage(actor, id);
}

export async function restoreVersion(actor: SessionUser, id: string, input: z.infer<typeof restoreSchema>) {
  needEdit(actor);
  const before = await findPage(id);
  const old = await db.wikiPageVersion.findUnique({ where: { pageId_version: { pageId: id, version: input.restoreVersion } } });
  if (!old) throw notFound("Version not found");
  const page = await saveVersion(actor, id, input.version, { title: old.title, body: old.body });
  await audit({ userId: actor.id, action: "WIKI_PAGE_RESTORED", entityType: "WikiPage", entityId: id, metadata: { space: spaceKey(before), title: page.title, restoredFrom: old.version, version: page.version } });
  return getPage(actor, id);
}

export async function deletePage(actor: SessionUser, id: string) {
  needEdit(actor);
  const p = await findPage(id);
  if (await db.wikiPage.count({ where: { parentId: id, deletedAt: null } })) throw conflict("This page has child pages. Move or delete them first.");
  await db.wikiPage.update({ where: { id }, data: { deletedAt: new Date() } });
  await audit({ userId: actor.id, action: "WIKI_PAGE_DELETED", entityType: "WikiPage", entityId: id, metadata: { space: spaceKey(p), title: p.title } });
}

// --- Release notes ------------------------------------------------------------------

const NOTES_PARENT = "Release notes";

/** Creates or updates the RELEASE_NOTES page of a release; each publish after the first writes a new version. */
export async function publishReleaseNotes(actor: SessionUser, releaseId: string) {
  needEdit(actor);
  if (!can(actor, "release.manage")) throw forbidden("You need the release.manage permission");
  const r = await findRelease(releaseId);
  const heading = `Release ${r.version}`;
  const text = r.notes;
  const existing = await db.wikiPage.findFirst({ where: { releaseId: r.id } });
  let pageId: string;
  if (existing && !existing.deletedAt) {
    pageId = existing.id;
    if (existing.title !== heading || existing.body !== text) await saveVersion(actor, existing.id, existing.version, { title: heading, body: text });
  } else {
    if (existing) await db.wikiPage.update({ where: { id: existing.id }, data: { releaseId: null } }); // a deleted page gives up the release link
    const parent = await notesParent(actor, r.projectId);
    pageId = (await createIn(db, actor, { projectId: r.projectId, title: heading, body: text, parentId: parent, kind: "RELEASE_NOTES", releaseId: r.id })).id;
  }
  await audit({ userId: actor.id, action: "WIKI_RELEASE_NOTES_PUBLISHED", entityType: "Release", entityId: r.id, metadata: { project: r.project.key, version: r.version, pageId } });
  return getPage(actor, pageId);
}

async function notesParent(actor: SessionUser, projectId: string): Promise<string> {
  const found = await db.wikiPage.findFirst({ where: { projectId, deletedAt: null, kind: "PAGE", title: NOTES_PARENT, parentId: null }, select: { id: true } });
  if (found) return found.id;
  return (await createIn(db, actor, { projectId, title: NOTES_PARENT, body: "Release notes, one page per version.", parentId: null, kind: "PAGE" })).id;
}
