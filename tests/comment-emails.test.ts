import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { createTicket, addComment } from "@/lib/tickets/service";
import type { SessionUser } from "@/lib/rbac";

// Who gets an email when someone comments: the assignee (and reporter/watchers) get "comment_added",
// people @mentioned get "mention" instead (never both), and the author gets nothing.
const db = new PrismaClient();
const stamp = String(Date.now()).slice(-7);
const ids: Record<"author" | "assignee" | "other", string> = { author: "", assignee: "", other: "" };
let author: SessionUser, projectId = "", ticketKey = "", ticketId = "";

const session = (id: string, email: string): SessionUser => ({ id, email, firstName: "Ann", lastName: "Author", avatarUrl: null, jobTitle: null, timeZone: null, phone: null, status: "ACTIVE", teamId: null, teamName: null, managedTeamIds: [], roleId: "r", roleName: "x", permissions: ["*"], prefs: {} });
const mails = async (since: Date) => (await db.emailEvent.findMany({ where: { ticketId, createdAt: { gte: since } }, select: { recipients: true, templateKey: true } }))
  .map((e) => `${e.recipients}:${e.templateKey}`).sort();

beforeAll(async () => {
  const role = await db.role.findUniqueOrThrow({ where: { name: "Employee" } });
  for (const k of Object.keys(ids) as (keyof typeof ids)[]) {
    ids[k] = (await db.user.create({ data: { firstName: `${k}${stamp}`, lastName: "Ce", email: `ce-${k}-${stamp}@t.io`, passwordHash: "x", roleId: role.id, status: "ACTIVE" } })).id;
  }
  author = session(ids.author, `ce-author-${stamp}@t.io`);
  projectId = (await db.project.create({ data: { key: `CE${stamp}`, name: "Comment emails" } })).id;
  const typeId = (await db.ticketType.findFirstOrThrow({ where: { name: { not: "Sub-task" } } })).id;
  const t = await createTicket(author, { projectId, typeId, title: "Mail me", assigneeId: ids.assignee });
  ticketKey = t.key; ticketId = t.id;
});
afterAll(async () => {
  // sends are fire-and-forget; let them record their result before the rows go
  for (let i = 0; i < 50 && (await db.emailEvent.count({ where: { ticketId, status: "PENDING", attempts: 0 } })); i++) await new Promise((r) => setTimeout(r, 100));
  await db.emailEvent.deleteMany({ where: { ticketId } });
  await db.notification.deleteMany({ where: { ticketId } });
  await db.comment.deleteMany({ where: { ticketId } });
  await db.ticketHistory.deleteMany({ where: { ticketId } });
  await db.ticketWatcher.deleteMany({ where: { ticketId } });
  await db.ticket.deleteMany({ where: { projectId } });
  await db.project.delete({ where: { id: projectId } });
  await db.auditLog.deleteMany({ where: { userId: { in: Object.values(ids) } } });
  await db.user.deleteMany({ where: { id: { in: Object.values(ids) } } });
  await db.$disconnect();
});

describe("comment emails", () => {
  it("emails the assignee when someone comments on their ticket, not the author", async () => {
    const since = new Date();
    await addComment(author, ticketKey, "<p>Any update?</p>");
    expect(await mails(since)).toEqual([`ce-assignee-${stamp}@t.io:comment_added`]);
  });

  it("emails a mentioned person once, with the mention email (also when they are the assignee)", async () => {
    const since = new Date();
    await addComment(author, ticketKey, `<p>@ce-other-${stamp} and @ce-assignee-${stamp} please look</p>`);
    expect(await mails(since)).toEqual([`ce-assignee-${stamp}@t.io:mention`, `ce-other-${stamp}@t.io:mention`]);
  });

  it("does not email you for mentioning yourself", async () => {
    const since = new Date();
    await addComment(author, ticketKey, `<p>note to self @ce-author-${stamp}</p>`);
    expect(await mails(since)).toEqual([`ce-assignee-${stamp}@t.io:comment_added`]);
  });
});
