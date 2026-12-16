"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Pencil, Trash2, BookOpen } from "lucide-react";
import { api, ApiError } from "@/lib/client";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/field";
import { ConfirmDialog } from "@/components/ui/dialog";
import { useToast } from "@/components/providers";

type Comp = {
  id: string; name: string; description: string | null; wikiPageId: string | null;
  wikiPage: { id: string; slug: string; title: string; space: string } | null;
  openTickets: number; openBugs: number;
};
type Draft = { name: string; description: string; wikiPageId: string };
const EMPTY: Draft = { name: "", description: "", wikiPageId: "" };

/** Project page card: components (modules) with open ticket and bug counts and a wiki link. project.manage can create, edit and delete. */
export function ProjectComponents({ projectKey, projectId }: { projectKey: string; projectId: string }) {
  const { toast } = useToast();
  const [rows, setRows] = useState<Comp[] | null>(null);
  const [canManage, setCanManage] = useState(false);
  const [pages, setPages] = useState<{ id: string; title: string }[]>([]);
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [deleting, setDeleting] = useState<Comp | null>(null);

  const load = () => api<{ components: Comp[]; canManage: boolean }>(`/api/projects/${projectKey}/components`)
    .then((d) => { setRows(d.components); setCanManage(d.canManage); }).catch(() => setRows([]));
  useEffect(() => { void load(); }, [projectKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (canManage) api<{ pages: { id: string; title: string }[] }>(`/api/wiki/pages?space=${projectKey}`).then((d) => setPages(d.pages)).catch(() => {});
  }, [canManage, projectKey]);

  const run = async (fn: () => Promise<unknown>, okMsg: string) => {
    try { await fn(); toast({ title: okMsg, variant: "success" }); setEditing(null); }
    catch (e) { toast({ title: e instanceof ApiError ? e.message : "Failed", variant: "error" }); }
    await load();
  };
  const body = () => ({ name: draft.name.trim(), description: draft.description.trim() || null, wikiPageId: draft.wikiPageId || null });
  const save = () => editing === "new"
    ? run(() => api(`/api/projects/${projectKey}/components`, { method: "POST", json: body() }), "Component created")
    : run(() => api(`/api/components/${editing}`, { method: "PATCH", json: body() }), "Component updated");

  const form = (
    <div className="mt-2 space-y-2 rounded-lg border bg-muted/30 p-2" data-testid="component-form">
      <Input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Component name" maxLength={60} className="h-8 text-xs" aria-label="Component name" />
      <Input value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} placeholder="Description (optional)" maxLength={500} className="h-8 text-xs" aria-label="Component description" />
      <Select value={draft.wikiPageId} onChange={(e) => setDraft({ ...draft, wikiPageId: e.target.value })} className="h-8 text-xs" aria-label="Component wiki page">
        <option value="">No wiki page</option>
        {pages.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
      </Select>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" size="sm" onClick={() => setEditing(null)}>Cancel</Button>
        <Button size="sm" disabled={!draft.name.trim()} onClick={() => void save()}>Save</Button>
      </div>
    </div>
  );

  return (
    <section className="rounded-xl border bg-card p-4 shadow-sm" data-testid="components-card">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-semibold">Components</h2>
        {canManage && editing !== "new" && <Button variant="ghost" size="sm" onClick={() => { setDraft(EMPTY); setEditing("new"); }}>+ Add</Button>}
      </div>
      {rows === null ? null : rows.length === 0 && editing !== "new" ? (
        <p className="text-xs text-muted-foreground">No components yet. Components group a project&apos;s tickets by module.</p>
      ) : (
        <ul className="space-y-2.5">
          {rows.map((c) => (
            <li key={c.id} data-testid={`component-${c.name}`}>
              {editing === c.id ? form : (
                <div className="text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold">{c.name}</span>
                    <Link href={`/tickets?projectId=${projectId}&componentId=${c.id}`} className="text-primary hover:underline" data-testid="component-open">{c.openTickets} open</Link>
                    <span className="text-muted-foreground" data-testid="component-bugs">{c.openBugs} {c.openBugs === 1 ? "bug" : "bugs"}</span>
                    {canManage && (
                      <span className="ml-auto flex gap-0.5">
                        <button aria-label={`Edit ${c.name}`} className="rounded p-1 text-muted-foreground hover:bg-muted" onClick={() => { setDraft({ name: c.name, description: c.description ?? "", wikiPageId: c.wikiPageId ?? "" }); setEditing(c.id); }}><Pencil className="h-3 w-3" /></button>
                        <button aria-label={`Delete ${c.name}`} className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-destructive" onClick={() => setDeleting(c)}><Trash2 className="h-3 w-3" /></button>
                      </span>
                    )}
                  </div>
                  {c.description && <p className="text-muted-foreground">{c.description}</p>}
                  {c.wikiPage && <Link href={`/wiki/${c.wikiPage.space}/${c.wikiPage.slug}`} className="inline-flex items-center gap-1 text-primary hover:underline"><BookOpen className="h-3 w-3" /> {c.wikiPage.title}</Link>}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {editing === "new" && form}
      <ConfirmDialog open={Boolean(deleting)} onClose={() => setDeleting(null)}
        onConfirm={async () => { const c = deleting!; setDeleting(null); await run(() => api(`/api/components/${c.id}`, { method: "DELETE" }), "Component deleted"); }}
        title={`Delete ${deleting?.name ?? "component"}?`} message="Its tickets keep everything else and lose only the component. Each ticket's activity records it." confirmLabel="Delete" danger />
    </section>
  );
}
