import { createHmac, timingSafeEqual } from "crypto";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { recordHistory } from "@/lib/history";

export const KEY_RE = /\b[A-Z][A-Z0-9]+-\d+\b/g;

export function extractKeys(...texts: (string | null | undefined)[]): string[] {
  return [...new Set(texts.flatMap((t) => t?.match(KEY_RE) ?? []))];
}

/** Checks `X-Hub-Signature-256` ("sha256=<hex>") against the raw body in constant time. */
export function verifySignature(raw: string, header: string | null, secret: string): boolean {
  if (!header?.startsWith("sha256=")) return false;
  const want = createHmac("sha256", secret).update(raw).digest();
  const got = Buffer.from(header.slice(7), "hex");
  return got.length === want.length && timingSafeEqual(got, want);
}

export const sign = (raw: string, secret: string) => "sha256=" + createHmac("sha256", secret).update(raw).digest("hex");

type Link = { sha: string; kind: "COMMIT" | "PULL_REQUEST"; message: string; author: string | null; url: string | null; branch: string | null };

/** Upserts a link for every existing ticket key in `text`. History is written once per distinct `event` text. */
async function linkTickets(keys: string[], l: Link, event: string): Promise<number> {
  if (!keys.length) return 0;
  const tickets = await db.ticket.findMany({ where: { key: { in: keys }, deletedAt: null }, select: { id: true, project: { select: { qaBranch: true, prodBranch: true } } } });
  for (const t of tickets) {
    const data = { message: l.message.slice(0, 500), author: l.author, url: l.url, branch: l.branch };
    // The same sha is pushed to a feature branch first and to qa/prod after the merge. Once it reaches a deploy
    // branch it keeps that branch (and counts as new there); it is never moved back to a feature branch.
    const deploy = l.branch !== null && (l.branch === t.project.qaBranch || l.branch === t.project.prodBranch);
    const upd = l.kind === "PULL_REQUEST" ? data : deploy ? { branch: l.branch, createdAt: new Date() } : {};
    const existing = deploy && l.kind === "COMMIT" ? await db.commitLink.findUnique({ where: { ticketId_sha_kind: { ticketId: t.id, sha: l.sha, kind: l.kind } }, select: { branch: true } }) : null;
    if (existing?.branch === l.branch) continue;
    try {
      await db.commitLink.upsert({ where: { ticketId_sha_kind: { ticketId: t.id, sha: l.sha, kind: l.kind } }, create: { ticketId: t.id, sha: l.sha, kind: l.kind, ...data }, update: upd });
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e; // concurrent delivery of the same event
    }
    if (!(await db.ticketHistory.count({ where: { ticketId: t.id, field: "commit", newValue: event } }))) {
      await recordHistory(db, { ticketId: t.id, field: "commit", newValue: event, message: event });
    }
  }
  return tickets.length;
}

/** "owner/repo#12" stays as is; a bare "12" (older rows, or no repo in the payload) becomes "#12". */
export const prLabel = (id: string) => (id.includes("#") ? id : "#" + id);

const str = (v: unknown) => (typeof v === "string" ? v : "");
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});

/** Handles a verified GitHub delivery. Returns how many ticket links were touched. */
export async function handleGithubEvent(event: string, payload: unknown): Promise<{ handled: boolean; linked: number }> {
  const p = obj(payload);
  let linked = 0;
  if (event === "push") {
    const branch = str(p.ref).replace(/^refs\/heads\//, "") || null;
    if (p.deleted || !Array.isArray(p.commits)) return { handled: true, linked };
    for (const c of p.commits.slice(0, 100)) {
      const commit = obj(c);
      const sha = str(commit.id);
      const message = str(commit.message);
      if (!sha) continue;
      const first = message.split("\n")[0];
      linked += await linkTickets(extractKeys(message, branch), { sha, kind: "COMMIT", message: first, author: str(obj(commit.author).name) || null, url: str(commit.url) || null, branch }, `referenced in commit ${sha.slice(0, 7)}`);
    }
    return { handled: true, linked };
  }
  if (event === "pull_request") {
    const action = str(p.action);
    const pr = obj(p.pull_request);
    const number = pr.number;
    if (typeof number !== "number") return { handled: true, linked };
    const merged = pr.merged === true;
    if (!(["opened", "edited", "reopened"].includes(action) || (action === "closed" && merged))) return { handled: true, linked };
    const head = str(obj(pr.head).ref) || null;
    const keys = extractKeys(str(pr.title), str(pr.body), head);
    // The same PR number exists in every repo, so PRs are keyed "owner/repo#12" (plain "12" when the payload names no repo).
    const repo = str(obj(p.repository).full_name);
    const id = repo ? `${repo}#${number}` : String(number);
    linked += await linkTickets(keys, { sha: id, kind: "PULL_REQUEST", message: str(pr.title), author: str(obj(pr.user).login) || null, url: str(pr.html_url) || null, branch: head }, `PR ${prLabel(id)} ${merged ? "merged" : "opened"}`);
    return { handled: true, linked };
  }
  return { handled: false, linked };
}
