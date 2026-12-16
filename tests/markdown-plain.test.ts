import { describe, it, expect } from "vitest";
import { markdownToPlain, plainExcerpt } from "@/lib/utils";

describe("markdownToPlain", () => {
  it("drops headings, emphasis, code and list markers", () => {
    expect(markdownToPlain("# Title\n\nSome **bold** and *italic* and `code`")).toBe("Title Some bold and italic and code");
    expect(markdownToPlain("- one\n* two\n+ three\n1. four\n2) five")).toBe("one two three four five");
    expect(markdownToPlain("- [x] done\n- [ ] todo")).toBe("done todo");
    expect(markdownToPlain("> quoted\n\n---\n\n__strong__ ~~gone~~")).toBe("quoted strong gone");
  });
  it("keeps link text and image alt, and the content of fenced code", () => {
    expect(markdownToPlain("see [the docs](https://x.io/a) ![shot](https://x.io/s.png)")).toBe("see the docs shot");
    expect(markdownToPlain("```ts\nconst a = 1;\n```")).toBe("const a = 1;");
  });
  it("leaves snake_case, lone asterisks and ticket numbers alone", () => {
    expect(markdownToPlain("set max_retry_count to 3 * 4, see #12")).toBe("set max_retry_count to 3 * 4, see #12");
  });
  it("strips HTML first and tolerates empty input", () => {
    expect(markdownToPlain("<p>Hello <b>world</b></p>")).toBe("Hello world");
    expect(markdownToPlain("")).toBe("");
  });
  it("plainExcerpt truncates after cleaning", () => {
    expect(plainExcerpt("**abcdefghij**", 5)).toBe("abcde...");
  });
});
