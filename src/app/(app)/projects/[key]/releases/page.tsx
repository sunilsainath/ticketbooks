"use client";

import { use, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus, Rocket } from "lucide-react";
import { api, ApiError } from "@/lib/client";
import { Button } from "@/components/ui/button";
import { EmptyState, Input, Label, Skeleton } from "@/components/ui/field";
import { useToast } from "@/components/providers";
import { Crumbs, EnvBadge, MigrationPending, StatusPill, type ReleaseList } from "@/components/releases/shared";
import { cn, fmtDate } from "@/lib/utils";

type Shipped = { key: string; title: string; status: string; releaseId: string; version: string; releasedAt: string | null };
const errMsg = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

export default function ReleasesPage({ params }: { params: Promise<{ key: string }> }) {
  const { key } = use(params);
  const PK = key.toUpperCase();
  const router = useRouter();
  const { toast } = useToast();
  const [data, setData] = useState<ReleaseList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"versions" | "prod">("versions");
  const [form, setForm] = useState({ version: "", name: "", plannedDate: "", hasMigration: false });
  const [creating, setCreating] = useState(false);

  const load = useCallback(() => api<ReleaseList>(`/api/projects/${PK}/releases`).then(setData).catch((e) => setError(errMsg(e, "Failed to load releases"))), [PK]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (new URLSearchParams(window.location.search).get("view") === "prod") setTab("prod"); }, []);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const r = await api<{ version: string }>(`/api/projects/${PK}/releases`, {
        method: "POST",
        json: { version: form.version.trim(), name: form.name.trim() || null, plannedDate: form.plannedDate ? new Date(form.plannedDate + "T12:00:00").toISOString() : null, hasMigration: form.hasMigration },
      });
      router.push(`/projects/${PK}/releases/${r.version}`);
    } catch (err) {
      toast({ title: errMsg(err, "Could not create the release"), variant: "error" });
      setCreating(false);
    }
  };

  if (error) return <p className="text-sm text-destructive">{error}</p>;
  if (!data) return <div className="space-y-4"><Skeleton className="h-20" /><Skeleton className="h-64" /></div>;
  const perms = data.permissions;

  return (
    <div className="space-y-5">
      <Crumbs>
        <Link href="/projects" className="hover:text-primary hover:underline">Projects</Link> /
        <Link href={`/projects/${PK}`} className="hover:text-primary hover:underline">{PK}</Link> /
        <span className="font-semibold text-foreground">Releases</span>
      </Crumbs>

      <header className="flex flex-wrap items-center gap-4 rounded-xl border bg-card p-5 shadow-sm">
        <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary text-white"><Rocket className="h-6 w-6" /></span>
        <div className="min-w-0 flex-1">
          <h1 className="text-lg font-bold tracking-tight">Releases</h1>
          <p className="text-xs text-muted-foreground">Version-wise delivery for {data.project.name}</p>
        </div>
        <Link href={`/projects/${PK}/release-report`} className="text-xs font-medium text-primary hover:underline" data-testid="report-link">Release report</Link>
        <div className="text-right text-xs">
          <p className="text-muted-foreground">On PROD now</p>
          <p className="text-lg font-bold" data-testid="current-prod">{data.currentProd ? data.currentProd.version : "Nothing yet"}</p>
          {data.currentProd?.releasedAt && <p className="text-muted-foreground">{fmtDate(data.currentProd.releasedAt)}</p>}
        </div>
      </header>

      <div className="flex gap-1 border-b text-sm">
        {([["versions", "Versions"], ["prod", "What's on prod"]] as const).map(([id, label]) => (
          <button key={id} type="button" onClick={() => setTab(id)}
            className={cn("-mb-px border-b-2 px-3 py-2 font-medium", tab === id ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>{label}</button>
        ))}
      </div>

      {tab === "prod" ? <OnProd projectKey={PK} /> : (
        <>
          {perms.manage && (
            <form onSubmit={create} className="flex flex-wrap items-end gap-3 rounded-xl border bg-card p-4 shadow-sm">
              <div><Label htmlFor="rel-version" required>Version</Label><Input id="rel-version" value={form.version} onChange={(e) => setForm({ ...form, version: e.target.value })} placeholder="1.4.0" className="w-28" required /></div>
              <div><Label htmlFor="rel-name">Name</Label><Input id="rel-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="December release" className="w-52" maxLength={120} /></div>
              <div><Label htmlFor="rel-date">Planned date</Label><Input id="rel-date" type="date" value={form.plannedDate} onChange={(e) => setForm({ ...form, plannedDate: e.target.value })} /></div>
              <label className="flex h-9 items-center gap-2 text-sm"><input type="checkbox" checked={form.hasMigration} onChange={(e) => setForm({ ...form, hasMigration: e.target.checked })} /> Has a manual DB migration</label>
              <Button type="submit" loading={creating}><Plus className="h-4 w-4" /> New release</Button>
            </form>
          )}

          {data.releases.length === 0 ? (
            <EmptyState title="No releases yet" description={perms.manage ? "Create the first version above." : "Ask someone with the release.manage permission to create one."} />
          ) : (
            <div className="overflow-hidden rounded-xl border bg-card shadow-sm">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                  <tr><th className="px-4 py-2">Version</th><th className="px-4 py-2">Status</th><th className="px-4 py-2">Environments</th><th className="px-4 py-2">Tickets</th><th className="px-4 py-2">Date</th></tr>
                </thead>
                <tbody className="divide-y">
                  {data.releases.map((r) => (
                    <tr key={r.id} className="hover:bg-muted/30">
                      <td className="px-4 py-2.5">
                        <Link href={`/projects/${PK}/releases/${r.version}`} className="font-mono font-bold text-primary hover:underline">{r.version}</Link>
                        {r.name && <span className="ml-2 text-muted-foreground">{r.name}</span>}
                      </td>
                      <td className="px-4 py-2.5"><StatusPill status={r.status} /></td>
                      <td className="px-4 py-2.5"><div className="flex flex-wrap gap-1"><EnvBadge env="QA" on={Boolean(r.qaDeployedAt)} /><EnvBadge env="PROD" on={r.status === "RELEASED"} />{r.migrationPending && <MigrationPending />}</div></td>
                      <td className="px-4 py-2.5 tabular-nums">{r.ticketCount}</td>
                      <td className="px-4 py-2.5 text-xs text-muted-foreground">{r.releasedAt ? `Released ${fmtDate(r.releasedAt)}` : r.plannedDate ? `Planned ${fmtDate(r.plannedDate)}` : "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {perms.project && <BranchSettings project={data.project} onSaved={load} />}
        </>
      )}
    </div>
  );
}

function OnProd({ projectKey }: { projectKey: string }) {
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<Shipped[] | null>(null);
  useEffect(() => {
    const t = setTimeout(() => api<{ tickets: Shipped[] }>(`/api/projects/${projectKey}/shipped?q=${encodeURIComponent(q)}`).then((d) => setRows(d.tickets)).catch(() => setRows([])), 200);
    return () => clearTimeout(t);
  }, [projectKey, q]);
  return (
    <section className="space-y-3">
      <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Is ABC-123 in prod? Search by key or title" aria-label="Search shipped tickets" className="max-w-md" />
      {rows === null ? <Skeleton className="h-40" /> : rows.length === 0 ? (
        <EmptyState title={q ? "No shipped ticket matches" : "Nothing has shipped to PROD yet"} />
      ) : (
        <div className="overflow-hidden rounded-xl border bg-card shadow-sm">
          <table className="w-full text-sm" data-testid="prod-table">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground"><tr><th className="px-4 py-2">Ticket</th><th className="px-4 py-2">Title</th><th className="px-4 py-2">Version</th><th className="px-4 py-2">Shipped</th></tr></thead>
            <tbody className="divide-y">
              {rows.map((r) => (
                <tr key={r.key + r.version} className="hover:bg-muted/30">
                  <td className="px-4 py-2 font-mono text-xs font-bold"><Link href={`/tickets/${r.key}`} className="text-primary hover:underline">{r.key}</Link></td>
                  <td className="px-4 py-2">{r.title}</td>
                  <td className="px-4 py-2"><Link href={`/projects/${projectKey}/releases/${r.version}`} className="font-mono text-xs hover:underline">{r.version}</Link></td>
                  <td className="px-4 py-2 text-xs text-muted-foreground">{fmtDate(r.releasedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** Branch names the CI action maps to QA and PROD. Project managers only. */
function BranchSettings({ project, onSaved }: { project: ReleaseList["project"]; onSaved: () => void }) {
  const { toast } = useToast();
  const [f, setF] = useState({ qaBranch: project.qaBranch ?? "", prodBranch: project.prodBranch ?? "", repoUrl: project.repoUrl ?? "" });
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api(`/api/projects/${project.key}`, { method: "PATCH", json: { qaBranch: f.qaBranch.trim() || null, prodBranch: f.prodBranch.trim() || null, repoUrl: f.repoUrl.trim() || null } });
      toast({ title: "Branch settings saved", variant: "success" });
      onSaved();
    } catch (err) { toast({ title: errMsg(err, "Could not save"), variant: "error" }); }
  };
  return (
    <form onSubmit={save} className="flex flex-wrap items-end gap-3 rounded-xl border bg-card p-4 shadow-sm">
      <h2 className="w-full text-sm font-semibold">Branches and repository</h2>
      <div><Label htmlFor="qa-branch">QA branch</Label><Input id="qa-branch" value={f.qaBranch} onChange={(e) => setF({ ...f, qaBranch: e.target.value })} placeholder="qa" className="w-40" /></div>
      <div><Label htmlFor="prod-branch">PROD branch</Label><Input id="prod-branch" value={f.prodBranch} onChange={(e) => setF({ ...f, prodBranch: e.target.value })} placeholder="main" className="w-40" /></div>
      <div className="min-w-64 flex-1"><Label htmlFor="repo-url">Repository URL</Label><Input id="repo-url" value={f.repoUrl} onChange={(e) => setF({ ...f, repoUrl: e.target.value })} placeholder="https://github.com/org/repo" /></div>
      <Button type="submit" variant="outline">Save</Button>
    </form>
  );
}
