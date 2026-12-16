"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Activity } from "lucide-react";
import { api } from "@/lib/client";
import { fmtDate } from "@/lib/utils";
import { StatusPill } from "./shared";

type Health = {
  latestProd: { version: string; releasedAt: string | null; daysAgo: number | null } | null;
  openRelease: { version: string; status: string; ready: boolean; failing: number; plannedDate: string | null } | null;
  overdue: number; slaBreaches: number;
  testPlan: { key: string; name: string; passRate: number | null; counts: { PASS: number; FAIL: number; NOT_RUN: number; total: number } } | null;
  openBugsByComponent: { component: string; count: number }[];
  migrationPending: string[];
};

const Stat = ({ label, value, tone, id }: { label: string; value: React.ReactNode; tone?: string; id: string }) => (
  <div className="rounded-lg border p-3" data-testid={id}><p className="text-[11px] text-muted-foreground">{label}</p><p className={`text-base font-bold ${tone ?? ""}`}>{value}</p></div>
);

/** Project health: what is on PROD, what is next, and what is slipping. */
export function ProjectHealth({ projectKey }: { projectKey: string }) {
  const [h, setH] = useState<Health | null>(null);
  useEffect(() => { api<Health>(`/api/projects/${projectKey}/health`).then(setH).catch(() => {}); }, [projectKey]);
  if (!h) return null;
  return (
    <section className="rounded-xl border bg-card p-4 shadow-sm" data-testid="health-section">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold"><Activity className="h-4 w-4" /> Project health</h2>
        <Link href={`/projects/${projectKey}/release-report`} className="text-xs font-medium text-primary hover:underline" data-testid="health-report-link">Release report</Link>
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <Stat id="h-prod" label="On PROD" value={h.latestProd ? <>{h.latestProd.version} <span className="text-xs font-normal text-muted-foreground">{h.latestProd.daysAgo === null ? "" : `${h.latestProd.daysAgo}d ago`}</span></> : "Nothing yet"} />
        <Stat id="h-open" label="Open release" value={h.openRelease ? <span className="flex items-center gap-1.5">{h.openRelease.version} <StatusPill status={h.openRelease.status} /></span> : "None"} />
        <Stat id="h-overdue" label="Overdue tickets" value={h.overdue} tone={h.overdue ? "text-destructive" : ""} />
        <Stat id="h-sla" label="SLA breaches" value={h.slaBreaches} tone={h.slaBreaches ? "text-destructive" : ""} />
        <Stat id="h-tests" label={h.testPlan ? `Pass rate (${h.testPlan.key})` : "Test pass rate"} value={h.testPlan ? (h.testPlan.passRate === null ? "Not run" : `${h.testPlan.passRate}%`) : "No plan"} />
        <Stat id="h-migration" label="Migration pending" value={h.migrationPending.length ? h.migrationPending.join(", ") : "No"} tone={h.migrationPending.length ? "text-orange-600" : ""} />
        <div className="col-span-2 rounded-lg border p-3" data-testid="h-bugs">
          <p className="mb-1 text-[11px] text-muted-foreground">Open bugs by component</p>
          {h.openBugsByComponent.length === 0 ? <p className="text-xs">No open bugs</p> : (
            <ul className="text-xs">{h.openBugsByComponent.map((b) => <li key={b.component} className="flex justify-between"><span>{b.component}</span><b>{b.count}</b></li>)}</ul>
          )}
        </div>
      </div>
      {h.openRelease && !h.openRelease.ready && <p className="mt-2 text-[11px] text-muted-foreground" data-testid="h-open-detail">{h.openRelease.version} has {h.openRelease.failing} failing PROD check{h.openRelease.failing === 1 ? "" : "s"}{h.openRelease.plannedDate ? `, planned ${fmtDate(h.openRelease.plannedDate)}` : ""}.</p>}
    </section>
  );
}
