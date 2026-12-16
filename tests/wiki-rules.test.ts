import { describe, it, expect } from "vitest";
import { lineDiff, mentionsKey, slugify, snippet, uniqueSlug } from "@/lib/wiki/rules";

describe("slug", () => {
  it("makes url-safe slugs", () => {
    expect(slugify("Release Notes: v1.2!")).toBe("release-notes-v1-2");
    expect(slugify("  Café  déjà vu ")).toBe("cafe-deja-vu");
    expect(slugify("!!!")).toBe("page");
    expect(slugify("a".repeat(100)).length).toBe(60);
  });
  it("de-duplicates with -2, -3", () => {
    expect(uniqueSlug("faq", new Set())).toBe("faq");
    expect(uniqueSlug("faq", new Set(["faq"]))).toBe("faq-2");
    expect(uniqueSlug("faq", new Set(["faq", "faq-2"]))).toBe("faq-3");
  });
});

const show = (a: string, b: string) => lineDiff(a, b).map((l) => ({ same: " ", add: "+", del: "-" })[l.type] + l.text).join("|");

describe("lineDiff", () => {
  it("handles equal, empty and fully different input", () => {
    expect(show("a\nb", "a\nb")).toBe(" a| b");
    expect(show("", "x\ny")).toBe("+x|+y");
    expect(show("x", "")).toBe("-x");
    expect(show("", "")).toBe("");
    expect(show("a", "b")).toBe("-a|+b");
  });
  it("finds the minimal edit", () => {
    expect(show("a\nb\nc\nd", "a\nc\nd\ne")).toBe(" a|-b| c| d|+e");
    expect(show("1\n2\n3", "1\nx\n2\n3")).toBe(" 1|+x| 2| 3");
  });
  it("reconstructs both sides", () => {
    const a = "one\ntwo\nthree\nfour\nfive\nsix";
    const b = "one\nthree\nTWO\nfour\nsix\nseven";
    const d = lineDiff(a, b);
    expect(d.filter((l) => l.type !== "add").map((l) => l.text).join("\n")).toBe(a);
    expect(d.filter((l) => l.type !== "del").map((l) => l.text).join("\n")).toBe(b);
  });
  it("copes with very large changed regions", () => {
    const a = Array.from({ length: 3000 }, (_, i) => `a${i}`).join("\n");
    const b = Array.from({ length: 3000 }, (_, i) => `b${i}`).join("\n");
    expect(lineDiff(a, b)).toHaveLength(6000);
  });
});

describe("ticket keys and snippets", () => {
  it("matches a key exactly", () => {
    expect(mentionsKey("see ABC-12 now", "ABC-12")).toBe(true);
    expect(mentionsKey("ABC-123", "ABC-12")).toBe(false);
    expect(mentionsKey("XABC-12", "ABC-12")).toBe(false);
    expect(mentionsKey("(ABC-12).", "ABC-12")).toBe(true);
  });
  it("cuts a snippet around the hit", () => {
    const s = snippet(`${"x ".repeat(100)}needle${" y".repeat(100)}`, "NEEDLE", 10);
    expect(s).toContain("needle");
    expect(s.length).toBeLessThan(50);
    expect(snippet("short text", "zzz")).toBe("short text");
  });
});
