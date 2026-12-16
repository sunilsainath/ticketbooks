"use client";

import { use, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { api, ApiError } from "@/lib/client";
import { useSavedState } from "@/lib/saved-filters";
import { Button } from "@/components/ui/button";
import { Input, Select, Skeleton } from "@/components/ui/field";
import ActivityTimeline, { type HistoryRow } from "../../../tickets/[key]/activity-timeline";

// The fields that appear in ticket history (the `field` column), as labelled in the timeline.
const FIELDS = ["created", "status", "priority", "assignee", "title", "description", "type", "sprint", "labels", "component", "link", "comment", "attachment", "release", "commit", "due date", "start date", "story points", "deleted"];

type Page = { project: { key: string; name: string }; history: HistoryRow[]; nextCursor: string | null };

/** Project-wide activity: who changed what on which ticket, newest first, filterable. */
export default function ProjectActivityPage({ params }: { params: Promise<{ key: string }> }) {
  const { key } = use(params);
  const [users, setUsers] = useState<{ id: string; firstName: string; lastName: string }[]>([]);
  const [userId, setUserId, r1] = useSavedState(`activity:${key}`, "userId", "");
  const [field, setField, r2] = useSavedState(`activity:${key}`, "field", "");
  const [from, setFrom, r3] = useSavedState(`activity:${key}`, "from", "");
  const [to, setTo, r4] = useSavedState(`activity:${key}`, "to", "");
  const ready = r1 && r2 && r3 && r4;
  const [rows, setRows] = useState<HistoryRow[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [name, setName] = useState(key.toUpperCase());
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState(false);

  useEffect(() => { api<{ users: typeof users }>("/api/meta").then((m) => setUsers(m.users)).catch(() => {}); }, []);

  const fetchPage = useCallback(async (cursor?: string) => {
    const sp = new URLSearchParams();
    if (cursor) sp.set("cursor", cursor);
    if (userId) sp.set("userId", userId);
    if (field) sp.set("field", field);
    if (from) sp.set("from", new Date(`${from}T00:00:00`).toISOString());
    if (to) sp.set("to", new Date(`${to}T23:59:59.999`).toISOString());
    return api<Page>(`/api/projects/${key}/activity?${sp}`);
  }, [key, userId, field, from, to]);

  useEffect(() => {
    if (!ready) return;
    setRows(null);
    fetchPage().then((d) => { setRows(d.history); setNext(d.nextCursor); setName(d.project.name); setError(null); })
      .catch((e) => setError(e instanceof ApiError ? e.message : "Failed to load activity"));
  }, [fetchPage, ready]);

  const loadMore = async () => {
    if (!next) return;
    setMore(true);
    try { const d = await fetchPage(next); setRows((r) => [...(r ?? []), ...d.history]); setNext(d.nextCursor); }
    catch (e) { setError(e instanceof ApiError ? e.message : "Failed to load more"); }
    finally { setMore(false); }
  };

  return (
    <div className="space-y-4">
      <nav className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Link href="/projects" className="hover:text-primary hover:underline">Projects</Link> /
        <Link href={`/projects/${key}`} className="hover:text-primary hover:underline">{key.toUpperCase()}</Link> /
        <span className="font-semibold text-foreground">Activity</span>
      </nav>
      <h1 className="text-lg font-bold tracking-tight">{name} activity</h1>

      <div className="flex flex-wrap items-end gap-3 rounded-xl border bg-card p-3 shadow-sm" data-testid="activity-filters">
        <label className="text-xs">User
          <Select value={userId} onChange={(e) => setUserId(e.target.value)} className="mt-1 w-44" aria-label="User filter">
            <option value="">Everyone</option>
            {users.map((u) => <option key={u.id} value={u.id}>{u.firstName} {u.lastName}</option>)}
          </Select>
        </label>
        <label className="text-xs">Field
          <Select value={field} onChange={(e) => setField(e.target.value)} className="mt-1 w-40" aria-label="Field filter">
            <option value="">All fields</option>
            {FIELDS.map((f) => <option key={f} value={f}>{f}</option>)}
          </Select>
        </label>
        <label className="text-xs">From
          <Input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className="mt-1 w-40" aria-label="From date" />
        </label>
        <label className="text-xs">To
          <Input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className="mt-1 w-40" aria-label="To date" />
        </label>
        {(userId || field || from || to) && <Button variant="ghost" size="sm" onClick={() => { setUserId(""); setField(""); setFrom(""); setTo(""); }}>Clear</Button>}
      </div>

      <section className="rounded-xl border bg-card shadow-sm" data-testid="activity-feed">
        {error ? <p className="p-4 text-sm text-destructive">{error}</p>
          : rows === null ? <div className="p-4"><Skeleton className="h-40" /></div>
          : <ActivityTimeline history={rows} showKey scroll={false} />}
        {next && (
          <div className="border-t p-3 text-center">
            <Button variant="outline" size="sm" loading={more} onClick={() => void loadMore()}>Load more</Button>
          </div>
        )}
      </section>
    </div>
  );
}
