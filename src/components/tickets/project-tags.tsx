"use client";

import { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { api, ApiError } from "@/lib/client";
import { ConfirmDialog } from "@/components/ui/dialog";
import { useToast } from "@/components/providers";
import type { Tag } from "@/components/tickets/tag-picker";

type LabelRow = Tag & { projectId: string | null };

/** Project page card: every tag usable in the project. Managers rename, recolor and delete. */
export function ProjectTags({ projectKey }: { projectKey: string }) {
  const { toast } = useToast();
  const [labels, setLabels] = useState<LabelRow[] | null>(null);
  const [canManage, setCanManage] = useState(false);
  const [canCreate, setCanCreate] = useState(false);
  const [name, setName] = useState("");
  const [deleting, setDeleting] = useState<LabelRow | null>(null);

  const load = () => api<{ labels: LabelRow[]; canManage: boolean; canCreate: boolean }>(`/api/projects/${projectKey}/labels`)
    .then((d) => { setLabels(d.labels); setCanManage(d.canManage); setCanCreate(d.canCreate); })
    .catch(() => setLabels([]));
  useEffect(() => { void load(); }, [projectKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (fn: () => Promise<unknown>, okMsg: string) => {
    try { await fn(); toast({ title: okMsg, variant: "success" }); }
    catch (e) { toast({ title: e instanceof ApiError ? e.message : "Failed", variant: "error" }); }
    await load();
  };
  const update = (l: LabelRow, json: Partial<Tag>) => run(() => api(`/api/labels/${l.id}`, { method: "PATCH", json }), "Tag updated");

  return (
    <section className="rounded-xl border bg-card p-4 shadow-sm">
      <h2 className="mb-3 text-sm font-semibold">Tags</h2>
      {labels === null ? null : labels.length === 0 ? (
        <p className="text-xs text-muted-foreground">No tags yet.</p>
      ) : canManage ? (
        <ul className="space-y-1.5">
          {labels.map((l) => (
            <li key={l.id + l.name + l.color} className="flex items-center gap-2 text-xs">
              <input type="color" defaultValue={l.color} aria-label={`Color of ${l.name}`} className="h-6 w-6 cursor-pointer rounded border-0 bg-transparent p-0"
                onBlur={(e) => { if (e.target.value !== l.color) void update(l, { color: e.target.value }); }} />
              <input defaultValue={l.name} aria-label={`Name of ${l.name}`} maxLength={40} className="h-7 min-w-0 flex-1 rounded-md border border-input bg-card px-2"
                onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== l.name) void update(l, { name: v }); }} />
              {l.projectId === null && <span className="text-[10px] text-muted-foreground" title="Shared by all projects">global</span>}
              <button type="button" aria-label={`Delete tag ${l.name}`} className="text-muted-foreground hover:text-destructive" onClick={() => setDeleting(l)}>
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {labels.map((l) => (
            <span key={l.id} className="rounded-full px-2 py-0.5 text-[11px] font-medium" style={{ backgroundColor: l.color + "1c", color: l.color }}>{l.name}</span>
          ))}
        </div>
      )}
      {canCreate && (
        <form className="mt-3 flex gap-2" onSubmit={(e) => {
          e.preventDefault();
          const v = name.trim();
          if (!v) return;
          setName("");
          void run(() => api(`/api/projects/${projectKey}/labels`, { method: "POST", json: { name: v } }), `Tag "${v}" added`);
        }}>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="New tag" maxLength={40} aria-label="New tag name"
            className="h-7 min-w-0 flex-1 rounded-md border border-input bg-card px-2 text-xs" />
          <button type="submit" className="rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground">Add</button>
        </form>
      )}
      <ConfirmDialog
        open={deleting !== null} onClose={() => setDeleting(null)}
        onConfirm={() => { const l = deleting!; setDeleting(null); void run(() => api(`/api/labels/${l.id}`, { method: "DELETE" }), `Tag "${l.name}" deleted`); }}
        title={`Delete tag "${deleting?.name ?? ""}"?`}
        message={deleting?.projectId === null
          ? "This is a global tag: it comes off tickets in every project. Each ticket's activity will show it was removed."
          : "It comes off every ticket in this project. Each ticket's activity will show it was removed."}
        confirmLabel="Delete" danger
      />
    </section>
  );
}
