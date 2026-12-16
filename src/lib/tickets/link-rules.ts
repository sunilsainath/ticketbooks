/** Pure link rules, no DB: also used by the browser. */
/** What a link says from the point of view of one ticket. BLOCKS/DUPLICATES are stored from -> to. */
export const RELATIONS = ["BLOCKS", "BLOCKED_BY", "RELATES", "DUPLICATES", "DUPLICATED_BY"] as const;
export type Relation = (typeof RELATIONS)[number];
export const RELATION_TEXT: Record<Relation, string> = {
  BLOCKS: "blocks", BLOCKED_BY: "is blocked by", RELATES: "relates to", DUPLICATES: "duplicates", DUPLICATED_BY: "is duplicated by",
};
export const INVERSE: Record<Relation, Relation> = { BLOCKS: "BLOCKED_BY", BLOCKED_BY: "BLOCKS", RELATES: "RELATES", DUPLICATES: "DUPLICATED_BY", DUPLICATED_BY: "DUPLICATES" };

/** Stored row (type + direction) for "this ticket <relation> other". Pure. */
export function storedLink(relation: Relation, thisId: string, otherId: string): { fromId: string; toId: string; type: "BLOCKS" | "RELATES" | "DUPLICATES" } {
  const flip = relation === "BLOCKED_BY" || relation === "DUPLICATED_BY";
  const type = relation === "BLOCKED_BY" ? "BLOCKS" : relation === "DUPLICATED_BY" ? "DUPLICATES" : relation;
  return flip ? { fromId: otherId, toId: thisId, type } : { fromId: thisId, toId: otherId, type };
}
/** The relation a stored row has from the point of view of `thisId`. Pure. */
export function relationFor(row: { fromId: string; type: string }, thisId: string): Relation {
  const outgoing = row.fromId === thisId;
  if (row.type === "BLOCKS") return outgoing ? "BLOCKS" : "BLOCKED_BY";
  if (row.type === "DUPLICATES") return outgoing ? "DUPLICATES" : "DUPLICATED_BY";
  return "RELATES";
}

/** Pure: group a ticket's links under the five headings, in display order, skipping empty ones. */
export function groupLinks<T extends { relation: Relation }>(links: T[]): { relation: Relation; label: string; links: T[] }[] {
  return RELATIONS.map((relation) => ({ relation, label: RELATION_TEXT[relation], links: links.filter((l) => l.relation === relation) })).filter((g) => g.links.length);
}
