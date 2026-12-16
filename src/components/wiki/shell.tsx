"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BookOpen, History as HistoryIcon, Pencil, Plus, Rocket, Trash2, FolderInput } from "lucide-react";
import { api, ApiError } from "@/lib/client";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, Dialog } from "@/components/ui/dialog";
import { EmptyState, Input, Label, Select, Skeleton, Textarea } from "@/components/ui/field";
import { useToast } from "@/components/providers";
import { Markdown } from "./markdown";
import { Tree } from "./tree";
import { History } from "./history";
import { WikiSearch } from "./search";
import { KIND_LABEL, type PageDetail, type TreePage } from "./types";
import { fullName, timeAgo } from "@/lib/utils";

const errMsg = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

/** A wiki space: page tree on the left, and either the space home or one page on the right. */
export function WikiShell({ space: rawSpace, slug }: { space: string; slug?: string }) {
  const space = rawSpace.toLowerCase() === "org" ? "org" : rawSpace.toUpperCase();
  const router = useRouter();
  const { toast } = useToast();
  const [pages, setPages] = useState<TreePage[] | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [projectKeys, setProjectKeys] = useState<Set<string> | undefined>();
  const [creating, setCreating] = useState<{ parentId: string | null } | null>(null);

  const loadTree = useCallback(async () => {
    try {
      const d = await api<{ pages: TreePage[]; permissions: { edit: boolean } }>(`/api/wiki/pages?space=${space}`);
      setPages(d.pages); setCanEdit(d.permissions.edit);
    } catch (e) { setError(errMsg(e, "Failed to load the wiki")); }
  }, [space]);
  useEffect(() => { void loadTree(); }, [loadTree]);
  useEffect(() => { api<{ spaces: { key: string }[] }>("/api/wiki/spaces").then((d) => setProjectKeys(new Set(d.spaces.map((s) => s.key)))).catch(() => {}); }, []);

  const current = useMemo(() => pages?.find((p) => p.slug === slug) ?? null, [pages, slug]);
  const title = space === "org" ? "Organization wiki" : `${space} wiki`;

  if (error) return <p className="text-sm text-destructive">{error}</p>;
  return (
    <div className="space-y-4">
      <nav className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Link href="/wiki" className="hover:text-primary hover:underline">Wiki</Link> /
        <Link href={`/wiki/${space}`} className="hover:text-primary hover:underline">{space === "org" ? "Organization" : space}</Link>
        {current && <> / <span className="font-semibold text-foreground">{current.title}</span></>}
      </nav>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="flex flex-1 items-center gap-2 text-lg font-bold tracking-tight"><BookOpen className="h-5 w-5" /> {title}</h1>
        <div className="w-72"><WikiSearch /></div>
        {canEdit && <Button onClick={() => setCreating({ parentId: null })} data-testid="new-page"><Plus className="h-4 w-4" /> New page</Button>}
      </div>

      <div className="grid gap-4 lg:grid-cols-[250px_1fr]">
        <aside className="h-fit rounded-xl border bg-card p-2 shadow-sm">
          {pages ? <Tree space={space} pages={pages} activeSlug={slug} /> : <Skeleton className="h-40" />}
        </aside>
        <main className="min-w-0">
          {!pages ? <Skeleton className="h-64" /> : slug ? (
            current ? <PageView key={current.id} id={current.id} space={space} pages={pages} canEdit={canEdit} projectKeys={projectKeys}
              onTreeChange={loadTree} onNewChild={(parentId) => setCreating({ parentId })} onSlugGone={() => router.push(`/wiki/${space}`)} />
              : <EmptyState title="Page not found" description="It may have been deleted or moved to another space." />
          ) : pages.length === 0 ? (
            <EmptyState icon={<BookOpen className="h-8 w-8" />} title="This wiki is empty" description={canEdit ? "Create the first page to document a functionality, a how-to or release notes." : "No pages have been written yet."} />
          ) : (
            <div className="rounded-xl border bg-card p-5 shadow-sm">
              <h2 className="mb-2 text-sm font-semibold">Pages</h2>
              <ul className="space-y-1 text-sm">
                {pages.map((p) => <li key={p.id}><Link href={`/wiki/${space}/${p.slug}`} className="text-primary hover:underline">{p.title}</Link> <span className="text-[11px] text-muted-foreground">{KIND_LABEL[p.kind] ?? p.kind} {"·"} {timeAgo(p.updatedAt)}</span></li>)}
              </ul>
            </div>
          )}
        </main>
      </div>

      {creating && <NewPage space={space} pages={pages ?? []} parentId={creating.parentId} onClose={() => setCreating(null)}
        onCreated={async (p) => { setCreating(null); await loadTree(); toast({ title: "Page created", variant: "success" }); router.push(`/wiki/${space}/${p.slug}`); }} />}
    </div>
  );
}

function NewPage({ space, pages, parentId, onClose, onCreated }: { space: string; pages: TreePage[]; parentId: string | null; onClose: () => void; onCreated: (p: { slug: string }) => void | Promise<void> }) {
  const { toast } = useToast();
  const [form, setForm] = useState({ title: "", parentId: parentId ?? "", kind: "PAGE" });
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const d = await api<{ page: { slug: string } }>("/api/wiki/pages", { method: "POST", json: { space, title: form.title.trim(), parentId: form.parentId || null, kind: form.kind } });
      await onCreated(d.page);
    } catch (err) { toast({ title: errMsg(err, "Could not create the page"), variant: "error" }); setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} title="New page">
      <form className="space-y-3 px-5 py-4" onSubmit={submit}>
        <div><Label htmlFor="wp-title" required>Title</Label><Input id="wp-title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} maxLength={200} autoFocus required /></div>
        <div><Label htmlFor="wp-parent">Parent page</Label>
          <Select id="wp-parent" value={form.parentId} onChange={(e) => setForm({ ...form, parentId: e.target.value })}>
            <option value="">None (top level)</option>{pages.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
          </Select></div>
        <div><Label htmlFor="wp-kind">Type</Label>
          <Select id="wp-kind" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}><option value="PAGE">Page</option><option value="FUNCTIONALITY">Functionality</option></Select></div>
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy} disabled={!form.title.trim()}>Create</Button></div>
      </form>
    </Dialog>
  );
}

function PageView({ id, space, pages, canEdit, projectKeys, onTreeChange, onNewChild, onSlugGone }: {
  id: string; space: string; pages: TreePage[]; canEdit: boolean; projectKeys?: Set<string>;
  onTreeChange: () => Promise<void>; onNewChild: (parentId: string) => void; onSlugGone: () => void;
}) {
  const { toast } = useToast();
  const [page, setPage] = useState<PageDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<"view" | "edit" | "history">("view");
  const [draft, setDraft] = useState({ title: "", body: "" });
  const [stale, setStale] = useState(false);
  const [moving, setMoving] = useState<string | null>(null); // chosen parent id ("" = top level)
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    try { setPage((await api<{ page: PageDetail }>(`/api/wiki/pages/${id}`)).page); }
    catch (e) { setError(errMsg(e, "Failed to load the page")); }
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  if (error) return <p className="text-sm text-destructive">{error}</p>;
  if (!page) return <Skeleton className="h-64" />;

  const apply = async (fn: () => Promise<{ page: PageDetail }>, okMsg: string) => {
    try {
      const d = await fn();
      setPage(d.page); setStale(false); toast({ title: okMsg, variant: "success" });
      await onTreeChange();
      return d.page;
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) setStale(true);
      toast({ title: errMsg(e, "Failed"), variant: "error" });
      return null;
    }
  };
  const save = async () => {
    // the slug stays when the title changes, so links keep working
    if (await apply(() => api(`/api/wiki/pages/${id}`, { method: "PATCH", json: { version: page.version, title: draft.title.trim(), body: draft.body } }), "Page saved")) setMode("view");
  };
  const restore = async (restoreVersion: number) => {
    if (await apply(() => api(`/api/wiki/pages/${id}/restore`, { method: "POST", json: { version: page.version, restoreVersion } }), `Restored version ${restoreVersion}`)) setMode("view");
  };
  const descendants = (root: string): Set<string> => {
    const out = new Set([root]);
    for (let grew = true; grew;) { grew = false; for (const p of pages) if (p.parentId && out.has(p.parentId) && !out.has(p.id)) { out.add(p.id); grew = true; } }
    return out;
  };
  const noMove = descendants(id);

  return (
    <article className="rounded-xl border bg-card p-5 shadow-sm" data-testid="wiki-page">
      <header className="mb-4 flex flex-wrap items-start gap-3 border-b pb-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-bold tracking-tight" data-testid="wiki-title">{page.title}</h2>
          <p className="mt-1 text-xs text-muted-foreground" data-testid="wiki-meta">
            {KIND_LABEL[page.kind] ?? page.kind} {"·"} version {page.version} {"·"} last edited by {fullName(page.updatedBy) || "unknown"}, {timeAgo(page.updatedAt)}
            {page.release && page.project && <> {"·"} <Link href={`/projects/${page.project.key}/releases/${page.release.version}`} className="inline-flex items-center gap-1 text-primary hover:underline" data-testid="wiki-release-link"><Rocket className="h-3 w-3" /> Release {page.release.version}</Link></>}
          </p>
        </div>
        {mode !== "edit" && (
          <div className="flex flex-wrap gap-2">
            {canEdit && <Button size="sm" variant="outline" onClick={() => { setDraft({ title: page.title, body: page.body }); setStale(false); setMode("edit"); }} data-testid="wiki-edit"><Pencil className="h-3.5 w-3.5" /> Edit</Button>}
            <Button size="sm" variant={mode === "history" ? "secondary" : "outline"} onClick={() => setMode(mode === "history" ? "view" : "history")} data-testid="wiki-history-btn"><HistoryIcon className="h-3.5 w-3.5" /> History</Button>
            {canEdit && <Button size="sm" variant="outline" onClick={() => onNewChild(page.id)} data-testid="wiki-new-child"><Plus className="h-3.5 w-3.5" /> New child page</Button>}
            {canEdit && <Button size="sm" variant="outline" onClick={() => setMoving(page.parentId ?? "")} data-testid="wiki-move"><FolderInput className="h-3.5 w-3.5" /> Move</Button>}
            {canEdit && <Button size="sm" variant="ghost" onClick={() => setDeleting(true)} data-testid="wiki-delete"><Trash2 className="h-3.5 w-3.5" /> Delete</Button>}
          </div>
        )}
      </header>

      {mode === "history" ? (
        <History pageId={id} currentVersion={page.version} canEdit={canEdit} projectKeys={projectKeys} onRestore={restore} onClose={() => setMode("view")} />
      ) : mode === "edit" ? (
        <div className="space-y-3">
          {stale && (
            <div className="flex items-center gap-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive" role="alert" data-testid="wiki-conflict">
              <span className="flex-1">Someone else saved this page; reload to see their changes. Your text is still here until you reload.</span>
              <Button size="sm" variant="outline" onClick={() => void load().then(() => { setStale(false); setMode("view"); })}>Reload</Button>
            </div>
          )}
          <Input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} aria-label="Page title" maxLength={200} data-testid="wiki-title-input" />
          <div className="grid gap-3 md:grid-cols-2">
            <Textarea value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} rows={22} aria-label="Page body (markdown)" className="font-mono text-xs" placeholder="Markdown: # Heading, - list, **bold**, `code`. Write ABC-123 to link a ticket." data-testid="wiki-body-input" />
            <div className="min-h-[200px] rounded-lg border p-3" aria-label="Preview"><Markdown source={draft.body} projectKeys={projectKeys} className="" /></div>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setMode("view")}>Cancel</Button>
            <Button onClick={() => void save()} disabled={!draft.title.trim()} data-testid="wiki-save">Save</Button>
          </div>
        </div>
      ) : (
        <>
          {page.body.trim() ? <Markdown source={page.body} projectKeys={projectKeys} /> : <p className="text-sm text-muted-foreground">This page is empty.{canEdit ? " Click Edit to write it." : ""}</p>}
          {page.children.length > 0 && (
            <div className="mt-6 border-t pt-3">
              <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Child pages</h3>
              <ul className="space-y-0.5 text-sm">{page.children.map((c) => <li key={c.id}><Link href={`/wiki/${space}/${c.slug}`} className="text-primary hover:underline">{c.title}</Link></li>)}</ul>
            </div>
          )}
        </>
      )}

      <Dialog open={moving !== null} onClose={() => setMoving(null)} title={`Move "${page.title}"`}>
        <form className="space-y-3 px-5 py-4" onSubmit={(e) => { e.preventDefault(); const to = moving || null; setMoving(null); void apply(() => api(`/api/wiki/pages/${id}/move`, { method: "POST", json: { parentId: to } }), "Page moved"); }}>
          <div><Label htmlFor="mv-parent">New parent page</Label>
            <Select id="mv-parent" value={moving ?? ""} onChange={(e) => setMoving(e.target.value)}>
              <option value="">None (top level)</option>{pages.filter((p) => !noMove.has(p.id)).map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
            </Select></div>
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setMoving(null)}>Cancel</Button><Button type="submit">Move</Button></div>
        </form>
      </Dialog>
      <ConfirmDialog open={deleting} onClose={() => setDeleting(false)} danger confirmLabel="Delete" title={`Delete "${page.title}"?`}
        message="The page leaves the wiki. Pages with child pages must have those moved or deleted first."
        onConfirm={() => { void api(`/api/wiki/pages/${id}`, { method: "DELETE" }).then(async () => { toast({ title: "Page deleted", variant: "success" }); await onTreeChange(); onSlugGone(); }).catch((e) => toast({ title: errMsg(e, "Failed"), variant: "error" })); }} />
    </article>
  );
}
