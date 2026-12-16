"use client";

import { use, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, X } from "lucide-react";
import { api, ApiError } from "@/lib/client";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, Dialog } from "@/components/ui/dialog";
import { Input, Label, Select, Skeleton, Textarea } from "@/components/ui/field";
import { StatusBadge, TypeIcon } from "@/components/tickets/badges";
import { useToast } from "@/components/providers";
import { SuggestFromCommits } from "@/components/releases/suggestions";
import { Crumbs, EnvBadge, MigrationPending, StatusPill, type ReleaseList, type ReleasePerms } from "@/components/releases/shared";
import { draftNotes, type Checklist } from "@/lib/releases/rules";
import { renderRichText } from "@/lib/rich-text";
import { fmtDate, fmtDateTime, fullName } from "@/lib/utils";

type Person = { id: string; firstName: string; lastName: string } | null;
type Detail = {
  release: {
    id: string; version: string; name: string | null; status: string; plannedDate: string | null; releasedAt: string | null; notes: string;
    hasMigration: boolean; migrationRunAt: string | null; migrationRunBy: Person; migrationPending: boolean;
    signedOffAt: string | null; signedOffBy: Person; testPlan: { id: string; key: string; name: string } | null;
  };
  tickets: { id: string; key: string; title: string; type: { name: string }; status: { name: string; color: string; category: string }; shippedTitle: string | null }[];
  deployments: { id: string; environment: string; status: string; commitSha: string | null; source: string; notes: string | null; deployedAt: string; deployedBy: Person }[];
  hiddenTicketCount: number;
  wikiPage: { id: string; slug: string; title: string; space: string } | null;
  checklist: Checklist;
  permissions: ReleasePerms;
};
type Plan = { id: string; key: string; name: string };
const errMsg = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

export default function ReleasePage({ params }: { params: Promise<{ key: string; version: string }> }) {
  const { key, version } = use(params);
  const PK = key.toUpperCase();
  const router = useRouter();
  const { toast } = useToast();
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [keys, setKeys] = useState("");
  const [deploy, setDeploy] = useState<"QA" | "PROD" | null>(null);
  const [deployForm, setDeployForm] = useState({ commitSha: "", notes: "", status: "SUCCESS" });
  const [confirm, setConfirm] = useState<"rollback" | "delete" | null>(null);
  const [notes, setNotes] = useState<string | null>(null); // null = not editing
  const [preview, setPreview] = useState(false);

  const load = useCallback(async () => {
    try {
      const list = await api<ReleaseList>(`/api/projects/${PK}/releases`);
      const row = list.releases.find((r) => r.version === version);
      if (!row) return setError(`Release ${version} not found`);
      setData(await api<Detail>(`/api/releases/${row.id}`));
    } catch (e) { setError(errMsg(e, "Failed to load the release")); }
  }, [PK, version]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    api<{ projects: { id: string; key: string }[] }>("/api/meta").then(async (m) => {
      const p = m.projects.find((x) => x.key === PK);
      if (p) setPlans((await api<{ testPlans: Plan[] }>(`/api/test-plans?projectId=${p.id}&pageSize=100`)).testPlans);
    }).catch(() => {});
  }, [PK]);

  const grouped = useMemo(() => {
    const g = new Map<string, Detail["tickets"]>();
    for (const t of data?.tickets ?? []) g.set(t.type.name, [...(g.get(t.type.name) ?? []), t]);
    return [...g.entries()];
  }, [data]);

  if (error) return <p className="text-sm text-destructive">{error}</p>;
  if (!data) return <div className="space-y-4"><Skeleton className="h-24" /><Skeleton className="h-64" /></div>;
  const { release: r, permissions: perm, checklist } = data;
  const locked = !["PLANNED", "IN_QA", "READY"].includes(r.status);
  const base = `/api/releases/${r.id}`;

  const act = async (fn: () => Promise<unknown>, okMsg: string) => {
    try { await fn(); toast({ title: okMsg, variant: "success" }); await load(); }
    catch (e) { toast({ title: errMsg(e, "Failed"), variant: "error" }); await load(); }
  };
  const addTickets = (e: React.FormEvent) => {
    e.preventDefault();
    const ticketKeys = keys.split(/[\s,]+/).filter(Boolean);
    if (ticketKeys.length) void act(async () => { await api(`${base}/tickets`, { method: "POST", json: { ticketKeys } }); setKeys(""); }, "Tickets added");
  };
  const submitDeploy = () => act(async () => {
    await api("/api/releases/deployments", { method: "POST", json: { project: PK, version: r.version, environment: deploy, status: deployForm.status, commitSha: deployForm.commitSha.trim() || undefined, notes: deployForm.notes.trim() || undefined } });
    setDeploy(null);
  }, `${deploy} deployment recorded`);
  const publish = () => act(async () => { await api(`${base}/wiki`, { method: "POST" }); }, data.wikiPage ? "Wiki page updated" : "Published to the wiki");
  const emailNotes = () => act(async () => { await api(`${base}/email-notes`, { method: "POST" }); }, "Release notes emailed to the project members");
  const saveNotes = () => act(async () => { await api(base, { method: "PATCH", json: { notes } }); setNotes(null); setPreview(false); }, "Release notes saved");

  const prodBlocked = !checklist.ready && r.status !== "RELEASED";

  return (
    <div className="space-y-5">
      <Crumbs>
        <Link href="/projects" className="hover:text-primary hover:underline">Projects</Link> /
        <Link href={`/projects/${PK}`} className="hover:text-primary hover:underline">{PK}</Link> /
        <Link href={`/projects/${PK}/releases`} className="hover:text-primary hover:underline">Releases</Link> /
        <span className="font-semibold text-foreground">{r.version}</span>
      </Crumbs>

      <header className="flex flex-wrap items-center gap-3 rounded-xl border bg-card p-5 shadow-sm">
        <div className="min-w-0 flex-1">
          <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight"><span className="font-mono" data-testid="release-version">{r.version}</span><StatusPill status={r.status} />{r.migrationPending && <MigrationPending />}</h1>
          <p className="mt-1 text-xs text-muted-foreground">
            {r.name ? `${r.name} · ` : ""}{r.releasedAt ? `Released ${fmtDate(r.releasedAt)}` : r.plannedDate ? `Planned ${fmtDate(r.plannedDate)}` : "No date planned"}
            {r.testPlan && <> {"·"} Test plan <Link href={`/test-plans/${r.testPlan.key}`} className="text-primary hover:underline">{r.testPlan.key}</Link></>}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {perm.manage && r.status !== "RELEASED" && r.status !== "ROLLED_BACK" && <Button variant="outline" onClick={() => { setDeployForm({ commitSha: "", notes: "", status: "SUCCESS" }); setDeploy("QA"); }}>Record QA deployment</Button>}
          {perm.deployProd && r.status !== "ROLLED_BACK" && (
            <Button disabled={prodBlocked} title={prodBlocked ? "Fix the failing checks first" : undefined} onClick={() => { setDeployForm({ commitSha: "", notes: "", status: "SUCCESS" }); setDeploy("PROD"); }}>Record PROD deployment</Button>
          )}
          {perm.deployProd && r.status === "RELEASED" && <Button variant="danger" onClick={() => setConfirm("rollback")}>Roll back</Button>}
          {perm.manage && r.status === "PLANNED" && <Button variant="ghost" onClick={() => setConfirm("delete")}>Delete</Button>}
        </div>
      </header>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <section className="rounded-xl border bg-card p-4 shadow-sm">
            <h2 className="mb-3 text-sm font-semibold">Tickets ({data.tickets.length + data.hiddenTicketCount})</h2>
            {perm.manage && !locked && (
              <form onSubmit={addTickets} className="mb-3 flex gap-2">
                <Input value={keys} onChange={(e) => setKeys(e.target.value)} placeholder={`${PK}-12, ${PK}-13`} aria-label="Ticket keys to add" />
                <Button type="submit" variant="outline">Add</Button>
              </form>
            )}
            {perm.manage && !locked && <SuggestFromCommits releaseId={r.id} onAdded={load} />}
            {locked && <p className="mb-3 text-xs text-muted-foreground">{r.status === "RELEASED" ? "Released: the ticket list is locked. Further changes need a new version." : "Rolled back: the ticket list is locked. Add these tickets to a newer version."}</p>}
            {data.hiddenTicketCount > 0 && <p className="mb-3 text-xs text-muted-foreground" data-testid="hidden-tickets">{data.hiddenTicketCount} more ticket{data.hiddenTicketCount === 1 ? "" : "s"} you don't have access to.</p>}
            {grouped.length === 0 && data.hiddenTicketCount === 0 ? <p className="text-xs text-muted-foreground">No tickets yet.</p> : grouped.map(([type, rows]) => (
              <div key={type} className="mb-3">
                <h3 className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-muted-foreground"><TypeIcon name={type} size="sm" /> {type} ({rows.length})</h3>
                <ul className="divide-y rounded-lg border">
                  {rows.map((t) => (
                    <li key={t.id} className="flex items-center gap-2.5 px-3 py-2 text-sm" data-testid={`rt-${t.key}`}>
                      <Link href={`/tickets/${t.key}`} className="shrink-0 font-mono text-[11px] font-bold text-primary hover:underline">{t.key}</Link>
                      <span className="min-w-0 flex-1 truncate">{t.shippedTitle ?? t.title}</span>
                      <StatusBadge name={t.status.name} color={t.status.color} size="sm" />
                      {perm.manage && !locked && (
                        <button type="button" aria-label={`Remove ${t.key}`} className="text-muted-foreground hover:text-destructive" onClick={() => void act(() => api(`${base}/tickets`, { method: "DELETE", json: { ticketKeys: [t.key] } }), `${t.key} removed`)}><X className="h-3.5 w-3.5" /></button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </section>

          <section className="rounded-xl border bg-card p-4 shadow-sm">
            <div className="mb-3 flex items-center gap-2">
              <h2 className="flex-1 text-sm font-semibold">Release notes</h2>
              {data.wikiPage && notes === null && <Link href={`/wiki/${data.wikiPage.space}/${data.wikiPage.slug}`} className="text-xs font-medium text-primary hover:underline" data-testid="release-wiki-link">View in wiki</Link>}
              {perm.manage && perm.wiki && notes === null && <Button size="sm" variant="outline" onClick={() => void publish()} data-testid="publish-wiki">{data.wikiPage ? "Update wiki page" : "Publish to wiki"}</Button>}
              {perm.manage && r.status === "RELEASED" && notes === null && <Button size="sm" variant="outline" onClick={() => void emailNotes()} data-testid="email-notes">Email release notes to project members</Button>}
              {perm.manage && notes === null && <Button size="sm" variant="outline" onClick={() => { setNotes(r.notes); setPreview(false); }}>Edit</Button>}
              {notes !== null && (
                <>
                  <Button size="sm" variant="ghost" onClick={() => setPreview(!preview)}>{preview ? "Edit" : "Preview"}</Button>
                  <Button size="sm" variant="outline" disabled={data.tickets.length === 0} onClick={() => setNotes(draftNotes(data.tickets.map((t) => ({ key: t.key, title: t.shippedTitle ?? t.title, typeName: t.type.name }))))}>Draft from tickets</Button>
                  <Button size="sm" variant="ghost" onClick={() => setNotes(null)}>Cancel</Button>
                  <Button size="sm" onClick={() => void saveNotes()}>Save</Button>
                </>
              )}
            </div>
            {notes !== null && !preview ? (
              <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={12} aria-label="Release notes" className="font-mono text-xs" placeholder="Markdown: ## Features, - item, **bold**" />
            ) : (notes ?? r.notes).trim() ? (
              // renderRichText sanitizes (DOMPurify) after rendering markdown
              <div className="prose-sm max-w-none text-sm [&_h2]:mt-3 [&_h2]:text-base [&_h2]:font-bold [&_li]:ml-4 [&_li]:list-disc" data-testid="notes-preview" dangerouslySetInnerHTML={{ __html: renderRichText(notes ?? r.notes) }} />
            ) : <p className="text-xs text-muted-foreground">No release notes yet.</p>}
          </section>

          <section className="rounded-xl border bg-card p-4 shadow-sm">
            <h2 className="mb-3 text-sm font-semibold">Deployments</h2>
            {data.deployments.length === 0 ? <p className="text-xs text-muted-foreground">Nothing deployed yet.</p> : (
              <ul className="divide-y text-sm" data-testid="deployments">
                {data.deployments.map((d) => (
                  <li key={d.id} className="flex flex-wrap items-center gap-2 py-2">
                    <EnvBadge env={d.environment as "QA" | "PROD"} on={d.status === "SUCCESS"} />
                    <span className={d.status === "SUCCESS" ? "text-xs" : "text-xs font-semibold text-destructive"}>{d.status.replace("_", " ")}</span>
                    {d.commitSha && <code className="rounded bg-muted px-1 text-[11px]">{d.commitSha.slice(0, 8)}</code>}
                    <span className="text-xs text-muted-foreground">{d.deployedBy ? fullName(d.deployedBy) : d.source === "CI" ? "CI" : "-"} {"·"} {fmtDateTime(d.deployedAt)}</span>
                    {d.notes && <span className="w-full text-xs text-muted-foreground">{d.notes}</span>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <div className="space-y-4">
          <section className="rounded-xl border bg-card p-4 shadow-sm" data-testid="checklist">
            <h2 className="mb-1 text-sm font-semibold">PROD readiness</h2>
            <p className={`mb-3 text-xs font-medium ${checklist.ready ? "text-emerald-600" : "text-destructive"}`}>{r.status === "RELEASED" ? "On PROD" : checklist.ready ? "Ready to deploy" : "Blocked"}</p>
            <ul className="space-y-2">
              {checklist.items.map((i) => (
                <li key={i.id} className="flex items-start gap-2 text-xs" data-testid={`check-${i.id}`} data-ok={i.ok}>
                  <span className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-white ${i.ok ? "bg-emerald-500" : "bg-destructive"}`}>{i.ok ? <Check className="h-3 w-3" /> : <X className="h-3 w-3" />}</span>
                  <span><b>{i.label}</b><br /><span className="text-muted-foreground">{i.reason}</span></span>
                </li>
              ))}
            </ul>
            {perm.deployProd && !locked && (
              <div className="mt-3 border-t pt-3">
                {r.signedOffAt
                  ? <Button size="sm" variant="outline" onClick={() => void act(() => api(`${base}/signoff`, { method: "DELETE" }), "Sign-off removed")}>Revoke sign-off</Button>
                  : <Button size="sm" onClick={() => void act(() => api(`${base}/signoff`, { method: "POST" }), "Signed off")}>Sign off for PROD</Button>}
                {r.signedOffAt && <p className="mt-1.5 text-[11px] text-muted-foreground">By {fullName(r.signedOffBy)} on {fmtDate(r.signedOffAt)}</p>}
              </div>
            )}
          </section>

          <section className="rounded-xl border bg-card p-4 shadow-sm">
            <h2 className="mb-2 text-sm font-semibold">Details</h2>
            {perm.manage && !locked ? (
              <div className="space-y-3 text-xs">
                <div><Label htmlFor="rel-plan">Test plan (blocks PROD until it passes)</Label>
                  <Select id="rel-plan" value={r.testPlan?.id ?? ""} onChange={(e) => void act(() => api(base, { method: "PATCH", json: { testPlanId: e.target.value || null } }), "Test plan updated")}>
                    <option value="">None</option>{plans.map((p) => <option key={p.id} value={p.id}>{p.key} {p.name}</option>)}
                  </Select></div>
                <label className="flex items-center gap-2"><input type="checkbox" checked={r.hasMigration} onChange={(e) => void act(() => api(base, { method: "PATCH", json: { hasMigration: e.target.checked } }), "Updated")} /> Needs a manual DB migration</label>
              </div>
            ) : <p className="text-xs text-muted-foreground">{r.hasMigration ? "Needs a manual DB migration" : "No manual DB migration"}</p>}

            {r.hasMigration && r.status === "RELEASED" && (
              <div className="mt-3 border-t pt-3 text-xs">
                {r.migrationRunAt
                  ? <p className="text-emerald-600">Migration run on PROD by {fullName(r.migrationRunBy)} on {fmtDate(r.migrationRunAt)}</p>
                  : perm.deployProd
                    ? <Button size="sm" onClick={() => void act(() => api(`${base}/migration`, { method: "POST" }), "Migration marked as run")}>Migration run on PROD</Button>
                    : <p className="text-orange-600">Migration pending. Someone with release.deploy_prod ticks it once it has run.</p>}
              </div>
            )}
          </section>
        </div>
      </div>

      <Dialog open={deploy !== null} onClose={() => setDeploy(null)} title={`Record ${deploy} deployment of ${r.version}`}>
        <form className="space-y-3 px-5 py-4" onSubmit={(e) => { e.preventDefault(); void submitDeploy(); }}>
          <div><Label htmlFor="dep-status">Result</Label><Select id="dep-status" value={deployForm.status} onChange={(e) => setDeployForm({ ...deployForm, status: e.target.value })}><option value="SUCCESS">Success</option><option value="FAILED">Failed</option></Select></div>
          <div><Label htmlFor="dep-sha">Commit</Label><Input id="dep-sha" value={deployForm.commitSha} onChange={(e) => setDeployForm({ ...deployForm, commitSha: e.target.value })} placeholder="optional git SHA" maxLength={64} /></div>
          <div><Label htmlFor="dep-notes">Notes</Label><Textarea id="dep-notes" value={deployForm.notes} onChange={(e) => setDeployForm({ ...deployForm, notes: e.target.value })} rows={3} maxLength={2000} /></div>
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setDeploy(null)}>Cancel</Button><Button type="submit">Record {deploy} deployment</Button></div>
        </form>
      </Dialog>
      <ConfirmDialog open={confirm === "rollback"} onClose={() => setConfirm(null)} danger confirmLabel="Roll back"
        title={`Roll back ${r.version}?`} message="The version is marked rolled back. Its tickets can then be added to a newer version."
        onConfirm={() => void act(() => api(`${base}/rollback`, { method: "POST", json: {} }), "Rolled back")} />
      <ConfirmDialog open={confirm === "delete"} onClose={() => setConfirm(null)} danger confirmLabel="Delete"
        title={`Delete ${r.version}?`} message="Its tickets stay as they are."
        onConfirm={() => { void api(base, { method: "DELETE" }).then(() => router.push(`/projects/${PK}/releases`)).catch((e) => toast({ title: errMsg(e, "Failed"), variant: "error" })); }} />
    </div>
  );
}
