// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { renderRichText, sanitizeHtml } from "@/lib/rich-text";

describe("renderRichText", () => {
  it("renders markdown typed as plain text (API/MCP bodies)", () => {
    const html = renderRichText("# Title\n\n* one\n* two\n\nSome **bold** text");
    expect(html).toContain("<h1>Title</h1>");
    expect(html).toMatch(/<ul>\s*<li>one<\/li>\s*<li>two<\/li>\s*<\/ul>/);
    expect(html).toContain("<strong>bold</strong>");
  });

  it("renders markdown typed line by line in the editor (<div> lines)", () => {
    const html = renderRichText("# Heading<div>* first</div><div>* second</div><div><br></div><div>plain line</div>");
    expect(html).toContain("<h1>Heading</h1>");
    expect(html).toMatch(/<li>first<\/li>\s*<li>second<\/li>/);
    expect(html).toContain("plain line");
  });

  it("keeps editor-formatted blocks and plain paragraphs as they were", () => {
    const src = "<p>Hello <b>world</b></p><ul><li>kept</li></ul><table><tbody><tr><td>cell</td></tr></tbody></table><pre>* not a list</pre>";
    const html = renderRichText(src);
    expect(html).toContain("<p>Hello <b>world</b></p>");
    expect(html).toContain("<ul><li>kept</li></ul>");
    expect(html).toContain("<td>cell</td>");
    expect(html).toContain("<pre>* not a list</pre>");
  });

  it("keeps two editor lines as line breaks, not one run-on line", () => {
    expect(renderRichText("line one<div>line two</div>")).toMatch(/line one<br>\s*line two/);
  });

  it("strips script from stored HTML and from markdown", () => {
    for (const src of [
      '<img src=x onerror="alert(1)">',
      "<script>alert(1)</script>hi",
      "[click](javascript:alert(1))",
      '<p><a href="javascript:alert(1)">x</a></p>',
    ]) {
      const html = renderRichText(src);
      expect(html).not.toMatch(/onerror|<script|javascript:/i);
    }
  });

  it("shows typed angle brackets as text", () => {
    expect(renderRichText("a &lt;b&gt; c")).toContain("a &lt;b&gt; c");
  });

  it("opens links in a new tab safely", () => {
    expect(renderRichText("[site](https://example.com)")).toMatch(/target="_blank".*rel="noopener noreferrer"|rel="noopener noreferrer".*target="_blank"/);
  });
});

describe("sanitizeHtml", () => {
  it("removes event handlers from email HTML", () => {
    expect(sanitizeHtml('<div onclick="x()">mail</div>')).toBe("<div>mail</div>");
  });
});

describe("code with < and &", () => {
  it("shows them once, not double-escaped", () => {
    const inline = renderRichText("use `a < b && c` here");
    expect(inline).toContain("<code>a &lt; b &amp;&amp; c</code>");
    const fenced = renderRichText("```\nif (a < b && c) {}\n```");
    expect(fenced).toContain("if (a &lt; b &amp;&amp; c) {}");
    const typed = renderRichText("<div>`x &lt; y &amp; z`</div>");
    expect(typed).toContain("<code>x &lt; y &amp; z</code>");
  });
});
