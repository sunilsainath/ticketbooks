import { db } from "@/lib/db";
import { conflict } from "@/lib/errors";
import { notify } from "@/lib/notify";
import { queueEmail } from "@/lib/email/send";
import { renderEmail } from "@/lib/email/templates";
import { APP_URL } from "@/lib/config";
import { markdownToPlain } from "@/lib/utils";

/**
 * One in-app notification and one email per user for a release that just reached PROD, listing the tickets
 * they are involved in (assignee, reporter or watcher). Those are exactly the tickets ticketScopeFor lets
 * them see, so nothing outside their visibility is named. Failures are logged, never thrown.
 */
export async function notifyShipped(releaseId: string, actorId: string | null) {
  try {
    const r = await db.release.findUnique({ where: { id: releaseId }, include: { project: { select: { key: true } } } });
    if (!r) return;
    const rows = await db.releaseTicket.findMany({
      where: { releaseId, ticket: { deletedAt: null } },
      select: { ticket: { select: { id: true, key: true, title: true, assigneeId: true, reporterId: true, watchers: { select: { userId: true } } } } },
    });
    const byUser = new Map<string, { id: string; key: string; title: string }[]>();
    for (const { ticket: t } of rows) {
      for (const uid of new Set([t.assigneeId, t.reporterId, ...t.watchers.map((w) => w.userId)])) {
        if (uid && uid !== actorId) byUser.set(uid, [...(byUser.get(uid) ?? []), t]);
      }
    }
    const users = await db.user.findMany({ where: { id: { in: [...byUser.keys()] }, status: "ACTIVE" }, select: { id: true, email: true } });
    await Promise.all(users.map(async (u) => {
      const ts = byUser.get(u.id)!;
      const list = ts.map((t) => t.key).join(", ");
      const body = `${list} shipped in ${r.version}`;
      await notify({ userIds: [u.id], actorId, type: "RELEASE_SHIPPED", title: `${r.project.key} ${r.version} is on PROD`, body, ticketId: ts[0].id });
      const email = await renderEmail("release_shipped", { project_key: r.project.key, version: r.version, tickets: ts.map((t) => `${t.key} ${t.title}`).join("\n"), release_url: `${APP_URL}/projects/${r.project.key}/releases/${r.version}` });
      await queueEmail({ to: u.email, templateKey: "release_shipped", ...email, ticketId: ts[0].id });
    }));
  } catch (e) {
    console.error("[releases] shipped notification failed:", e instanceof Error ? e.message : e);
  }
}

/** Markdown to plain text that keeps line breaks and list bullets (emails are escaped, never raw HTML). */
export function notesToText(md: string): string {
  return md.split(/\r?\n/).map((line) => {
    const t = markdownToPlain(line);
    return t && /^\s*([-*+]|\d+[.)])\s+/.test(line) ? `- ${t}` : t;
  }).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Emails the release notes to the project's lead, team and members. Returns the number of recipients. */
export async function emailReleaseNotes(releaseId: string): Promise<number> {
  const r = await db.release.findUniqueOrThrow({ where: { id: releaseId }, include: { project: { include: { lead: true, team: { include: { members: true } }, members: { include: { user: true } } } } } });
  const people = [r.project.lead, ...(r.project.team?.members ?? []), ...r.project.members.map((m) => m.user)].filter((u): u is NonNullable<typeof u> => Boolean(u) && u!.status === "ACTIVE");
  const emails = [...new Set(people.map((u) => u.email))];
  if (!emails.length) throw conflict("This project has no lead, team or members to email");
  const body = notesToText(r.notes) || "No release notes were written for this version.";
  const mail = await renderEmail("release_notes", { project_key: r.project.key, version: r.version, notes: body, release_url: `${APP_URL}/projects/${r.project.key}/releases/${r.version}` });
  await Promise.all(emails.map((to) => queueEmail({ to, templateKey: "release_notes", ...mail })));
  return emails.length;
}
