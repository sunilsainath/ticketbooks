"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Rocket } from "lucide-react";
import { api } from "@/lib/client";
import { fmtDate } from "@/lib/utils";
import { MigrationPending, StatusPill, type ReleaseList } from "./shared";

/** Project page card: the version on PROD, what is coming, and links to the releases pages. */
export function ReleasesCard({ projectKey }: { projectKey: string }) {
  const [data, setData] = useState<ReleaseList | null>(null);
  useEffect(() => { api<ReleaseList>(`/api/projects/${projectKey}/releases`).then(setData).catch(() => {}); }, [projectKey]);
  if (!data) return null;
  const upcoming = data.releases.filter((r) => ["PLANNED", "IN_QA", "READY"].includes(r.status)).slice(0, 3);
  const pending = data.releases.filter((r) => r.migrationPending);
  return (
    <section className="rounded-xl border bg-card p-4 shadow-sm" data-testid="releases-card">
      <h2 className="mb-3 flex items-center gap-1.5 text-sm font-semibold"><Rocket className="h-4 w-4" /> Releases</h2>
      <p className="text-xs text-muted-foreground">On PROD</p>
      <p className="mb-3 text-lg font-bold">{data.currentProd ? <>{data.currentProd.version} <span className="text-xs font-normal text-muted-foreground">{fmtDate(data.currentProd.releasedAt)}</span></> : "Nothing yet"}</p>
      {pending.length > 0 && <p className="mb-2 flex items-center gap-1.5 text-xs"><MigrationPending /> {pending.map((r) => r.version).join(", ")}</p>}
      {upcoming.length > 0 && (
        <ul className="mb-3 space-y-1">
          {upcoming.map((r) => (
            <li key={r.id} className="flex items-center gap-2 text-xs">
              <Link href={`/projects/${projectKey}/releases/${r.version}`} className="font-mono font-bold text-primary hover:underline">{r.version}</Link>
              <StatusPill status={r.status} /><span className="ml-auto text-muted-foreground">{r.ticketCount} tickets</span>
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-3 text-xs font-medium text-primary">
        <Link href={`/projects/${projectKey}/releases`} className="hover:underline">All releases</Link>
        <Link href={`/projects/${projectKey}/releases?view=prod`} className="hover:underline">What&apos;s on prod</Link>
      </div>
    </section>
  );
}
