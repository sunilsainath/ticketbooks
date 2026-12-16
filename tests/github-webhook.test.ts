import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { PrismaClient } from "@prisma/client";
import { POST } from "@/app/api/webhooks/github/route";
import { extractKeys, sign } from "@/lib/git/github";
import { createTicket } from "@/lib/tickets/service";
import { commitsOfTicket, suggestTickets } from "@/lib/releases/insights";
import * as rel from "@/lib/releases/service";
import type { SessionUser } from "@/lib/rbac";

const db = new PrismaClient();
const stamp = String(Date.now()).slice(-7);
const SECRET = "test-secret";
let admin: SessionUser, projectId = "", projectKey = "", ticketKey = "", ticketKey2 = "";

const actor = (id: string): SessionUser => ({
  id, email: `${id}@t.io`, firstName: "T", lastName: "U", avatarUrl: null, jobTitle: null, timeZone: null, phone: null,
  status: "ACTIVE", teamId: null, teamName: null, managedTeamIds: [], roleId: "r", roleName: "x", permissions: ["*"], prefs: {},
});
const send = (event: string, payload: unknown, opts: { secret?: string | null; sig?: string } = {}) => {
  const raw = JSON.stringify(payload);
  const headers: Record<string, string> = { "x-github-event": event, "content-type": "application/json" };
  const s = opts.sig ?? (opts.secret === null ? undefined : sign(raw, opts.secret ?? SECRET));
  if (s) headers["x-hub-signature-256"] = s;
  return POST(new Request("http://localhost/api/webhooks/github", { method: "POST", headers, body: raw }));
};
const push = (sha: string, message: string, ref = "refs/heads/main") => ({ ref, commits: [{ id: sha, message, url: `https://github.com/o/r/commit/${sha}`, author: { name: "Dev One", email: "dev@secret.io" } }] });
const commitHistory = (key: string) => db.ticketHistory.findMany({ where: { ticket: { key }, field: "commit" } });

beforeAll(async () => {
  process.env.GITHUB_WEBHOOK_SECRET = SECRET;
  const role = await db.role.findUniqueOrThrow({ where: { name: "Employee" } });
  const u = await db.user.create({ data: { firstName: "T", lastName: "gh", email: `gh-${stamp}@t.io`, passwordHash: "x", roleId: role.id, status: "ACTIVE" } });
  admin = actor(u.id);
  projectKey = `GH${stamp}`;
  const p = await db.project.create({ data: { key: projectKey, name: "GH scratch", qaBranch: "qa", prodBranch: "main" } });
  projectId = p.id;
  const typeId = (await db.ticketType.findFirstOrThrow({ where: { isSubtask: false } })).id;
  ticketKey = (await createTicket(admin, { projectId, typeId, title: "Scratch one" })).key;
  ticketKey2 = (await createTicket(admin, { projectId, typeId, title: "Scratch two" })).key;
});
afterEach(() => { process.env.GITHUB_WEBHOOK_SECRET = SECRET; });
afterAll(async () => {
  await db.release.deleteMany({ where: { projectId } });
  await db.ticket.deleteMany({ where: { projectId } });
  await db.project.deleteMany({ where: { id: projectId } });
  await db.auditLog.deleteMany({ where: { userId: admin.id } });
  await db.user.deleteMany({ where: { id: admin.id } });
  await db.$disconnect();
});

describe("auth", () => {
  it("503 when the secret is not configured", async () => {
    delete process.env.GITHUB_WEBHOOK_SECRET;
    expect((await send("ping", {})).status).toBe(503);
  });
  it("401 without or with a bad signature", async () => {
    expect((await send("ping", {}, { secret: null })).status).toBe(401);
    expect((await send("ping", {}, { secret: "wrong" })).status).toBe(401);
    expect((await send("ping", {}, { sig: "sha256=zz" })).status).toBe(401);
  });
  it("answers a signed ping", async () => { expect((await send("ping", { zen: "x" })).status).toBe(200); });
});

describe("push", () => {
  it("extracts keys", () => { expect(extractKeys("fix ABC-12 and X9-3, not abc-5 or A-1", "ABC-12")).toEqual(["ABC-12", "X9-3"]); });
  it("links commits idempotently and records history", async () => {
    const body = push("a".repeat(40), `${ticketKey} fix login\n\nlong body ${ticketKey2}`, "refs/heads/qa");
    expect((await send("push", body)).status).toBe(200);
    expect((await send("push", body)).status).toBe(200);
    const links = await db.commitLink.findMany({ where: { ticket: { key: { in: [ticketKey, ticketKey2] } } } });
    expect(links).toHaveLength(2);
    expect(links[0]).toMatchObject({ kind: "COMMIT", author: "Dev One", branch: "qa", message: `${ticketKey} fix login` });
    expect(JSON.stringify(links)).not.toContain("secret.io");
    const h = await commitHistory(ticketKey);
    expect(h).toHaveLength(1);
    expect(h[0].newValue).toBe("referenced in commit aaaaaaa");
  });
  it("ignores unknown keys and tolerates junk", async () => {
    expect((await send("push", push("b".repeat(40), "NOPE-1 nothing"))).status).toBe(200);
    expect((await send("push", { ref: "refs/heads/x" })).status).toBe(200);
    expect(await db.commitLink.count({ where: { sha: "b".repeat(40) } })).toBe(0);
  });
});

describe("pull_request", () => {
  const pr = (action: string, merged = false) => ({ action, pull_request: { number: 12, title: `${ticketKey} add thing`, body: `also ${ticketKey2}`, html_url: "https://github.com/o/r/pull/12", merged, head: { ref: "feature/x" }, user: { login: "dev1" } } });
  it("opened then merged, idempotent", async () => {
    await send("pull_request", pr("opened"));
    await send("pull_request", pr("opened"));
    await send("pull_request", pr("closed", true));
    await send("pull_request", pr("closed", true));
    await send("pull_request", pr("closed", false)); // closed unmerged: ignored
    const links = await db.commitLink.findMany({ where: { kind: "PULL_REQUEST", ticket: { key: ticketKey } } });
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ sha: "12", branch: "feature/x", url: "https://github.com/o/r/pull/12", author: "dev1" });
    const msgs = (await commitHistory(ticketKey)).map((x) => x.newValue).filter((v) => v?.startsWith("PR")).sort();
    expect(msgs).toEqual(["PR #12 merged", "PR #12 opened"]);
    const view = await commitsOfTicket(admin, ticketKey);
    expect(view.commits.find((c) => c.kind === "PULL_REQUEST")).toMatchObject({ shortSha: "#12", state: "merged" });
  });
  it("keeps the same PR number in two repos apart", async () => {
    const inRepo = (repo: string, action: string, merged = false) => ({ ...pr(action, merged), repository: { full_name: repo }, pull_request: { ...pr(action, merged).pull_request, number: 7, html_url: `https://github.com/${repo}/pull/7` } });
    await send("pull_request", inRepo("o/api", "opened"));
    await send("pull_request", inRepo("o/web", "closed", true));
    const links = await db.commitLink.findMany({ where: { kind: "PULL_REQUEST", ticket: { key: ticketKey }, sha: { contains: "#7" } }, orderBy: { sha: "asc" } });
    expect(links.map((l) => l.sha)).toEqual(["o/api#7", "o/web#7"]);
    const view = await commitsOfTicket(admin, ticketKey);
    const byLabel = Object.fromEntries(view.commits.filter((c) => c.kind === "PULL_REQUEST").map((c) => [c.shortSha, c.state]));
    expect(byLabel).toMatchObject({ "o/api#7": "opened", "o/web#7": "merged" });
  });
});

describe("suggest from commits", () => {
  it("lists visible tickets with qa/prod commits that are in no release", async () => {
    const r = await rel.createRelease(admin, projectKey, { version: "1.0.0" });
    let s = await suggestTickets(admin, r.id);
    expect(s.tickets.map((t) => t.key)).toEqual([ticketKey, ticketKey2].sort());
    await rel.addTickets(admin, r.id, [ticketKey]);
    s = await suggestTickets(admin, r.id);
    expect(s.tickets.map((t) => t.key)).toEqual([ticketKey2]);
    const stranger = { ...admin, id: "nobody-here", permissions: [] as string[] };
    expect((await suggestTickets(stranger, r.id)).tickets).toHaveLength(0);
  });
});

describe("feature branch then QA, and hidden keys", () => {
  it("a sha first pushed on a feature branch is suggested once it reaches qa, and never moves back", async () => {
    const t = await createTicket(admin, { projectId, typeId: (await db.ticketType.findFirstOrThrow({ where: { isSubtask: false } })).id, title: "Flow" });
    const sha = "c".repeat(40);
    await send("push", push(sha, `${t.key} work`, "refs/heads/feature/x"));
    const r = await rel.createRelease(admin, projectKey, { version: "1.1.0" });
    expect((await suggestTickets(admin, r.id)).tickets.map((x) => x.key)).not.toContain(t.key);
    await send("push", push(sha, `${t.key} work`, "refs/heads/qa"));
    expect((await suggestTickets(admin, r.id)).tickets.map((x) => x.key)).toContain(t.key);
    await send("push", push(sha, `${t.key} work`, "refs/heads/feature/x"));
    expect((await db.commitLink.findFirstOrThrow({ where: { sha } })).branch).toBe("qa");
  });
  it("redacts keys of tickets the viewer cannot see", async () => {
    const typeId = (await db.ticketType.findFirstOrThrow({ where: { isSubtask: false } })).id;
    const mine = await createTicket(admin, { projectId, typeId, title: "Mine" });
    const secret = await createTicket(admin, { projectId, typeId, title: "Secret" });
    const role = await db.role.findUniqueOrThrow({ where: { name: "Employee" } });
    const v = await db.user.create({ data: { firstName: "T", lastName: "viewer", email: `ghv-${stamp}@t.io`, passwordHash: "x", roleId: role.id, status: "ACTIVE" } });
    try {
      await db.ticketWatcher.create({ data: { ticketId: mine.id, userId: v.id } });
      await send("push", push("d".repeat(40), `${mine.key} and ${secret.key} together`, `refs/heads/feature/${secret.key}`));
      expect((await commitsOfTicket(admin, mine.key)).commits[0].message).toContain(secret.key);
      const seen = (await commitsOfTicket({ ...admin, id: v.id, permissions: [] }, mine.key)).commits[0];
      expect(seen.message).toBe(`${mine.key} and a ticket you don't have access to together`);
      expect(seen.branch).not.toContain(secret.key);
    } finally {
      await db.ticketWatcher.deleteMany({ where: { userId: v.id } });
      await db.user.deleteMany({ where: { id: v.id } });
    }
  });
});
