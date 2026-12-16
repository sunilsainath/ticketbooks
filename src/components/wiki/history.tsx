"use client";

import { useEffect, useMemo, useState } from "react";
import { api, ApiError } from "@/lib/client";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Select, Skeleton } from "@/components/ui/field";
import { Markdown } from "./markdown";
import { lineDiff } from "@/lib/wiki/rules";
import { cn, fmtDateTime, fullName } from "@/lib/utils";
import type { Person } from "./types";

type Row = { version: number; title: string; createdAt: string; editedBy: Person };
type Full = { version: number; title: string; body: string };

/** Versions of a page: who and when, view one, diff two, restore. */
export function History({ pageId, currentVersion, canEdit, projectKeys, onRestore, onClose }: {
  pageId: string; currentVersion: number; canEdit: boolean; projectKeys?: Set<string>;
  onRestore: (restoreVersion: number) => Promise<void>; onClose: () => void;
}) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [sel, setSel] = useState(currentVersion);
  const [base, setBase] = useState<number | "none">("none");
  const [docs, setDocs] = useState<Record<number, Full>>({});
  const [err, setErr] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);

  useEffect(() => { api<{ versions: Row[] }>(`/api/wiki/pages/${pageId}/versions`).then((d) => setRows(d.versions)).catch((e) => setErr(e instanceof ApiError ? e.message : "Failed to load history")); }, [pageId, currentVersion]);
  const need = useMemo(() => [sel, ...(base === "none" ? [] : [base])], [sel, base]);
  useEffect(() => {
    for (const n of need) {
      if (docs[n]) continue;
      api<{ version: Full }>(`/api/wiki/pages/${pageId}/versions/${n}`).then((d) => setDocs((x) => ({ ...x, [n]: d.version }))).catch((e) => setErr(e instanceof ApiError ? e.message : "Failed to load version"));
    }
  }, [need, docs, pageId]);

  const cur = docs[sel];
  const old = base === "none" ? null : docs[base];
  const diff = useMemo(() => (cur && old ? lineDiff(old.body, cur.body) : null), [cur, old]);

  if (err) return <p className="text-sm text-destructive">{err}</p>;
  if (!rows) return <Skeleton className="h-64" />;
  return (
    <div className="grid gap-4 md:grid-cols-[240px_1fr]" data-testid="wiki-history">
      <ul className="max-h-[60vh] space-y-1 overflow-y-auto rounded-lg border p-1.5">
        {rows.map((r) => (
          <li key={r.version}>
            <button type="button" data-testid={`ver-${r.version}`} onClick={() => setSel(r.version)}
              className={cn("w-full rounded-md px-2 py-1.5 text-left text-xs hover:bg-muted", sel === r.version && "bg-primary/10")}>
              <b>v{r.version}</b>{r.version === currentVersion && <span className="ml-1 text-primary">current</span>}<br />
              <span className="text-muted-foreground">{fullName(r.editedBy) || "Unknown"} {"·"} {fmtDateTime(r.createdAt)}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-semibold">Version {sel}</span>
          <label className="ml-auto flex items-center gap-1.5">Compare with
            <Select aria-label="Compare with" value={String(base)} onChange={(e) => setBase(e.target.value === "none" ? "none" : Number(e.target.value))} className="h-7 w-28 text-xs">
              <option value="none">Nothing</option>
              {rows.filter((r) => r.version !== sel).map((r) => <option key={r.version} value={r.version}>v{r.version}</option>)}
            </Select>
          </label>
          {canEdit && sel !== currentVersion && <Button size="sm" onClick={() => setConfirm(true)}>Restore this version</Button>}
          <Button size="sm" variant="ghost" onClick={onClose}>Back to page</Button>
        </div>
        {!cur ? <Skeleton className="h-40" /> : diff ? (
          <pre data-testid="wiki-diff" className="overflow-x-auto rounded-lg border bg-card p-2 text-xs leading-5">
            {diff.map((l, i) => (
              <div key={i} data-diff={l.type} className={cn("whitespace-pre-wrap px-1", l.type === "add" && "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300", l.type === "del" && "bg-destructive/10 text-destructive line-through decoration-1")}>
                {l.type === "add" ? "+ " : l.type === "del" ? "- " : "  "}{l.text}
              </div>
            ))}
          </pre>
        ) : base !== "none" ? <Skeleton className="h-40" /> : (
          <div className="rounded-lg border bg-card p-4"><h3 className="mb-1 text-base font-bold">{cur.title}</h3><Markdown source={cur.body} projectKeys={projectKeys} /></div>
        )}
      </div>
      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} confirmLabel="Restore" title={`Restore version ${sel}?`}
        message={`This saves version ${sel}'s title and text as a new version. Nothing is lost: the current text stays in the history.`}
        onConfirm={() => void onRestore(sel)} />
    </div>
  );
}
