"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { api, ApiError } from "@/lib/client";
import { Dropdown } from "@/components/ui/dropdown";
import { LabelChip } from "@/components/tickets/badges";

export type Tag = { id: string; name: string; color: string };

/** A ticket's tags: remove with ×, add from the project's tags, or type a new one to create it. */
export function TagPicker({ projectKey, value, canEdit, onChange, onError, align = "right" }: {
  projectKey: string; value: Tag[]; canEdit: boolean; align?: "left" | "right";
  onChange: (labelIds: string[]) => void | Promise<void>;
  onError: (message: string) => void;
}) {
  const [all, setAll] = useState<Tag[]>([]);
  const [canCreate, setCanCreate] = useState(false);
  const [query, setQuery] = useState("");

  const load = () => api<{ labels: Tag[]; canCreate: boolean }>(`/api/projects/${projectKey}/labels`)
    .then((d) => { setAll(d.labels); setCanCreate(d.canCreate); })
    .catch(() => {});
  useEffect(() => { if (canEdit) void load(); }, [projectKey, canEdit]); // eslint-disable-line react-hooks/exhaustive-deps

  const ids = value.map((t) => t.id);
  const q = query.trim();
  const options = all.filter((t) => !ids.includes(t.id) && t.name.toLowerCase().includes(q.toLowerCase()));
  const exact = all.some((t) => t.name.toLowerCase() === q.toLowerCase());

  const create = async () => {
    try {
      const tag = await api<Tag>(`/api/projects/${projectKey}/labels`, { method: "POST", json: { name: q } });
      setQuery("");
      await load();
      if (!ids.includes(tag.id)) await onChange([...ids, tag.id]);
    } catch (e) {
      onError(e instanceof ApiError ? e.message : "Could not create tag");
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {value.map((t) => (
        <span key={t.id} className="inline-flex items-center gap-0.5">
          <LabelChip name={t.name} color={t.color} />
          {canEdit && (
            <button type="button" aria-label={`Remove tag ${t.name}`} className="rounded text-muted-foreground hover:text-destructive"
              onClick={() => void onChange(ids.filter((id) => id !== t.id))}>
              <X className="h-3 w-3" />
            </button>
          )}
        </span>
      ))}
      {value.length === 0 && !canEdit && <span className="text-[11px] text-muted-foreground">No tags</span>}
      {canEdit && (
        <Dropdown align={align} width="w-56" trigger={<span className="inline-flex items-center rounded-full border border-dashed border-input px-2 py-0.5 text-[11px] font-medium text-muted-foreground hover:border-ring/50 hover:text-foreground">+ Add tag</span>}>
          {(close) => (
            <div className="space-y-1 px-2 py-1">
              <input
                autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search or create a tag" maxLength={40}
                aria-label="Search or create a tag"
                className="h-7 w-full rounded-md border border-input bg-card px-2 text-xs"
                onKeyDown={(e) => {
                  if (e.key !== "Enter" || !q) return;
                  e.preventDefault();
                  if (options[0] && options[0].name.toLowerCase() === q.toLowerCase()) { void onChange([...ids, options[0].id]); setQuery(""); close(); }
                  else if (!exact && canCreate) { void create(); close(); }
                }}
              />
              <div className="max-h-48 overflow-y-auto">
                {options.map((t) => (
                  <button key={t.id} type="button" className="flex w-full items-center rounded px-1.5 py-1 text-left hover:bg-muted"
                    onClick={() => { void onChange([...ids, t.id]); setQuery(""); close(); }}>
                    <LabelChip name={t.name} color={t.color} />
                  </button>
                ))}
                {q && !exact && canCreate && (
                  <button type="button" className="w-full rounded px-1.5 py-1 text-left text-xs text-primary hover:bg-muted" onClick={() => { void create(); close(); }}>
                    Create tag &ldquo;{q}&rdquo;
                  </button>
                )}
                {!options.length && (!q || exact || !canCreate) && <p className="px-1.5 py-1 text-[11px] text-muted-foreground">No more tags</p>}
              </div>
            </div>
          )}
        </Dropdown>
      )}
    </div>
  );
}
