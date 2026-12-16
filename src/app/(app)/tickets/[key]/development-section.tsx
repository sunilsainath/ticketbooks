"use client";

import { useEffect, useState } from "react";
import { GitCommit, GitPullRequest } from "lucide-react";
import { api } from "@/lib/client";
import { timeAgo } from "@/lib/utils";

type Row = { id: string; kind: "COMMIT" | "PULL_REQUEST"; shortSha: string; message: string; author: string | null; url: string | null; branch: string | null; createdAt: string; state: string | null };

/** Commits and pull requests that mention this ticket (GitHub webhook). Hidden when there are none. */
export default function DevelopmentSection({ ticketKey }: { ticketKey: string }) {
  const [rows, setRows] = useState<Row[]>([]);
  useEffect(() => { api<{ commits: Row[] }>(`/api/tickets/${ticketKey}/commits`).then((d) => setRows(d.commits)).catch(() => {}); }, [ticketKey]);
  if (!rows.length) return null;
  return (
    <section className="rounded-xl border bg-card p-4 shadow-sm" data-testid="development-section">
      <h2 className="mb-2 text-sm font-semibold">Development</h2>
      <ul className="divide-y text-sm">
        {rows.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center gap-2 py-1.5" data-testid="dev-row">
            {c.kind === "PULL_REQUEST" ? <GitPullRequest className="h-3.5 w-3.5 text-muted-foreground" /> : <GitCommit className="h-3.5 w-3.5 text-muted-foreground" />}
            {c.url ? <a href={c.url} target="_blank" rel="noopener noreferrer" className="font-mono text-[11px] font-bold text-primary hover:underline">{c.shortSha}</a> : <span className="font-mono text-[11px] font-bold">{c.shortSha}</span>}
            <span className="min-w-0 flex-1 truncate">{c.message}</span>
            {c.state && <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold uppercase">{c.state}</span>}
            {c.branch && <code className="rounded bg-muted px-1 text-[11px]">{c.branch}</code>}
            <span className="text-[11px] text-muted-foreground">{c.author ? `${c.author} · ` : ""}{timeAgo(c.createdAt)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
