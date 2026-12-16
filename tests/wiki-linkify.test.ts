// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { linkifyTicketKeys } from "@/lib/wiki/linkify";
import { renderRichText } from "@/lib/rich-text";

describe("linkifyTicketKeys", () => {
  it("links keys in text", () => {
    const out = linkifyTicketKeys("<p>Fixed in ABC-123 and OPS-7.</p>");
    expect(out).toContain('<a href="/tickets/ABC-123" data-ticket-link="ABC-123">ABC-123</a>');
    expect(out).toContain('href="/tickets/OPS-7"');
    expect(out).toContain(" and ");
  });
  it("leaves code, pre and existing links alone", () => {
    const html = "<p><code>ABC-1</code></p><pre>ABC-2</pre><p><a href=\"http://x\">ABC-3</a></p>";
    expect(linkifyTicketKeys(html)).toBe(html);
  });
  it("only links known project keys when given", () => {
    const out = linkifyTicketKeys("<p>UTF-8 and ABC-1</p>", new Set(["ABC"]));
    expect(out).not.toContain("/tickets/UTF-8");
    expect(out).toContain("/tickets/ABC-1");
  });
  it("does not match inside longer tokens", () => {
    expect(linkifyTicketKeys("<p>abc-1 and ABC-</p>")).not.toContain("<a");
  });
  it("works on rendered markdown and keeps script out", () => {
    const out = linkifyTicketKeys(renderRichText("# Notes\n\n- fixed ABC-5\n- `ABC-6`\n\n<script>alert(1)</script>"), new Set(["ABC"]));
    expect(out).toContain('href="/tickets/ABC-5"');
    expect(out).not.toContain("/tickets/ABC-6");
    expect(out).not.toContain("<script");
  });
});
