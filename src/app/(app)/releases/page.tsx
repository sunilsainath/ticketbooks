"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { api, ApiError } from "@/lib/client";
import { useSavedState } from "@/lib/saved-filters";
import { Button } from "@/components/ui/button";
import { Select, Skeleton, FilterSelect } from "@/components/ui/field";
import { StatusPill } from "@/components/releases/shared";
import { fmtDate } from "@/lib/utils";

type Rel = { id: string; projectKey: string; version: string; name: string | null; status: string; date: string | null; plannedDate: string | null; ticketCount: number };
type Cal = { releases: Rel[]; upcoming: Rel[] };
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const ymd = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

/** Release calendar across projects: a month grid plus the list of open versions. */
export default function ReleasesCalendarPage() {
  const [month, setMonth] = useState(() => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), 1); });
  const [project, setProject, ready] = useSavedState("releases", "project", "");
  const [projects, setProjects] = useState<string[]>([]);
  const [data, setData] = useState<Cal | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { api<{ projects: { key: string }[] }>("/api/meta").then((m) => setProjects(m.projects.map((p) => p.key))).catch(() => {}); }, []);
  useEffect(() => {
    if (!ready) return;
    setData(null);
    const sp = new URLSearchParams({ from: month.toISOString(), to: new Date(month.getFullYear(), month.getMonth() + 1, 1).toISOString() });
    if (project) sp.set("project", project);
    api<Cal>(`/api/releases/calendar?${sp}`).then((d) => { setData(d); setError(null); }).catch((e) => setError(e instanceof ApiError ? e.message : "Failed to load releases"));
  }, [month, project, ready]);

  const cells = useMemo(() => {
    const lead = (month.getDay() + 6) % 7;
    const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    return [...Array(lead).fill(null), ...Array.from({ length: count }, (_, i) => new Date(month.getFullYear(), month.getMonth(), i + 1))] as (Date | null)[];
  }, [month]);
  const byDay = useMemo(() => {
    const m = new Map<string, Rel[]>();
    for (const r of data?.releases ?? []) if (r.date) { const k = ymd(new Date(r.date)); m.set(k, [...(m.get(k) ?? []), r]); }
    return m;
  }, [data]);
  const shift = (n: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1));
  const label = month.toLocaleDateString(undefined, { month: "long", year: "numeric" });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="flex flex-1 items-center gap-2 text-lg font-bold tracking-tight"><CalendarDays className="h-5 w-5 text-primary" /> Releases</h1>
        <FilterSelect value={project} onChange={(e) => setProject(e.target.value)} aria-label="Project filter">
          <option value="">Project</option>{projects.map((k) => <option key={k} value={k}>{k}</option>)}
        </FilterSelect>
        <Button variant="outline" size="sm" onClick={() => shift(-1)} aria-label="Previous month"><ChevronLeft className="h-4 w-4" /></Button>
        <span className="w-36 text-center text-sm font-semibold" data-testid="cal-month">{label}</span>
        <Button variant="outline" size="sm" onClick={() => shift(1)} aria-label="Next month"><ChevronRight className="h-4 w-4" /></Button>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {!data && !error ? <Skeleton className="h-96" /> : data && (
        <div className="grid gap-4 lg:grid-cols-4">
          <section className="rounded-xl border bg-card p-3 shadow-sm lg:col-span-3" data-testid="cal-grid">
            <div className="grid grid-cols-7 gap-px text-center text-[11px] font-semibold text-muted-foreground">{DAYS.map((d) => <div key={d} className="py-1">{d}</div>)}</div>
            <div className="grid grid-cols-7 gap-px bg-border">
              {cells.map((d, i) => (
                <div key={i} className="min-h-20 bg-card p-1 text-[11px]">
                  {d && <span className="text-muted-foreground">{d.getDate()}</span>}
                  {d && (byDay.get(ymd(d)) ?? []).map((r) => (
                    <Link key={r.id} href={`/projects/${r.projectKey}/releases/${r.version}`} data-testid={`cal-${r.projectKey}-${r.version}`}
                      className={`mt-0.5 block truncate rounded px-1 py-0.5 font-mono font-semibold ${r.status === "RELEASED" ? "bg-emerald-500/15 text-emerald-700" : "bg-primary/10 text-primary"}`}>{r.projectKey} {r.version}</Link>
                  ))}
                </div>
              ))}
            </div>
          </section>
          <section className="rounded-xl border bg-card p-4 shadow-sm" data-testid="cal-upcoming">
            <h2 className="mb-2 text-sm font-semibold">Upcoming</h2>
            {data.upcoming.length === 0 ? <p className="text-xs text-muted-foreground">No open releases.</p> : (
              <ul className="space-y-2">
                {data.upcoming.map((r) => (
                  <li key={r.id} className="text-xs">
                    <Link href={`/projects/${r.projectKey}/releases/${r.version}`} className="font-mono font-bold text-primary hover:underline">{r.projectKey} {r.version}</Link> <StatusPill status={r.status} />
                    <p className="text-muted-foreground">{r.plannedDate ? fmtDate(r.plannedDate) : "No date"} {"·"} {r.ticketCount} tickets</p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
