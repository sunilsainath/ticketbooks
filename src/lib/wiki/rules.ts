/** Pure wiki helpers: slugs, line diff, ticket-key extraction. No DB, no DOM. */

export function slugify(title: string): string {
  const s = title.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/g, "");
  return s || "page";
}

/** base, base-2, base-3 ... first one not in `taken`. */
export function uniqueSlug(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
}

export type DiffLine = { type: "same" | "add" | "del"; text: string };

// Past this many cells the O(n*m) table gets heavy; show the middle as one removal plus one addition.
const MAX_CELLS = 4_000_000;

/** Line diff by longest common subsequence. Common head and tail are trimmed first, which covers most edits. */
export function lineDiff(a: string, b: string): DiffLine[] {
  const x = a === "" ? [] : a.split("\n");
  const y = b === "" ? [] : b.split("\n");
  let head = 0;
  while (head < x.length && head < y.length && x[head] === y[head]) head++;
  let tail = 0;
  while (tail < x.length - head && tail < y.length - head && x[x.length - 1 - tail] === y[y.length - 1 - tail]) tail++;
  const mx = x.slice(head, x.length - tail);
  const my = y.slice(head, y.length - tail);
  const out: DiffLine[] = x.slice(0, head).map((text) => ({ type: "same", text }));
  out.push(...middle(mx, my));
  out.push(...x.slice(x.length - tail).map((text): DiffLine => ({ type: "same", text })));
  return out;
}

function middle(x: string[], y: string[]): DiffLine[] {
  const n = x.length, m = y.length;
  if (!n || !m || n * m > MAX_CELLS) return [...x.map((text): DiffLine => ({ type: "del", text })), ...y.map((text): DiffLine => ({ type: "add", text }))];
  const w = m + 1;
  const t = new Uint32Array((n + 1) * w); // t[i*w+j] = LCS length of x[i..], y[j..]
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i * w + j] = x[i] === y[j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
  const out: DiffLine[] = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (x[i] === y[j]) { out.push({ type: "same", text: x[i] }); i++; j++; }
    else if (t[(i + 1) * w + j] >= t[i * w + j + 1]) out.push({ type: "del", text: x[i++] });
    else out.push({ type: "add", text: y[j++] });
  }
  while (i < n) out.push({ type: "del", text: x[i++] });
  while (j < m) out.push({ type: "add", text: y[j++] });
  return out;
}

export const TICKET_KEY = /\b[A-Z][A-Z0-9]+-\d+\b/g;

/** True when `body` mentions exactly this key (ABC-12 does not match inside ABC-123 or XABC-12). */
export function mentionsKey(body: string, key: string): boolean {
  const esc = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![A-Za-z0-9])${esc}(?!\\d)`).test(body);
}

/** A short excerpt of `text` around the first case-insensitive hit of `q`. */
export function snippet(text: string, q: string, radius = 70): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const at = flat.toLowerCase().indexOf(q.toLowerCase());
  if (at < 0) return flat.slice(0, radius * 2) + (flat.length > radius * 2 ? "…" : "");
  const from = Math.max(0, at - radius), to = Math.min(flat.length, at + q.length + radius);
  return (from > 0 ? "…" : "") + flat.slice(from, to) + (to < flat.length ? "…" : "");
}
