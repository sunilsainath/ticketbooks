import { db } from "@/lib/db";
import { notFound } from "@/lib/errors";
import { can, ticketScopeFor, type SessionUser } from "@/lib/rbac";
import { countOutcomes } from "@/lib/testcases/rules";
import { assertCanViewTicket, getTicketOr404 } from "@/lib/tickets/service";
import { checklistFor, currentStatus, findRelease } from "./service";
import { parseSemver } from "./rules";
import { KEY_RE, prLabel } from "@/lib/git/github";
import { HIDDEN_TICKET } from "@/lib/tickets/links";

const DAY = 86400000;
const OPEN = ["PLANNED", "IN_QA", "READY"];
const scopeOf = (u: SessionUser) => ({ deletedAt: null, ...ticketScopeFor(u) });
/** Counts-only reports may cover every ticket for people who manage a team/org/project; everyone else sees their own scope. */
const countScope = (u: SessionUser) => (["report.view.team", "report.view.all", "project.manage"].some((p) => can(u, p)) ? { deletedAt: null } : scopeOf(u));
const cmpDesc = (a: string, b: string) => { const x = parseSemver(a)!, y = parseSemver(b)!; for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return y[i] - x[i]; return 0; };
const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return +(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2).toFixed(1); };

async function projectOr404(key: string) {
  const p = await db.project.findUnique({ where: { key: key.toUpperCase() } });
  if (!p) throw notFound("Project not found");
  return p;
}

/** Commit text can name other tickets. Keys of tickets that exist but the viewer cannot see are replaced. */
async function redactKeys(actor: SessionUser, texts: (string | null)[]): Promise<(s: string | null) => string | null> {
  const keys = [...new Set(texts.flatMap((t) => t?.match(KEY_RE) ?? []))];
  if (!keys.length) return (s) => s;
  const [all, visible] = await Promise.all([
    db.ticket.findMany({ where: { key: { in: keys }, deletedAt: null }, select: { key: true } }),
    db.ticket.findMany({ where: { key: { in: keys }, ...scopeOf(actor) }, select: { key: true } }),
  ]);
  const seen = new Set(visible.map((t) => t.key));
  const hidden = new Set(all.map((t) => t.key).filter((k) => !seen.has(k)));
  return (s) => (s === null || !hidden.size ? s : s.replace(KEY_RE, (k) => (hidden.has(k) ? HIDDEN_TICKET : k)));
}

// --- Development (commits / PRs) ------------------------------------------------------

export async function commitsOfTicket(actor: SessionUser, key: string) {
  const t = await getTicketOr404(key);
  await assertCanViewTicket(actor, t.id);
  const [links, events] = await Promise.all([
    db.commitLink.findMany({ where: { ticketId: t.id }, orderBy: { createdAt: "desc" } }),
    db.ticketHistory.findMany({ where: { ticketId: t.id, field: "commit", newValue: { startsWith: "PR " } }, orderBy: { createdAt: "asc" }, select: { newValue: true } }),
  ]);
  const prState = (n: string) => events.filter((e) => e.newValue?.startsWith(`PR ${prLabel(n)} `)).map((e) => e.newValue!.split(" ").pop()!).pop() ?? null;
  const red = await redactKeys(actor, links.flatMap((l) => [l.message, l.branch]));
  return { commits: links.map((l) => ({ id: l.id, kind: l.kind, sha: l.sha, shortSha: l.kind === "COMMIT" ? l.sha.slice(0, 7) : prLabel(l.sha), message: red(l.message)!, author: l.author, url: l.url, branch: red(l.branch), createdAt: l.createdAt, state: l.kind === "PULL_REQUEST" ? prState(l.sha) : null })) };
}

/** Visible tickets with commits on the QA or PROD branch since the last PROD release that are in no release yet. */
export async function suggestTickets(actor: SessionUser, releaseId: string) {
  const r = await findRelease(releaseId);
  const project = await db.project.findUniqueOrThrow({ where: { id: r.projectId } });
  const branches = [project.qaBranch, project.prodBranch].filter((b): b is string => Boolean(b));
  if (!branches.length) return { since: null, branches, tickets: [] };
  const last = await db.release.findFirst({ where: { projectId: r.projectId, status: "RELEASED", releasedAt: { not: null } }, orderBy: { releasedAt: "desc" }, select: { releasedAt: true } });
  const since = last?.releasedAt ?? null;
  const tickets = await db.ticket.findMany({
    where: { projectId: r.projectId, ...scopeOf(actor), releases: { none: {} }, commits: { some: { kind: "COMMIT", branch: { in: branches }, ...(since ? { createdAt: { gt: since } } : {}) } } },
    select: { key: true, title: true, status: { select: { name: true } }, commits: { where: { kind: "COMMIT", branch: { in: branches } }, orderBy: { createdAt: "desc" }, select: { sha: true, message: true, createdAt: true, branch: true } } },
    take: 100,
  });
  const red = await redactKeys(actor, tickets.map((t) => t.commits[0].message));
  return { since, branches, tickets: tickets.map((t) => ({ key: t.key, title: t.title, status: t.status.name, commits: t.commits.length, lastCommit: { sha: t.commits[0].sha.slice(0, 7), message: red(t.commits[0].message)!, at: t.commits[0].createdAt, branch: t.commits[0].branch } })) };
}

// --- Release report ---------------------------------------------------------------------

export async function releaseReport(actor: SessionUser, projectKey: string) {
  const project = await projectOr404(projectKey);
  const scope = countScope(actor);
  const releases = await db.release.findMany({
    where: { projectId: project.id }, include: { deployments: { where: { environment: "QA", status: "SUCCESS" }, orderBy: { deployedAt: "asc" }, take: 1 } },
  });
  const rows = await Promise.all(releases.map(async (r) => {
    const [tickets, escaped] = await Promise.all([
      db.releaseTicket.findMany({ where: { releaseId: r.id, ticket: scope }, select: { addedAt: true, ticket: { select: { createdAt: true, type: { select: { name: true } } } } } }),
      db.ticket.findMany({ where: { foundInReleaseId: r.id, ...scope }, select: { id: true } }),
    ]);
    const byType: Record<string, number> = {};
    for (const x of tickets) byType[x.ticket.type.name] = (byType[x.ticket.type.name] ?? 0) + 1;
    const stamps = [r.deployments[0]?.deployedAt, r.plannedDate].filter((d): d is Date => Boolean(d)).map((d) => d.getTime());
    const baseline = stamps.length ? Math.min(...stamps) : null;
    const cycle = r.releasedAt ? tickets.map((x) => (r.releasedAt!.getTime() - x.ticket.createdAt.getTime()) / DAY) : [];
    return {
      id: r.id, version: r.version, status: r.status, releasedAt: r.releasedAt, plannedDate: r.plannedDate,
      ticketCount: tickets.length, byType,
      scopeAdded: baseline === null ? 0 : tickets.filter((x) => x.addedAt.getTime() > baseline).length,
      cycleTimeDays: median(cycle), escapedDefects: escaped.length,
    };
  }));
  return { project: { id: project.id, key: project.key, name: project.name }, releases: rows.sort((a, b) => cmpDesc(a.version, b.version)), aggregate: !("OR" in scope) };
}

// --- Project health ---------------------------------------------------------------------

export async function projectHealth(actor: SessionUser, projectKey: string) {
  const project = await projectOr404(projectKey);
  const scope = { projectId: project.id, ...countScope(actor) };
  const notDone = { status: { category: { not: "DONE" } } };
  const [prod, open, overdue, sla, plan, bugs, migration] = await Promise.all([
    db.release.findFirst({ where: { projectId: project.id, status: "RELEASED" }, orderBy: { releasedAt: "desc" }, select: { id: true, version: true, releasedAt: true } }),
    db.release.findMany({ where: { projectId: project.id, status: { in: OPEN } } }),
    db.ticket.count({ where: { ...scope, ...notDone, dueDate: { lt: new Date() } } }),
    db.ticket.count({ where: { ...scope, ...notDone, slaFlaggedAt: { not: null } } }),
    db.testPlan.findFirst({ where: { projectId: project.id, deletedAt: null }, orderBy: { createdAt: "desc" }, select: { id: true, key: true, name: true } }),
    db.ticket.groupBy({ by: ["componentId"], where: { ...scope, ...notDone, type: { name: "Bug" } }, _count: true }),
    db.release.findMany({ where: { projectId: project.id, status: "RELEASED", hasMigration: true, migrationRunAt: null }, select: { version: true } }),
  ]);
  const next = open.sort((a, b) => cmpDesc(b.version, a.version))[0] ?? null; // lowest open version first
  const [openRelease, points, comps] = await Promise.all([
    next ? (async () => { const full = await findRelease(next.id); const c = await checklistFor(full, actor); const st = await currentStatus(next, c.ready); return { id: next.id, version: next.version, status: st, ready: c.ready, failing: c.items.filter((i) => !i.ok).length, plannedDate: next.plannedDate }; })() : null,
    plan ? db.testPoint.findMany({ where: { suite: { planId: plan.id }, testCase: { deletedAt: null } }, select: { lastResult: true } }) : [],
    db.component.findMany({ where: { projectId: project.id }, select: { id: true, name: true } }),
  ]);
  const counts = countOutcomes(points);
  const run = counts.total - counts.NOT_RUN;
  return {
    project: { key: project.key, name: project.name },
    latestProd: prod ? { ...prod, daysAgo: prod.releasedAt ? Math.floor((Date.now() - prod.releasedAt.getTime()) / DAY) : null } : null,
    openRelease, overdue, slaBreaches: sla,
    testPlan: plan ? { ...plan, counts, passRate: run ? Math.round((counts.PASS / run) * 100) : null } : null,
    openBugsByComponent: bugs.map((b) => ({ component: comps.find((c) => c.id === b.componentId)?.name ?? "No component", count: b._count })).sort((a, b) => b.count - a.count),
    migrationPending: migration.map((m) => m.version),
  };
}

// --- Calendar ---------------------------------------------------------------------------

/** Releases (all non-archived projects) dated inside [from, to), plus every open release for the "upcoming" list. */
export async function releaseCalendar(actor: SessionUser, q: { project?: string; from?: Date; to?: Date }) {
  const now = new Date();
  const from = q.from ?? new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const to = q.to ?? new Date(now.getFullYear(), now.getMonth() + 3, 1);
  const rows = await db.release.findMany({
    where: {
      project: { archived: false, ...(q.project ? { key: q.project.toUpperCase() } : {}) },
      OR: [{ status: { in: OPEN } }, { releasedAt: { gte: from, lt: to } }, { plannedDate: { gte: from, lt: to } }],
    },
    include: { project: { select: { key: true, name: true } }, _count: { select: { tickets: true } } },
  });
  const shaped = await Promise.all(rows.map(async (r) => {
    const status = OPEN.includes(r.status) ? await currentStatus(r, (await checklistFor({ ...r, project: { id: r.projectId, ...r.project } }, actor)).ready) : r.status;
    return { id: r.id, projectKey: r.project.key, projectName: r.project.name, version: r.version, name: r.name, status, plannedDate: r.plannedDate, releasedAt: r.releasedAt, date: r.releasedAt ?? r.plannedDate, ticketCount: r._count.tickets };
  }));
  const t = (d: Date | null) => (d ? d.getTime() : Infinity);
  const inWin = (d: Date | null) => d !== null && d >= from && d < to;
  return {
    from, to,
    releases: shaped.filter((r) => inWin(r.date)).sort((a, b) => t(a.date) - t(b.date)),
    upcoming: shaped.filter((r) => OPEN.includes(r.status)).sort((a, b) => t(a.plannedDate) - t(b.plannedDate) || a.projectKey.localeCompare(b.projectKey)),
  };
}
