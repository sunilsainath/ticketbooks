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

/** Links of a ticket, from its own point of view. Linked tickets the viewer cannot see are left out. */
export async function linksOf(actor: SessionUser, ticketId: string) {
  const rows = await db.ticketLink.findMany({
    where: { OR: [{ fromId: ticketId }, { toId: ticketId }] },
    include: { from: otherSel, to: otherSel }, orderBy: { createdAt: "asc" },
  });
  const ids = rows.map((r) => (r.fromId === ticketId ? r.toId : r.fromId));
  const visible = new Set((await db.ticket.findMany({ where: { id: { in: ids }, deletedAt: null, ...ticketScopeFor(actor) }, select: { id: true } })).map((t) => t.id));
  return rows.filter((r) => visible.has(r.fromId === ticketId ? r.toId : r.fromId)).map((r) => ({
    id: r.id, relation: relationFor(r, ticketId), ticket: r.fromId === ticketId ? r.to : r.from,
  }));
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
  return { links: await linksOf(actor, ticket.id) };
}

export async function removeLink(actor: SessionUser, key: string, input: z.infer<typeof linkSchema>) {
  const { ticket, other } = await resolve(actor, key, input.ticketKey);
  const { fromId, toId, type } = storedLink(input.type, ticket.id, other.id);
  const gone = await db.ticketLink.deleteMany({ where: { fromId, toId, type } });
  if (!gone.count) throw badRequest("These tickets are not linked that way");
  await logBoth(actor, ticket, other, input.type, false);
  return { links: await linksOf(actor, ticket.id) };
}
