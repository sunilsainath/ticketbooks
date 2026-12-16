"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { FolderKanban, Plus, Users } from "lucide-react";
import { api, ApiError } from "@/lib/client";
import { useSavedState } from "@/lib/saved-filters";
import { Skeleton, EmptyState, Input, Label, SearchField, FilterSelect, FilterToggle } from "@/components/ui/field";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";

type Project = {
  id: string; key: string; name: string; description: string | null;
  lead: { id: string; firstName: string; lastName: string; avatarUrl: string | null } | null;
  team: { id: string; name: string } | null;
  totalTickets: number; openTickets: number;
};

export default function ProjectsPage() {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [canCreate, setCanCreate] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({ name: "", key: "", description: "" });
  const [formError, setFormError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [q, setQ] = useSavedState("projects", "q", "");
  const [sort, setSort] = useSavedState("projects", "sort", "name");
  const [hideEmpty, setHideEmpty] = useSavedState("projects", "hideEmpty", false);

  useEffect(() => {
    api<{ projects: Project[] }>("/api/projects").then((d) => setProjects(d.projects)).catch((e) => setError(e instanceof ApiError ? e.message : "Failed"));
    api<{ user: { permissions: string[] } }>("/api/auth/me").then((d) => {
      const perms = d.user.permissions ?? [];
      setCanCreate(perms.includes("*") || perms.includes("project.manage"));
    }).catch(() => {});
  }, []);

  const createProject = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!form.name.trim() || !form.key.trim()) {
      setFormError("Name and key are required");
      return;
    }
    setCreating(true);
    try {
      await api("/api/projects", { method: "POST", json: { name: form.name.trim(), key: form.key.trim(), description: form.description.trim() || undefined } });
      setShowCreate(false);
      setForm({ name: "", key: "", description: "" });
      const d = await api<{ projects: Project[] }>("/api/projects");
      setProjects(d.projects);
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : "Failed to create project");
    } finally {
      setCreating(false);
    }
  };

  if (error) return <p className="text-sm text-destructive">{error}</p>;
  if (!projects) return <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{[...Array(3)].map((_, i) => <Skeleton key={i} className="h-40" />)}</div>;

  const colorFor = (key: string) => {
    let h = 0;
    for (const c of key) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return ["#2563eb", "#7c3aed", "#0891b2", "#059669", "#d97706", "#db2777", "#4f46e5", "#0f766e"][h % 8];
  };
  const needle = q.trim().toLowerCase();
  const shown = projects
    .filter((p) => !hideEmpty || p.totalTickets > 0)
    .filter((p) => !needle || [p.key, p.name, p.team?.name ?? "", p.description ?? ""].some((t) => t.toLowerCase().includes(needle)))
    .sort((a, b) => sort === "open" ? b.openTickets - a.openTickets || a.name.localeCompare(b.name)
      : sort === "total" ? b.totalTickets - a.totalTickets || a.name.localeCompare(b.name)
      : a.name.localeCompare(b.name));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-lg font-bold tracking-tight">Projects</h1>
        <span className="mr-2 text-xs text-muted-foreground">{shown.length === projects.length ? projects.length : `${shown.length} of ${projects.length}`}</span>
        <SearchField value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search projects" aria-label="Search projects" />
        <FilterSelect value={sort} active={false} onChange={(e) => setSort(e.target.value)} aria-label="Sort projects">
          <option value="name">Sort: Name</option>
          <option value="open">Sort: Most open</option>
          <option value="total">Sort: Most tickets</option>
        </FilterSelect>
        <FilterToggle on={hideEmpty} onChange={setHideEmpty}>Hide empty</FilterToggle>
        {canCreate && (
          <Button size="sm" className="ml-auto" onClick={() => setShowCreate(true)}><Plus className="h-4 w-4" /> New project</Button>
        )}
      </div>

      <Dialog open={showCreate} onClose={() => setShowCreate(false)} title="Create project" description="Add a new project. Key is unique and becomes the ticket prefix.">
        <form onSubmit={createProject} className="space-y-4 px-5 py-4">
          <div>
            <Label htmlFor="p-name" required>Project name</Label>
            <Input id="p-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Website Revamp" maxLength={80} required />
          </div>
          <div>
            <Label htmlFor="p-key" required>Project key</Label>
            <Input id="p-key" value={form.key} onChange={(e) => setForm({ ...form, key: e.target.value.toUpperCase() })} placeholder="e.g. WEB" maxLength={10} required style={{ textTransform: "uppercase" }} />
            <p className="mt-1 text-xs text-muted-foreground">2–10 letters/digits, starting with a letter. This prefixes tickets (e.g. WEB-1001).</p>
          </div>
          <div>
            <Label htmlFor="p-desc">Description</Label>
            <textarea id="p-desc" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Optional description" maxLength={1000} rows={3} className="w-full rounded-lg border bg-background px-3 py-2 text-sm outline-none focus:border-ring" />
          </div>
          {formError && <p role="alert" className="text-xs text-destructive">{formError}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setShowCreate(false)}>Cancel</Button>
            <Button type="submit" loading={creating}>Create project</Button>
          </div>
        </form>
      </Dialog>
      {projects.length === 0 ? (
        <EmptyState
          icon={<FolderKanban />}
          title="No projects yet"
          description={canCreate ? "Create your first project to get started." : "Ask an admin to create your first project."}
        />
      ) : (
        shown.length === 0 ? <EmptyState icon={<FolderKanban />} title="No projects match" description="Try another search or turn off Hide empty." /> : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {shown.map((p) => {
            const done = p.totalTickets - p.openTickets;
            const pct = p.totalTickets ? Math.round((done / p.totalTickets) * 100) : 0;
            return (
              <Link key={p.id} href={"/projects/" + p.key} data-testid={`project-card-${p.key}`}
                className="group flex flex-col rounded-xl border bg-card p-4 shadow-sm transition hover:-translate-y-0.5 hover:border-ring/50 hover:shadow-md">
                <div className="flex items-center gap-2">
                  <span className="max-w-[60%] truncate rounded-md px-2 py-1 font-mono text-[11px] font-bold tracking-wide text-white" style={{ backgroundColor: colorFor(p.key) }} title={p.key}>{p.key}</span>
                  <span className="ml-auto"><Avatar user={p.lead} size="sm" /></span>
                </div>
                <h2 className="mt-3 truncate text-sm font-semibold group-hover:text-primary" title={p.name}>{p.name}</h2>
                <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground"><Users className="h-3 w-3" /> {p.team?.name ?? "No team"}</p>
                <p className="mt-2 line-clamp-2 min-h-[2rem] text-xs text-muted-foreground">{p.description || "No description."}</p>
                <div className="mt-auto pt-3">
                  <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`${pct}% done`}>
                    <div className="h-full rounded-full transition-all" style={{ width: `${pct}%`, backgroundColor: colorFor(p.key) }} />
                  </div>
                  <div className="mt-2 flex items-center gap-3 text-xs">
                    <span><b>{p.openTickets}</b> <span className="text-muted-foreground">open</span></span>
                    <span><b>{p.totalTickets}</b> <span className="text-muted-foreground">total</span></span>
                    <span className="ml-auto font-medium text-muted-foreground">{p.totalTickets ? `${pct}% done` : "No tickets"}</span>
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
        )
      )}
    </div>
  );
}
