/** Pure release rules: semver, ordering, the PROD readiness checklist and draft notes. No DB, so it also runs in the browser. */
import type { OutcomeCounts } from "@/lib/testcases/rules";

export type Semver = [number, number, number];

/** Strict MAJOR.MINOR.PATCH, no prefix, no leading zeros. */
export function parseSemver(v: string): Semver | null {
  const m = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(v);
  if (!m) return null;
  const parts = [Number(m[1]), Number(m[2]), Number(m[3])];
  return parts.every((n) => Number.isSafeInteger(n)) ? (parts as Semver) : null;
}

export function compareSemver(a: string, b: string): number {
  const x = parseSemver(a), y = parseSemver(b);
  if (!x || !y) throw new Error("Not a semver version");
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

export type Check = { ok: boolean; reason: string };

/**
 * May `version` ship to PROD, given the versions already RELEASED in the project?
 * Yes when it is higher than all of them, or it is a hotfix: same MAJOR.MINOR as a released
 * version and a higher PATCH than every released version on that line (1.4.1 after 1.5.0 is fine).
 */
export function versionOrderCheck(version: string, released: string[]): Check {
  const v = parseSemver(version);
  if (!v) return { ok: false, reason: `"${version}" is not MAJOR.MINOR.PATCH` };
  const others = released.filter((r) => parseSemver(r));
  if (!others.length) return { ok: true, reason: "No earlier release" };
  const highest = others.reduce((a, b) => (compareSemver(a, b) >= 0 ? a : b));
  if (compareSemver(version, highest) > 0) return { ok: true, reason: `Higher than the latest release ${highest}` };
  const line = others.filter((r) => { const p = parseSemver(r)!; return p[0] === v[0] && p[1] === v[1]; });
  if (line.length) {
    const top = line.reduce((a, b) => (compareSemver(a, b) >= 0 ? a : b));
    if (compareSemver(version, top) > 0) return { ok: true, reason: `Hotfix on ${v[0]}.${v[1]}.x, after ${top}` };
  }
  return { ok: false, reason: `${version} is not higher than the latest release ${highest}` };
}

export type ChecklistItem = { id: "status" | "order" | "tickets" | "links" | "plan" | "signoff"; label: string } & Check;
export type Checklist = { ready: boolean; items: ChecklistItem[] };

export type ChecklistInput = {
  status: string;
  version: string;
  releasedVersions: string[];
  /** hidden: the viewer may not see this ticket, so it is only counted, never named */
  tickets: { key: string; statusCategory: string; hidden?: boolean }[];
  /** "key is blocked by an open ticket": one entry per open blocker; hidden = the viewer may not see the blocker or the blocked ticket, so it is only counted */
  blockedBy?: { key: string; blocker: string; hidden?: boolean }[];
  /** null = no test plan linked */
  plan: { key: string; counts: OutcomeCounts } | null;
  signedOff: boolean;
};

/** Everything that must hold before a release may go to PROD. One list for the UI, the gate and the deploy call. */
export function computeChecklist(i: ChecklistInput): Checklist {
  const items: ChecklistItem[] = [];
  const add = (id: ChecklistItem["id"], label: string, c: Check) => items.push({ id, label, ...c });

  add("status", "Release is open", i.status === "ROLLED_BACK"
    ? { ok: false, reason: "This version was rolled back. Create a new version." }
    : { ok: true, reason: i.status === "RELEASED" ? "Already released" : "Open" });

  // A released version can be redeployed; it must not fail the order rule against itself.
  add("order", "Version order", i.status === "RELEASED" ? { ok: true, reason: "Already released" } : versionOrderCheck(i.version, i.releasedVersions));

  const open = i.tickets.filter((t) => t.statusCategory !== "DONE");
  const named = open.filter((t) => !t.hidden), unseen = open.length - named.length;
  add("tickets", "All tickets are done", !i.tickets.length
    ? { ok: false, reason: "The release has no tickets" }
    : open.length ? { ok: false, reason: `${open.length} not done: ${[...named.slice(0, 5).map((t) => t.key), ...(named.length > 5 ? ["..."] : []), ...(unseen ? [`${unseen} you can't see`] : [])].join(", ")}` }
    : { ok: true, reason: `${i.tickets.length} done` });

  const blocks = i.blockedBy ?? [];
  const seenBlocks = blocks.filter((b) => !b.hidden), unseenBlocks = blocks.length - seenBlocks.length;
  add("links", "No ticket in the release is blocked by an open ticket", blocks.length
    ? { ok: false, reason: `${blocks.length} blocked: ${[...seenBlocks.slice(0, 5).map((b) => `${b.key} by ${b.blocker}`), ...(seenBlocks.length > 5 ? ["..."] : []), ...(unseenBlocks ? [`${unseenBlocks} blocking link${unseenBlocks === 1 ? "" : "s"} involving tickets you can't see`] : [])].join(", ")}` }
    : { ok: true, reason: "Nothing is blocked" });

  if (i.plan) {
    const c = i.plan.counts;
    const bad = c.FAIL + c.BLOCKED + c.NOT_RUN;
    add("plan", `Test plan ${i.plan.key} passed`, !c.total
      ? { ok: false, reason: "The plan has no test points" }
      : bad ? { ok: false, reason: `${c.FAIL} failed, ${c.BLOCKED} blocked, ${c.NOT_RUN} not run` }
      : { ok: true, reason: `${c.PASS} passed, ${c.SKIPPED} skipped` });
  } else add("plan", "Test plan", { ok: true, reason: "No test plan linked" });

  add("signoff", "Signed off for PROD", i.signedOff ? { ok: true, reason: "Signed off" } : { ok: false, reason: "Waiting for sign-off" });
  return { ready: items.every((x) => x.ok), items };
}

/** Markdown release notes grouped as Features / Fixes / Other, from ticket type names. */
export function draftNotes(tickets: { key: string; title: string; typeName: string }[]): string {
  const group = (t: { typeName: string }) => {
    const n = t.typeName.toLowerCase();
    return /bug/.test(n) ? "Fixes" : /story|feature|epic/.test(n) ? "Features" : "Other";
  };
  return ["Features", "Fixes", "Other"]
    .map((g) => {
      const rows = tickets.filter((t) => group(t) === g);
      return rows.length ? `## ${g}\n\n${rows.map((t) => `- ${t.key} ${t.title}`).join("\n")}` : "";
    })
    .filter(Boolean)
    .join("\n\n");
}
