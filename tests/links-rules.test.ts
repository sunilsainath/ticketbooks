import { describe, it, expect } from "vitest";
import { groupLinks, relationFor, storedLink } from "@/lib/tickets/link-rules";
import { computeChecklist } from "@/lib/releases/rules";

describe("link rules", () => {
  it("stores BLOCKED_BY as the other ticket blocking this one, and reads it back both ways", () => {
    expect(storedLink("BLOCKS", "a", "b")).toEqual({ fromId: "a", toId: "b", type: "BLOCKS" });
    expect(storedLink("BLOCKED_BY", "a", "b")).toEqual({ fromId: "b", toId: "a", type: "BLOCKS" });
    expect(storedLink("DUPLICATED_BY", "a", "b")).toEqual({ fromId: "b", toId: "a", type: "DUPLICATES" });
    const row = { fromId: "a", type: "BLOCKS" };
    expect(relationFor(row, "a")).toBe("BLOCKS");
    expect(relationFor(row, "b")).toBe("BLOCKED_BY");
    expect(relationFor({ fromId: "a", type: "RELATES" }, "b")).toBe("RELATES");
  });
  it("groups under the five headings in order and skips empty ones", () => {
    const g = groupLinks([{ relation: "RELATES" as const }, { relation: "BLOCKED_BY" as const }, { relation: "BLOCKS" as const }, { relation: "BLOCKS" as const }]);
    expect(g.map((x) => [x.label, x.links.length])).toEqual([["blocks", 2], ["is blocked by", 1], ["relates to", 1]]);
  });
});

describe("checklist: blocked by an open ticket", () => {
  const base = { status: "IN_QA", version: "1.5.0", releasedVersions: ["1.4.0"], tickets: [{ key: "A-1", statusCategory: "DONE" }], plan: null, signedOff: true };
  const failing = (c: ReturnType<typeof computeChecklist>) => c.items.filter((i) => !i.ok).map((i) => i.id);
  it("passes with no blockers (also when the field is omitted)", () => {
    expect(computeChecklist(base).items.find((i) => i.id === "links")).toMatchObject({ ok: true });
    expect(computeChecklist({ ...base, blockedBy: [] }).ready).toBe(true);
  });
  it("blocks and names ticket and blocker", () => {
    const c = computeChecklist({ ...base, blockedBy: [{ key: "A-1", blocker: "A-9" }] });
    expect(failing(c)).toEqual(["links"]);
    expect(c.items.find((i) => i.id === "links")!.reason).toContain("A-1 by A-9");
  });
  it("only counts a blocker the viewer cannot see", () => {
    const r = computeChecklist({ ...base, blockedBy: [{ key: "A-1", blocker: "SECRET-7", hidden: true }] }).items.find((i) => i.id === "links")!.reason;
    expect(r).not.toContain("SECRET-7");
    expect(r).toContain("1 blocking link involving tickets you can't see");
  });
});
