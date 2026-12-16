"use client";

import { useState } from "react";
import Link from "next/link";
import { X } from "lucide-react";
import { api, ApiError } from "@/lib/client";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/field";
import { StatusBadge, TypeIcon } from "@/components/tickets/badges";
import { useToast } from "@/components/providers";
import { RELATIONS, RELATION_TEXT, groupLinks, type Relation } from "@/lib/tickets/link-rules";

export type LinkRow = {
  id: string; relation: Relation;
  ticket: { key: string; title: string; status: { name: string; color: string; category: string }; type: { name: string } };
};

/** Links to other tickets, grouped by what they say ("blocks", "is blocked by", ...). Editors can add and remove. */
export default function LinksSection({ ticketKey, links, hidden = 0, canEdit, onChange }: { ticketKey: string; links: LinkRow[]; hidden?: number; canEdit: boolean; onChange: () => Promise<void> }) {
  const { toast } = useToast();
  const [type, setType] = useState<Relation>("BLOCKS");
  const [other, setOther] = useState("");
  const [busy, setBusy] = useState(false);

  const run = async (method: "POST" | "DELETE", json: { ticketKey: string; type: Relation }, okMsg: string) => {
    setBusy(true);
    try {
      await api(`/api/tickets/${ticketKey}/links`, { method, json });
      toast({ title: okMsg, variant: "success" });
      if (method === "POST") setOther("");
      await onChange();
    } catch (e) {
      toast({ title: e instanceof ApiError ? e.message : "Could not update links", variant: "error" });
    } finally {
      setBusy(false);
    }
  };

  if (!links.length && !hidden && !canEdit) return null;
  return (
    <section className="rounded-xl border bg-card p-4 shadow-sm" data-testid="ticket-links">
      <h2 className="mb-2.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Links ({links.length})</h2>
      {groupLinks(links).map((g) => (
        <div key={g.relation} className="mb-2" data-testid={`links-${g.relation}`}>
          <p className="mb-1 text-[11px] font-semibold text-muted-foreground">{g.label}</p>
          <ul className="space-y-1">
            {g.links.map((l) => (
              <li key={l.id} className="flex items-center gap-2 text-xs">
                <TypeIcon name={l.ticket.type.name} size="sm" />
                <Link href={`/tickets/${l.ticket.key}`} className="shrink-0 font-mono font-bold text-primary hover:underline">{l.ticket.key}</Link>
                <span className="min-w-0 flex-1 truncate">{l.ticket.title}</span>
                <StatusBadge name={l.ticket.status.name} color={l.ticket.status.color} size="sm" />
                {canEdit && (
                  <button aria-label={`Remove link to ${l.ticket.key}`} disabled={busy} onClick={() => void run("DELETE", { ticketKey: l.ticket.key, type: l.relation }, "Link removed")} className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-destructive">
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {hidden > 0 && <p className="mb-2 text-xs text-muted-foreground" data-testid="hidden-links">{hidden} more linked ticket{hidden === 1 ? "" : "s"} you don't have access to.</p>}
      {!links.length && !hidden && <p className="mb-2 text-xs text-muted-foreground">No linked tickets.</p>}
      {canEdit && (
        <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (other.trim()) void run("POST", { ticketKey: other.trim(), type }, "Link added"); }}>
          <div className="w-40"><Select value={type} onChange={(e) => setType(e.target.value as Relation)} className="h-8 text-xs" aria-label="Link type">
            {RELATIONS.map((r) => <option key={r} value={r}>{RELATION_TEXT[r]}</option>)}
          </Select></div>
          <div className="w-52"><Input value={other} onChange={(e) => setOther(e.target.value)} placeholder="Ticket key, e.g. OPS-12" className="h-8 text-xs" aria-label="Linked ticket key" /></div>
          <Button size="sm" type="submit" loading={busy} disabled={!other.trim()}>Add link</Button>
        </form>
      )}
    </section>
  );
}
