"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api, ApiError } from "@/lib/client";
import { Skeleton, EmptyState } from "@/components/ui/field";
import { Crumbs } from "@/components/releases/shared";
import { fmtDate } from "@/lib/utils";

type Row = { id: string; version: string; status: string; releasedAt: string | null; ticketCount: number; byType: Record<string, number>; scopeAdded: number; cycleTimeDays: number | null; escapedDefects: number };
type Report = { project: { key: string; name: string }; releases: Row[]; aggregate: boolean };
const COLORS = ["#6366f1", "#ef4444", "#10b981", "#f59e0b", "#06b6d4", "#8b5cf6", "#64748b"];

/** Per-version report: tickets by type, scope added late, cycle time and escaped defects. */
export default function ReleaseReportPage({ params }: { params: Promise<{ key: string }> }) {
  const { key } = use(params);
  const PK = key.toUpperCase();
  const [data, setData] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api<Report>(`/api/projects/${PK}/release-report`).then(setData).catch((e) => setError(e instanceof ApiError ? e.message : "Failed to load the report")); }, [PK]);
  if (error) return <p className="text-sm text-destructive">{error}</p>;
  if (!data) return <div className="space-y-4"><Skeleton className="h-24" /><Skeleton className="h-64" /></div>;

  const types = [...new Set(data.releases.flatMap((r) => Object.keys(r.byType)))];
  const chart = [...data.releases].reverse().map((r) => ({ version: r.version, ...r.byType, "Scope added late": r.scopeAdded, "Escaped defects": r.escapedDefects }));
  return (
    <div className="space-y-4">
      <Crumbs>
        <Link href="/projects" className="hover:text-primary hover:underline">Projects</Link> /
        <Link href={`/projects/${PK}`} className="hover:text-primary hover:underline">{PK}</Link> /
        <Link href={`/projects/${PK}/releases`} className="hover:text-primary hover:underline">Releases</Link> /
        <span className="font-semibold text-foreground">Report</span>
      </Crumbs>
      <h1 className="text-lg font-bold tracking-tight">{data.project.name} release report</h1>
      <p className="text-xs text-muted-foreground">{data.aggregate ? "Counts cover every ticket in each release." : "Counts cover only the tickets you can see."} Scope added late = tickets added after the first QA deployment or the planned date. Cycle time = median days from ticket creation to release.</p>
      {data.releases.length === 0 ? <EmptyState title="No releases yet" /> : (
        <>
          <section className="rounded-xl border bg-card p-4 shadow-sm" data-testid="report-chart">
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chart}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="version" fontSize={11} /><YAxis allowDecimals={false} fontSize={11} /><Tooltip /><Legend />
                  {types.map((t, i) => <Bar key={t} dataKey={t} stackId="t" fill={COLORS[i % COLORS.length]} isAnimationActive={false} />)}
                  <Bar dataKey="Scope added late" fill="#f59e0b" isAnimationActive={false} /><Bar dataKey="Escaped defects" fill="#dc2626" isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>
          <section className="overflow-x-auto rounded-xl border bg-card shadow-sm">
            <table className="w-full text-sm" data-testid="report-table">
              <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="px-4 py-2">Version</th><th>Status</th><th>Released</th><th>Tickets</th><th>By type</th><th>Scope added late</th><th>Cycle time (days)</th><th>Escaped defects</th></tr></thead>
              <tbody>
                {data.releases.map((r) => (
                  <tr key={r.id} className="border-b last:border-0" data-testid={`report-${r.version}`}>
                    <td className="px-4 py-2 font-mono font-bold"><Link href={`/projects/${PK}/releases/${r.version}`} className="text-primary hover:underline">{r.version}</Link></td>
                    <td className="text-xs">{r.status.replace("_", " ")}</td>
                    <td className="text-xs">{r.releasedAt ? fmtDate(r.releasedAt) : "-"}</td>
                    <td data-col="tickets">{r.ticketCount}</td>
                    <td className="text-xs">{Object.entries(r.byType).map(([t, n]) => `${t} ${n}`).join(", ") || "-"}</td>
                    <td data-col="scope">{r.scopeAdded}</td>
                    <td data-col="cycle">{r.cycleTimeDays ?? "-"}</td>
                    <td data-col="escaped">{r.escapedDefects}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </>
      )}
    </div>
  );
}
