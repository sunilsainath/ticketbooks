import { Marked } from "marked";
import DOMPurify from "dompurify";

/**
 * Turns a stored ticket description or comment into safe HTML for innerHTML.
 * Bodies come in two shapes: editor HTML (each line a <div>/<p>, or <br> breaks)
 * and plain text from the API/MCP. Markdown typed into either (# heading, * item,
 * **bold**) is rendered; blocks the editor already formatted (lists, tables, code)
 * are kept as they are. Sanitizing runs last, so nothing a user stored can run script.
 * Browser only: DOMParser and DOMPurify need a DOM. Returns "" on the server.
 */
export function renderRichText(src: string): string {
  if (typeof window === "undefined" || !src) return "";
  return sanitizeHtml(markdownFromStored(src));
}

/** Sanitize only, no markdown: for HTML from outside, such as inbound email bodies. */
export function sanitizeHtml(html: string): string {
  if (typeof window === "undefined") return "";
  ensureHook();
  return DOMPurify.sanitize(html, { ADD_ATTR: ["target"] });
}

// Links open in a new tab and can't reach back into this page.
let hooked = false;
function ensureHook() {
  if (hooked) return;
  hooked = true;
  DOMPurify.addHook("afterSanitizeAttributes", (node) => {
    if (node.tagName === "A" && node.hasAttribute("href")) {
      node.setAttribute("target", "_blank");
      node.setAttribute("rel", "noopener noreferrer");
    }
  });
}

// Already-structured blocks: kept verbatim, never re-read as markdown
const STRUCTURED = new Set(["H1", "H2", "H3", "H4", "H5", "H6", "UL", "OL", "TABLE", "PRE", "BLOCKQUOTE", "HR", "IMG"]);
// Line containers: their content is one or more markdown lines
const LINE_BLOCKS = new Set(["DIV", "P", "SECTION", "ARTICLE"]);

const escapeText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

// Text reaches marked already escaped (see escapeText), so code must not be escaped a second time.
const md = new Marked({
  gfm: true, breaks: true, async: false,
  renderer: {
    codespan: ({ text }) => `<code>${text}</code>`,
    code: ({ text }) => `<pre><code>${text}</code></pre>\n`,
  },
});

/** Exported for tests. Converts the markdown runs in a stored body to HTML; output is NOT sanitized. */
export function markdownFromStored(src: string): string {
  const body = new DOMParser().parseFromString(`<body>${src}</body>`, "text/html").body;
  const out: string[] = [];
  let lines: string[] = [""];

  const flush = () => {
    const text = lines
      // the editor stores leading spaces as &nbsp; and ">" as &gt;; markdown needs the plain characters
      .map((l) => l.replace(/^(?:&nbsp;| )+/, (m) => " ".repeat(m.split(/&nbsp;| /).length - 1)).replace(/^(\s*)&gt;/, "$1>"))
      .join("\n");
    if (text.trim()) out.push(md.parse(text) as string);
    lines = [""];
  };
  const newLine = () => lines.push("");
  const append = (s: string) => { lines[lines.length - 1] += s; };

  const walkInline = (node: ChildNode) => {
    if (node.nodeType === 3 /* text */) {
      const parts = escapeText(node.textContent ?? "").split("\n");
      parts.forEach((p, i) => { if (i) newLine(); append(p); });
    } else if (node.nodeName === "BR") {
      newLine();
    } else if (node.nodeType === 1 /* element */) {
      append((node as Element).outerHTML);
    }
  };

  const walkBlock = (parent: Node) => {
    for (const node of Array.from(parent.childNodes)) {
      const tag = node.nodeType === 1 ? (node as Element).tagName : "";
      if (STRUCTURED.has(tag)) {
        flush();
        out.push((node as Element).outerHTML);
      } else if (LINE_BLOCKS.has(tag)) {
        const el = node as Element;
        if (lines[lines.length - 1] !== "") newLine();
        const hasBlocks = Array.from(el.children).some((c) => STRUCTURED.has(c.tagName) || LINE_BLOCKS.has(c.tagName));
        if (hasBlocks) walkBlock(el);
        else el.childNodes.forEach(walkInline);
        newLine();
        // <p> always separates paragraphs; editor <div> lines stay adjacent so list items group
        if (tag === "P") newLine();
      } else {
        walkInline(node);
      }
    }
  };

  walkBlock(body);
  flush();
  return out.join("");
}
