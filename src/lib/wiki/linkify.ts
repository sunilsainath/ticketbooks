import { TICKET_KEY } from "./rules";

/**
 * Turns ABC-123 in already-rendered (sanitized) HTML into links to /tickets/ABC-123.
 * Text nodes only; skips anything inside a link, code or pre. `projectKeys` limits links to real projects
 * so things like UTF-8 stay text. Browser only, like renderRichText. The anchors are built with the DOM
 * (key and path are plain text), so no unsanitized HTML is introduced.
 */
export function linkifyTicketKeys(html: string, projectKeys?: Set<string>): string {
  if (typeof window === "undefined" || !html) return html;
  const root = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html").body;
  const texts: Text[] = [];
  const visit = (node: Node) => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === 3) texts.push(child as Text);
      else if (child.nodeType === 1 && !["A", "CODE", "PRE", "SCRIPT", "STYLE"].includes((child as Element).tagName)) visit(child);
    }
  };
  visit(root);
  for (const t of texts) {
    const text = t.textContent ?? "";
    const frag = root.ownerDocument.createDocumentFragment();
    let last = 0, hit = false;
    for (const m of text.matchAll(TICKET_KEY)) {
      if (projectKeys && !projectKeys.has(m[0].slice(0, m[0].lastIndexOf("-")))) continue;
      hit = true;
      frag.append(text.slice(last, m.index));
      const a = root.ownerDocument.createElement("a");
      a.setAttribute("href", `/tickets/${m[0]}`);
      a.setAttribute("data-ticket-link", m[0]);
      a.textContent = m[0];
      frag.append(a);
      last = m.index! + m[0].length;
    }
    if (!hit) continue;
    frag.append(text.slice(last));
    t.replaceWith(frag);
  }
  return root.innerHTML;
}
