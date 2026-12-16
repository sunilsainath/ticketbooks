import { z } from "zod";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { badRequest, conflict, forbidden, notFound } from "@/lib/errors";
import { audit, recordHistory } from "@/lib/history";
import { can, ticketScopeFor, type SessionUser } from "@/lib/rbac";
import { countOutcomes } from "@/lib/testcases/rules";
import { emailReleaseNotes, notifyShipped } from "./notifications";
import { computeChecklist, parseSemver, type Checklist } from "./rules";

const scopeOf = (u: SessionUser) => ({ deletedAt: null, ...ticketScopeFor(u) });

const userRef = { select: { id: true, firstName: true, lastName: true, avatarUrl: true } } as const;
const OPEN = ["PLANNED", "IN_QA", "READY"];

export const releasePerms = (u: SessionUser) => ({ manage: can(u, "release.manage"), deployProd: can(u, "release.deploy_prod"), project: can(u, "project.manage"), wiki: can(u, "wiki.edit") });
function need(u: SessionUser, perm: "release.manage" | "release.deploy_prod") {
  if (!can(u, perm)) throw forbidden(perm === "release.manage" ? "You need the release.manage permission" : "You need the release.deploy_prod permission");
}

// --- Input schemas ----------------------------------------------------------------

const version = z.string().trim().refine((v) => parseSemver(v) !== null, "Version must be MAJOR.MINOR.PATCH, e.g. 1.4.0");
export const createReleaseSchema = z.object({
  version,
  name: z.string().trim().max(120).nullish(),
  plannedDate: z.string().datetime({ offset: true }).nullish(),
  notes: z.string().max(100000).optional(),
  testPlanId: z.string().nullish(),
  hasMigration: z.boolean().optional(),
});
export const updateReleaseSchema = z.object({
  name: z.string().trim().max(120).nullable().optional(),
  plannedDate: z.string().datetime({ offset: true }).nullable().optional(),
  notes: z.string().max(100000).optional(),
  testPlanId: z.string().nullable().optional(),
  hasMigration: z.boolean().optional(),
  status: z.literal("IN_QA").optional(),
});
export const ticketKeysSchema = z.object({ ticketKeys: z.array(z.string().trim().min(1)).min(1).max(200) });
export const deploymentSchema = z.object({
  project: z.string().trim().min(1),
  version: z.string().trim().min(1),
  environment: z.enum(["QA", "PROD"]),
  status: z.enum(["SUCCESS", "FAILED"]).default("SUCCESS"),
  commitSha: z.string().trim().max(64).optional(),
  notes: z.string().trim().max(2000).optional(),
});

// --- Lookups ----------------------------------------------------------------------

async function projectByKey(key: string) {
  const p = await db.project.findUnique({ where: { key: key.toUpperCase() } });
  if (!p) throw notFound("Project not found");
  return p;
}
export async function findRelease(id: string) {
  const r = await db.release.findUnique({ where: { id }, include: { project: { select: { id: true, key: true, name: true } } } });
  if (!r) throw notFound("Release not found");
  return r;
}
export async function findReleaseByVersion(projectKey: string, ver: string) {
  const p = await projectByKey(projectKey);
  const r = await db.release.findUnique({ where: { projectId_version: { projectId: p.id, version: ver } }, include: { project: { select: { id: true, key: true, name: true } } } });
  if (!r) throw notFound(`Release ${ver} not found in ${p.key}`);
  return r;
}
type ReleaseRow = Awaited<ReturnType<typeof findRelease>>;

const ticketSel = { select: { id: true, key: true, title: true, deletedAt: true, type: { select: { name: true } }, status: { select: { name: true, color: true, category: true } }, assignee: userRef } } as const;

/** The PROD-readiness checklist, from live data. Used by the UI, the gate and the deploy call. */
export async function checklistFor(r: ReleaseRow, viewer: SessionUser): Promise<Checklist> {
  const [rows, visible, released, points, plan, blockers] = await Promise.all([
    db.releaseTicket.findMany({ where: { releaseId: r.id, ticket: { deletedAt: null } }, select: { ticketId: true, ticket: { select: { key: true, status: { select: { category: true } } } } } }),
    db.releaseTicket.findMany({ where: { releaseId: r.id, ticket: scopeOf(viewer) }, select: { ticketId: true } }),
    db.release.findMany({ where: { projectId: r.projectId, status: "RELEASED", id: { not: r.id } }, select: { version: true } }),
    r.testPlanId ? db.testPoint.findMany({ where: { suite: { planId: r.testPlanId }, testCase: { deletedAt: null } }, select: { lastResult: true } }) : Promise.resolve([]),
    r.testPlanId ? db.testPlan.findUnique({ where: { id: r.testPlanId }, select: { key: true } }) : Promise.resolve(null),
    // open tickets that block a ticket of this release (whether or not the blocker is in the release)
    db.ticketLink.findMany({
      where: { type: "BLOCKS", to: { deletedAt: null, releases: { some: { releaseId: r.id } } }, from: { deletedAt: null, status: { category: { not: "DONE" } } } },
      select: { fromId: true, toId: true, from: { select: { key: true } }, to: { select: { key: true } } },
    }),
  ]);
  const visibleBlockers = new Set((await db.ticket.findMany({ where: { id: { in: blockers.map((b) => b.fromId) }, ...scopeOf(viewer) }, select: { id: true } })).map((t) => t.id));
  const seen = new Set(visible.map((v) => v.ticketId));
  return computeChecklist({
    status: r.status, version: r.version, releasedVersions: released.map((x) => x.version),
    // The checklist covers ALL tickets so the gate stays correct; ones the viewer can't see are only counted.
    tickets: rows.map((x) => ({ key: x.ticket.key, statusCategory: x.ticket.status.category, hidden: !seen.has(x.ticketId) })),
    blockedBy: blockers.map((b) => ({ key: b.to.key, blocker: b.from.key, hidden: !visibleBlockers.has(b.fromId) || !seen.has(b.toId) })),
    plan: plan ? { key: plan.key, counts: countOutcomes(points) } : null,
    signedOff: Boolean(r.signedOffById),
  });
}

/**
 * Live status of an open release: READY exactly when the checklist passes, otherwise IN_QA once it has
 * been in QA, else PLANNED. Terminal states are untouched. Never trust the stored value for display.
 */
function liveStatus(status: string, ready: boolean, hasQa: boolean): string {
  if (!OPEN.includes(status)) return status;
  if (ready) return "READY";
  return status === "IN_QA" || hasQa ? "IN_QA" : "PLANNED";
}

/** Persists the live status when it differs from the stored one. */
export async function currentStatus(r: { id: string; status: string }, ready: boolean): Promise<string> {
  if (!OPEN.includes(r.status)) return r.status;
  return liveStatus(r.status, ready, Boolean(await db.deployment.count({ where: { releaseId: r.id, environment: "QA", status: "SUCCESS" } })));
}
async function syncStatus(r: ReleaseRow, checklist: Checklist): Promise<string> {
  const next = await currentStatus(r, checklist.ready);
  if (next !== r.status) await db.release.update({ where: { id: r.id }, data: { status: next } });
  return next;
}

function logToTickets(ticketIds: string[], userId: string, message: string, oldValue: string | null, newValue: string | null) {
  return Promise.all(ticketIds.map((ticketId) => recordHistory(db, { ticketId, userId, field: "release", oldValue, newValue, message })));
}
const releaseTicketIds = async (releaseId: string) => (await db.releaseTicket.findMany({ where: { releaseId }, select: { ticketId: true } })).map((x) => x.ticketId);

// --- Reads ------------------------------------------------------------------------

export async function listReleases(actor: SessionUser, projectKey: string) {
  const project = await projectByKey(projectKey);
  const rows = await db.release.findMany({
    where: { projectId: project.id },
    include: { _count: { select: { tickets: true } }, deployments: { orderBy: { deployedAt: "desc" } } },
  });
  const live = await Promise.all(rows.map(async (r) => (OPEN.includes(r.status) ? (await checklistFor({ ...r, project: { id: project.id, key: project.key, name: project.name } }, actor)).ready : false)));
  const releases = rows
    .map(({ deployments, _count, notes: _n, ...r }, idx) => {
      const status = liveStatus(r.status, live[idx], deployments.some((d) => d.environment === "QA" && d.status === "SUCCESS"));
      const ok = (env: string) => deployments.find((d) => d.environment === env && d.status === "SUCCESS")?.deployedAt ?? null;
      return {
        ...r, status, ticketCount: _count.tickets, qaDeployedAt: ok("QA"), prodDeployedAt: ok("PROD"),
        migrationPending: r.hasMigration && status === "RELEASED" && !r.migrationRunAt,
      };
    })
    .sort((a, b) => compareDesc(a.version, b.version));
  const prod = releases.find((r) => r.status === "RELEASED") ?? null;
  return {
    project: { id: project.id, key: project.key, name: project.name, qaBranch: project.qaBranch, prodBranch: project.prodBranch, repoUrl: project.repoUrl },
    releases, currentProd: prod ? { id: prod.id, version: prod.version, releasedAt: prod.releasedAt } : null,
    permissions: releasePerms(actor),
  };
}
const compareDesc = (a: string, b: string) => { const x = parseSemver(a)!, y = parseSemver(b)!; for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return y[i] - x[i]; return 0; };

export async function getRelease(actor: SessionUser, id: string) {
  const r = await findRelease(id);
  const [checklist, tickets, deployments, plan, total, wiki] = await Promise.all([
    checklistFor(r, actor),
    db.releaseTicket.findMany({ where: { releaseId: id, ticket: scopeOf(actor) }, include: { ticket: ticketSel }, orderBy: { addedAt: "asc" } }),
    db.deployment.findMany({ where: { releaseId: id }, orderBy: { deployedAt: "desc" } }),
    r.testPlanId ? db.testPlan.findUnique({ where: { id: r.testPlanId }, select: { id: true, key: true, name: true } }) : Promise.resolve(null),
    db.releaseTicket.count({ where: { releaseId: id, ticket: { deletedAt: null } } }),
    db.wikiPage.findFirst({ where: { releaseId: id, deletedAt: null }, select: { id: true, slug: true, title: true } }),
  ]);
  const status = await syncStatus(r, checklist);
  const userIds = [...new Set([r.signedOffById, r.migrationRunById, r.createdById, ...deployments.map((d) => d.deployedById)].filter((x): x is string => Boolean(x)))];
  const users = await db.user.findMany({ where: { id: { in: userIds } }, select: userRef.select });
  const by = (uid: string | null) => users.find((u) => u.id === uid) ?? null;
  return {
    release: {
      ...r, status, signedOffBy: by(r.signedOffById), migrationRunBy: by(r.migrationRunById), createdBy: by(r.createdById), testPlan: plan,
      migrationPending: r.hasMigration && status === "RELEASED" && !r.migrationRunAt,
    },
    tickets: tickets.map((x) => ({ ...x.ticket, addedAt: x.addedAt, shippedTitle: x.shippedTitle, shippedStatus: x.shippedStatus })),
    hiddenTicketCount: Math.max(0, total - tickets.length),
    wikiPage: wiki ? { ...wiki, space: r.project.key } : null,
    deployments: deployments.map((d) => ({ ...d, deployedBy: by(d.deployedById) })),
    checklist,
    permissions: releasePerms(actor),
  };
}

/** Every ticket shipped to PROD in a project, newest release first. Searchable by key or title. */
export async function shippedTickets(actor: SessionUser, projectKey: string, q?: string) {
  const project = await projectByKey(projectKey);
  const term = q?.trim();
  const rows = await db.releaseTicket.findMany({
    where: {
      release: { projectId: project.id, status: "RELEASED" },
      ticket: scopeOf(actor),
      ...(term ? { OR: [{ shippedTitle: { contains: term, mode: "insensitive" } }, { ticket: { key: { contains: term, mode: "insensitive" } } }, { ticket: { title: { contains: term, mode: "insensitive" } } }] } : {}),
    },
    include: { release: { select: { id: true, version: true, releasedAt: true } }, ticket: { select: { key: true, title: true, status: { select: { name: true } } } } },
    take: 500,
  });
  return rows
    .map((x) => ({ key: x.ticket.key, title: x.shippedTitle ?? x.ticket.title, status: x.shippedStatus ?? x.ticket.status.name, releaseId: x.release.id, version: x.release.version, releasedAt: x.release.releasedAt }))
    .sort((a, b) => compareDesc(a.version, b.version) || a.key.localeCompare(b.key));
}

// --- Writes -----------------------------------------------------------------------

async function assertPlan(projectId: string, testPlanId: string | null | undefined) {
  if (!testPlanId) return;
  const plan = await db.testPlan.findFirst({ where: { id: testPlanId, projectId, deletedAt: null } });
  if (!plan) throw badRequest("Test plan not found in this project");
}

export async function createRelease(actor: SessionUser, projectKey: string, input: z.infer<typeof createReleaseSchema>) {
  need(actor, "release.manage");
  const project = await projectByKey(projectKey);
  await assertPlan(project.id, input.testPlanId);
  try {
    const r = await db.release.create({
      data: {
        projectId: project.id, version: input.version, name: input.name || null, notes: input.notes ?? "",
        plannedDate: input.plannedDate ? new Date(input.plannedDate) : null, testPlanId: input.testPlanId || null,
        hasMigration: input.hasMigration ?? false, createdById: actor.id,
      },
    });
    await audit({ userId: actor.id, action: "RELEASE_CREATED", entityType: "Release", entityId: r.id, metadata: { project: project.key, version: r.version } });
    return r;
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw conflict(`Version ${input.version} already exists in ${project.key}`);
    throw e;
  }
}

export async function updateRelease(actor: SessionUser, id: string, patch: z.infer<typeof updateReleaseSchema>) {
  need(actor, "release.manage");
  const r = await findRelease(id);
  const closed = !OPEN.includes(r.status);
  if (closed && (patch.testPlanId !== undefined || patch.hasMigration !== undefined || patch.status)) {
    throw conflict("This release is closed. Only the name, date and notes can change.");
  }
  if (patch.testPlanId !== undefined) await assertPlan(r.projectId, patch.testPlanId);
  const data: Prisma.ReleaseUpdateInput = {};
  if (patch.name !== undefined) data.name = patch.name || null;
  if (patch.plannedDate !== undefined) data.plannedDate = patch.plannedDate ? new Date(patch.plannedDate) : null;
  if (patch.notes !== undefined) data.notes = patch.notes;
  if (patch.hasMigration !== undefined) data.hasMigration = patch.hasMigration;
  if (patch.testPlanId !== undefined) { data.testPlan = patch.testPlanId ? { connect: { id: patch.testPlanId } } : { disconnect: true }; data.signedOffAt = null; data.signedOffById = null; }
  if (patch.status === "IN_QA" && r.status === "PLANNED") data.status = "IN_QA";
  await db.release.update({ where: { id }, data });
  await audit({ userId: actor.id, action: "RELEASE_UPDATED", entityType: "Release", entityId: id, metadata: { version: r.version, fields: Object.keys(patch) } });
  return getRelease(actor, id);
}

export async function deleteRelease(actor: SessionUser, id: string) {
  need(actor, "release.manage");
  const r = await findRelease(id);
  if (r.status !== "PLANNED" || (await db.deployment.count({ where: { releaseId: id } }))) throw conflict("Only a planned release with no deployments can be deleted");
  const ticketIds = await releaseTicketIds(id);
  await logToTickets(ticketIds, actor.id, `Removed from release ${r.version} (release deleted)`, r.version, null);
  await db.release.delete({ where: { id } });
  await audit({ userId: actor.id, action: "RELEASE_DELETED", entityType: "Release", entityId: id, metadata: { project: r.project.key, version: r.version } });
}

export async function addTickets(actor: SessionUser, id: string, keys: string[]) {
  need(actor, "release.manage");
  const r = await findRelease(id);
  if (!OPEN.includes(r.status)) throw conflict(`Release ${r.version} is ${r.status === "RELEASED" ? "released, so its ticket list is locked" : "rolled back. Add the tickets to a newer version"}`);
  const wanted = [...new Set(keys.map((k) => k.toUpperCase()))];
  const tickets = await db.ticket.findMany({ where: { key: { in: wanted }, deletedAt: null }, select: { key: true, id: true, projectId: true, releases: { where: { release: { status: { notIn: ["RELEASED", "ROLLED_BACK"] }, id: { not: id } } }, select: { release: { select: { version: true, status: true } } } } } });
  const missing = wanted.filter((k) => !tickets.some((t) => t.key === k));
  if (missing.length) throw badRequest(`Ticket not found: ${missing.join(", ")}`);
  const foreign = tickets.filter((t) => t.projectId !== r.projectId);
  if (foreign.length) throw badRequest(`Not in project ${r.project.key}: ${foreign.map((t) => t.key).join(", ")}`);
  const taken = tickets.filter((t) => t.releases.length);
  if (taken.length) throw conflict(taken.map((t) => `${t.key} is already in release ${t.releases[0].release.version}`).join("; "));
  const added = await db.releaseTicket.createMany({ data: tickets.map((t) => ({ releaseId: id, ticketId: t.id, addedById: actor.id })), skipDuplicates: true });
  await signOffReset(r);
  await logToTickets(tickets.map((t) => t.id), actor.id, `Added to release ${r.version}`, null, r.version);
  await audit({ userId: actor.id, action: "RELEASE_TICKETS_ADDED", entityType: "Release", entityId: id, metadata: { version: r.version, tickets: wanted } });
  return { added: added.count };
}

export async function removeTickets(actor: SessionUser, id: string, keys: string[]) {
  need(actor, "release.manage");
  const r = await findRelease(id);
  if (!OPEN.includes(r.status)) throw conflict(`Release ${r.version} is ${r.status === "RELEASED" ? "released, so its ticket list is locked" : "rolled back and can no longer change"}`);
  const wanted = [...new Set(keys.map((k) => k.toUpperCase()))];
  const rows = await db.releaseTicket.findMany({ where: { releaseId: id, ticket: { key: { in: wanted } } }, select: { ticketId: true } });
  if (rows.length) {
    await db.releaseTicket.deleteMany({ where: { releaseId: id, ticketId: { in: rows.map((x) => x.ticketId) } } });
    await signOffReset(r);
    await logToTickets(rows.map((x) => x.ticketId), actor.id, `Removed from release ${r.version}`, r.version, null);
    await audit({ userId: actor.id, action: "RELEASE_TICKETS_REMOVED", entityType: "Release", entityId: id, metadata: { version: r.version, tickets: wanted } });
  }
  return { removed: rows.length };
}

/** A sign-off covers the contents it was given on; changing them asks for a new one. */
async function signOffReset(r: ReleaseRow) {
  if (r.signedOffById) await db.release.update({ where: { id: r.id }, data: { signedOffById: null, signedOffAt: null } });
}

export async function signOff(actor: SessionUser, id: string, on: boolean) {
  need(actor, "release.deploy_prod");
  const r = await findRelease(id);
  if (!OPEN.includes(r.status)) throw conflict("This release is closed");
  await db.release.update({ where: { id }, data: on ? { signedOffById: actor.id, signedOffAt: new Date() } : { signedOffById: null, signedOffAt: null } });
  await audit({ userId: actor.id, action: on ? "RELEASE_SIGNED_OFF" : "RELEASE_SIGNOFF_REVOKED", entityType: "Release", entityId: id, metadata: { version: r.version } });
  return getRelease(actor, id);
}

export async function markMigration(actor: SessionUser, id: string) {
  need(actor, "release.deploy_prod");
  const r = await findRelease(id);
  if (!r.hasMigration) throw conflict("This release has no manual migration");
  if (r.status !== "RELEASED") throw conflict("The migration is ticked after the PROD deployment");
  if (r.migrationRunAt) throw conflict("The migration is already marked as run");
  await db.release.update({ where: { id }, data: { migrationRunAt: new Date(), migrationRunById: actor.id } });
  await logToTickets(await releaseTicketIds(id), actor.id, `Migration for ${r.version} run on PROD`, null, r.version);
  await audit({ userId: actor.id, action: "RELEASE_MIGRATION_RUN", entityType: "Release", entityId: id, metadata: { version: r.version } });
  return getRelease(actor, id);
}

/** Records a QA or PROD deployment. PROD must pass the gate; the first success releases the version and locks it. */
export async function recordDeployment(actor: SessionUser, r: ReleaseRow, input: { environment: "QA" | "PROD"; status: "SUCCESS" | "FAILED"; commitSha?: string; notes?: string }, viaCi: boolean) {
  const prod = input.environment === "PROD";
  need(actor, prod ? "release.deploy_prod" : "release.manage");
  if (r.status === "ROLLED_BACK") throw conflict(`Release ${r.version} was rolled back. Create a new version.`);
  if (r.status === "RELEASED" && !prod) throw conflict(`Release ${r.version} is already on PROD`);
  if (prod && input.status === "SUCCESS") {
    const checklist = await checklistFor(r, actor);
    if (!checklist.ready) throw conflict(`Not ready for PROD: ${checklist.items.filter((i) => !i.ok).map((i) => i.reason).join("; ")}`);
  }
  const d = await db.deployment.create({
    data: { releaseId: r.id, environment: input.environment, status: input.status, commitSha: input.commitSha ?? null, notes: input.notes ?? null, deployedById: viaCi ? null : actor.id, source: viaCi ? "CI" : "MANUAL" },
  });
  const ticketIds = await releaseTicketIds(r.id);
  let shipped = false;
  if (input.status === "SUCCESS") {
    if (prod) {
      // updateMany makes "first PROD success" atomic: only one caller flips the status and snapshots.
      const first = await db.release.updateMany({ where: { id: r.id, status: { in: OPEN } }, data: { status: "RELEASED", releasedAt: new Date() } });
      if (first.count) {
        shipped = true;
        const rows = await db.releaseTicket.findMany({ where: { releaseId: r.id }, include: { ticket: { select: { title: true, status: { select: { name: true } } } } } });
        await Promise.all(rows.map((x) => db.releaseTicket.update({ where: { releaseId_ticketId: { releaseId: r.id, ticketId: x.ticketId } }, data: { shippedTitle: x.ticket.title, shippedStatus: x.ticket.status.name } })));
      }
    } else if (r.status === "PLANNED") {
      await db.release.update({ where: { id: r.id }, data: { status: "IN_QA" } });
    }
  }
  await logToTickets(ticketIds, actor.id, `${input.status === "SUCCESS" ? "Shipped" : "Failed to ship"} to ${input.environment} in ${r.version}`, null, `${r.version} ${input.environment}${input.status === "FAILED" ? " (failed)" : ""}`);
  await audit({ userId: actor.id, action: "RELEASE_DEPLOYED", entityType: "Release", entityId: r.id, metadata: { version: r.version, environment: input.environment, status: input.status, commitSha: input.commitSha, source: d.source } });
  if (shipped) await notifyShipped(r.id, viaCi ? null : actor.id); // never throws
  return d;
}

/** Emails the release notes of a released version to the project team. */
export async function emailNotes(actor: SessionUser, id: string) {
  need(actor, "release.manage");
  const r = await findRelease(id);
  if (r.status !== "RELEASED") throw conflict("Release notes can be emailed once the release is on PROD");
  const sent = await emailReleaseNotes(id);
  await audit({ userId: actor.id, action: "RELEASE_NOTES_EMAILED", entityType: "Release", entityId: id, metadata: { version: r.version, recipients: sent } });
  return { sent };
}

export async function rollback(actor: SessionUser, id: string, notes?: string) {
  need(actor, "release.deploy_prod");
  const r = await findRelease(id);
  if (r.status !== "RELEASED") throw conflict("Only a release that is on PROD can be rolled back");
  await db.deployment.create({ data: { releaseId: id, environment: "PROD", status: "ROLLED_BACK", deployedById: actor.id, notes: notes ?? null } });
  await db.release.update({ where: { id }, data: { status: "ROLLED_BACK" } });
  await logToTickets(await releaseTicketIds(id), actor.id, `Rolled back from PROD in ${r.version}`, `${r.version} PROD`, `${r.version} rolled back`);
  await audit({ userId: actor.id, action: "RELEASE_ROLLED_BACK", entityType: "Release", entityId: id, metadata: { version: r.version } });
  return getRelease(actor, id);
}

/** A ticket's releases, for the ticket page: version, status and when it reached PROD. */
export async function releasesOfTicket(actor: SessionUser, ticketId: string) {
  const rows = await db.releaseTicket.findMany({ where: { ticketId }, include: { release: { include: { project: { select: { id: true, key: true, name: true } }, deployments: { where: { environment: "PROD", status: "SUCCESS" }, orderBy: { deployedAt: "asc" }, take: 1 } } } }, orderBy: { addedAt: "desc" } });
  return Promise.all(rows.map(async (x) => ({
    id: x.release.id, version: x.release.version,
    status: OPEN.includes(x.release.status) ? await currentStatus(x.release, (await checklistFor(x.release, actor)).ready) : x.release.status,
    prodDeployedAt: x.release.deployments[0]?.deployedAt ?? null,
  })));
}
