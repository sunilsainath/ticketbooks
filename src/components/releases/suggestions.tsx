"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { api, ApiError } from "@/lib/client";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/providers";
import { timeAgo } from "@/lib/utils";

type S = { branches: string[]; tickets: { key: string; title: string; commits: number; lastCommit: { sha: string; message: string; at: string; branch: string | null } }[] };

/** Tickets with commits on the QA/PROD branch since the last PROD release that are in no release yet. */
export function SuggestFromCommits({ releaseId, onAdded }: { releaseId: string; onAdded: () => Promise<void> }) {
  const { toast } = useToast();
  const [data, setData] = useState<S | null>(null);
  const load = useCallback(() => api<S>(`/api/releases/${releaseId}/suggestions`).then(setData).catch(() => {}), [releaseId]);
  useEffect(() => { void load(); }, [load]);
  if (!data?.tickets.length) return null;
  const add = async (key: string) => {
    try { await api(`/api/releases/${releaseId}/tickets`, { method: "POST", json: { ticketKeys: [key] } }); toast({ title: `${key} added`, variant: "success" }); await onAdded(); await load(); }
    catch (e) { toast({ title: e instanceof ApiError ? e.message : "Failed", variant: "error" }); }
  };
  return (
    <div className="mb-3 rounded-lg border border-dashed p-3" data-testid="suggestions">
      <h3 className="mb-1 text-xs font-semibold">Suggest tickets from commits</h3>
      <p className="mb-2 text-[11px] text-muted-foreground">Committed to {data.branches.join(" / ")} since the last PROD release and in no release yet.</p>
      <ul className="space-y-1">
        {data.tickets.map((t) => (
          <li key={t.key} className="flex items-center gap-2 text-xs" data-testid={`suggest-${t.key}`}>
            <Link href={`/tickets/${t.key}`} className="font-mono font-bold text-primary hover:underline">{t.key}</Link>
            <span className="min-w-0 flex-1 truncate">{t.title}</span>
            <span className="text-muted-foreground">{t.commits} commit{t.commits === 1 ? "" : "s"} {"·"} {timeAgo(t.lastCommit.at)}</span>
            <Button size="sm" variant="outline" onClick={() => void add(t.key)} aria-label={`Add ${t.key}`}>Add</Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
