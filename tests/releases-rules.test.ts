import { describe, it, expect } from "vitest";
import { compareSemver, computeChecklist, draftNotes, parseSemver, versionOrderCheck } from "@/lib/releases/rules";

const counts = (o: Partial<Record<"PASS" | "FAIL" | "BLOCKED" | "SKIPPED" | "NOT_RUN", number>>) => {
  const c = { PASS: 0, FAIL: 0, BLOCKED: 0, SKIPPED: 0, NOT_RUN: 0, ...o };
  return { ...c, total: c.PASS + c.FAIL + c.BLOCKED + c.SKIPPED + c.NOT_RUN };
};

describe("semver", () => {
  it("accepts only strict MAJOR.MINOR.PATCH", () => {
    expect(parseSemver("1.4.0")).toEqual([1, 4, 0]);
    for (const bad of ["v1.4.0", "1.4", "1.4.0-rc1", "01.4.0", "1.4.0.1", "a.b.c", "", "1.4.x"]) expect(parseSemver(bad)).toBeNull();
  });
  it("compares numerically, not as text", () => {
    expect(compareSemver("1.10.0", "1.9.0")).toBe(1);
    expect(compareSemver("2.0.0", "10.0.0")).toBe(-1);
    expect(compareSemver("1.4.0", "1.4.0")).toBe(0);
  });
});

describe("versionOrderCheck", () => {
  it("allows the first release and anything higher than the latest", () => {
    expect(versionOrderCheck("1.0.0", []).ok).toBe(true);
    expect(versionOrderCheck("1.5.0", ["1.4.0", "1.3.0"]).ok).toBe(true);
    expect(versionOrderCheck("2.0.0", ["1.9.9"]).ok).toBe(true);
  });
  it("blocks an older version and a repeat", () => {
    expect(versionOrderCheck("1.3.0", ["1.4.0"]).ok).toBe(false);
    expect(versionOrderCheck("1.4.0", ["1.4.0"]).ok).toBe(false);
    expect(versionOrderCheck("0.9.0", ["1.0.0"]).ok).toBe(false);
  });
  it("allows a hotfix: same MAJOR.MINOR as a released version, higher PATCH", () => {
    expect(versionOrderCheck("1.4.1", ["1.4.0"]).ok).toBe(true); // also just higher
    const r = versionOrderCheck("1.4.1", ["1.5.0", "1.4.0"]);
    expect(r.ok).toBe(true);
    expect(r.reason).toMatch(/Hotfix/);
  });
  it("blocks a hotfix that is not above the line's latest, and a lower minor with no released line", () => {
    expect(versionOrderCheck("1.4.1", ["1.5.0", "1.4.2"]).ok).toBe(false);
    expect(versionOrderCheck("1.3.1", ["1.5.0", "1.4.0"]).ok).toBe(false);
    expect(versionOrderCheck("1.3.0", ["1.4.0"]).ok).toBe(false);
  });
  it("rejects a malformed version", () => expect(versionOrderCheck("1.4", []).ok).toBe(false));
});

describe("computeChecklist", () => {
  const base = { status: "IN_QA", version: "1.5.0", releasedVersions: ["1.4.0"], tickets: [{ key: "A-1", statusCategory: "DONE" }], plan: null, signedOff: true };
  const failing = (c: ReturnType<typeof computeChecklist>) => c.items.filter((i) => !i.ok).map((i) => i.id);

  it("is ready when everything holds", () => expect(computeChecklist(base)).toMatchObject({ ready: true }));
  it("blocks on an open ticket and names it", () => {
    const c = computeChecklist({ ...base, tickets: [...base.tickets, { key: "A-2", statusCategory: "IN_PROGRESS" }] });
    expect(failing(c)).toEqual(["tickets"]);
    expect(c.items.find((i) => i.id === "tickets")!.reason).toContain("A-2");
  });
  it("blocks an empty release", () => expect(failing(computeChecklist({ ...base, tickets: [] }))).toEqual(["tickets"]));
  it("blocks on a failed, blocked or unrun plan, passes when only skipped", () => {
    const plan = (o: Parameters<typeof counts>[0]) => computeChecklist({ ...base, plan: { key: "TP-1", counts: counts(o) } });
    expect(failing(plan({ PASS: 3, FAIL: 1 }))).toEqual(["plan"]);
    expect(failing(plan({ PASS: 3, NOT_RUN: 1 }))).toEqual(["plan"]);
    expect(failing(plan({ PASS: 3, BLOCKED: 1 }))).toEqual(["plan"]);
    expect(failing(plan({}))).toEqual(["plan"]);
    expect(plan({ PASS: 3, SKIPPED: 1 }).ready).toBe(true);
  });
  it("blocks without sign-off and on bad order", () => {
    expect(failing(computeChecklist({ ...base, signedOff: false }))).toEqual(["signoff"]);
    expect(failing(computeChecklist({ ...base, version: "1.3.0" }))).toEqual(["order"]);
  });
  it("blocks a rolled-back release but lets a released one be redeployed", () => {
    expect(failing(computeChecklist({ ...base, status: "ROLLED_BACK" }))).toEqual(["status"]);
    expect(computeChecklist({ ...base, status: "RELEASED", releasedVersions: ["1.4.0"] }).ready).toBe(true);
  });
});

describe("draftNotes", () => {
  it("groups by ticket type and skips empty groups", () => {
    const md = draftNotes([
      { key: "A-1", title: "Export CSV", typeName: "Story" },
      { key: "A-2", title: "Crash on save", typeName: "Bug" },
      { key: "A-3", title: "Update deps", typeName: "Task" },
      { key: "A-4", title: "Dark mode", typeName: "Epic" },
    ]);
    expect(md).toBe("## Features\n\n- A-1 Export CSV\n- A-4 Dark mode\n\n## Fixes\n\n- A-2 Crash on save\n\n## Other\n\n- A-3 Update deps");
    expect(draftNotes([{ key: "A-2", title: "x", typeName: "Bug" }])).not.toContain("Features");
    expect(draftNotes([])).toBe("");
  });
});
