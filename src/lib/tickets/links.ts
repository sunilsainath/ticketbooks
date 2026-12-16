import { z } from "zod";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { badRequest, conflict, forbidden } from "@/lib/errors";
import { recordHistory } from "@/lib/history";
import { ticketScopeFor, type SessionUser } from "@/lib/rbac";
import { assertCanViewTicket, canEditTicket, getTicketOr404 } from "@/lib/tickets/service";
import { INVERSE, RELATIONS, RELATION_TEXT, relationFor, storedLink, type Relation } from "@/lib/tickets/link-rules";

export const linkSchema = z.object({ ticketKey: z.string().trim().min(1), type: z.enum(RELATIONS) });

const otherSel = { select: { id: true, key: true, title: true, status: { select: { name: true, color: true, category: true } }, type: { select: { name: true } } } } as const;

/** Links of a ticket, from its own point of view. Linked tickets the viewer cannot see are left out and only counted in `hidden`. */
export async function linksOf(actor: SessionUser, ticketId: string) {
  const rows = await db.ticketLink.findMany({
    where: { OR: [{ fromId: ticketId }, { toId: ticketId }] },
    include: { from: otherSel, to: otherSel }, orderBy: { createdAt: "asc" },
  });
  const ids = rows.map((r) => (r.fromId === ticketId ? r.toId : r.fromId));
  const visible = new Set((await db.ticket.findMany({ where: { id: { in: ids }, deletedAt: null, ...ticketScopeFor(actor) }, select: { id: true } })).map((t) => t.id));
  const shown = rows.filter((r) => visible.has(r.fromId === ticketId ? r.toId : r.fromId));
  return {
    links: shown.map((r) => ({ id: r.id, relation: relationFor(r, ticketId), ticket: r.fromId === ticketId ? r.to : r.from })),
    hidden: rows.length - shown.length,
  };
}

export const HIDDEN_TICKET = "a ticket you don't have access to";

/**
 * Link history rows name the other ticket by key ("blocks OPS-3"). For a viewer who cannot see that ticket the key
 * is replaced. One batched visibility query for the whole response.
 */
export async function redactLinkHistory<T extends { field: string; oldValue: string | null; newValue: string | null; message: string | null }>(actor: SessionUser, rows: T[]): Promise<T[]> {
  const keyOf = (r: T) => (r.newValue ?? r.oldValue ?? "").trim().split(/\s+/).pop() ?? "";
  const keys = [...new Set(rows.filter((r) => r.field === "link").map(keyOf).filter(Boolean))];
  if (!keys.length) return rows;
  const visible = new Set((await db.ticket.findMany({ where: { key: { in: keys }, deletedAt: null, ...ticketScopeFor(actor) }, select: { key: true } })).map((t) => t.key));
  const hide = (v: string | null, key: string) => (v === null ? null : v.replace(new RegExp(`${key}$`), HIDDEN_TICKET));
  return rows.map((r) => {
    if (r.field !== "link") return r;
    const key = keyOf(r);
    if (!key || visible.has(key)) return r;
    const newValue = hide(r.newValue, key), oldValue = hide(r.oldValue, key);
    return { ...r, newValue, oldValue, message: `${r.newValue === null ? "Unlinked" : "Linked"}: ${newValue ?? oldValue}` };
  });
}

async function resolve(actor: SessionUser, key: string, otherKey: string) {
  const ticket = await getTicketOr404(key);
  await assertCanViewTicket(actor, ticket.id);
  if (!canEditTicket(actor, ticket)) throw forbidden();
  if (ticket.key === otherKey.toUpperCase()) throw badRequest("A ticket cannot be linked to itself");
  // not found and not visible look the same, so keys of hidden tickets don't leak
  const other = await db.ticket.findFirst({ where: { key: otherKey.toUpperCase(), deletedAt: null, ...ticketScopeFor(actor) }, select: { id: true, key: true } });
  if (!other) throw badRequest(`Ticket ${otherKey.toUpperCase()} not found`);
  return { ticket, other };
}

function logBoth(actor: SessionUser, a: { id: string; key: string }, b: { id: string; key: string }, relation: Relation, added: boolean) {
  const text = (rel: Relation, key: string) => `${RELATION_TEXT[rel]} ${key}`;
  const row = (t: { id: string }, rel: Relation, other: { key: string }) =>
    recordHistory(db, { ticketId: t.id, userId: actor.id, field: "link", oldValue: added ? null : text(rel, other.key), newValue: added ? text(rel, other.key) : null, message: `${added ? "Linked" : "Unlinked"}: ${text(rel, other.key)}` });
  return Promise.all([row(a, relation, b), row(b, INVERSE[relation], a)]);
}

export async function addLink(actor: SessionUser, key: string, input: z.infer<typeof linkSchema>) {
  const { ticket, other } = await resolve(actor, key, input.ticketKey);
  const { fromId, toId, type } = storedLink(input.type, ticket.id, other.id);
  // The same pair may only be linked once, whichever way round: A blocks B and B blocks A is a cycle, not a second link.
  const existing = await db.ticketLink.findFirst({ where: { OR: [{ fromId, toId, type }, { fromId: toId, toId: fromId, type }] } });
  if (existing) throw conflict(`${ticket.key} and ${other.key} are already linked with "${RELATION_TEXT[relationFor(existing, ticket.id)]}"`);
  try {
    await db.ticketLink.create({ data: { fromId, toId, type, createdById: actor.id } });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw conflict("These tickets are already linked this way");
    throw e;
  }
  await logBoth(actor, ticket, other, input.type, true);
  return linksOf(actor, ticket.id);
}

export async function removeLink(actor: SessionUser, key: string, input: z.infer<typeof linkSchema>) {
  const { ticket, other } = await resolve(actor, key, input.ticketKey);
  const { fromId, toId, type } = storedLink(input.type, ticket.id, other.id);
  // RELATES has no direction: it may be stored either way round
  const gone = await db.ticketLink.deleteMany({ where: type === "RELATES" ? { type, OR: [{ fromId, toId }, { fromId: toId, toId: fromId }] } : { fromId, toId, type } });
  if (!gone.count) throw badRequest("These tickets are not linked that way");
  await logBoth(actor, ticket, other, input.type, false);
  return linksOf(actor, ticket.id);
}
