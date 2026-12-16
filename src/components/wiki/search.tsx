"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Search } from "lucide-react";
import { api } from "@/lib/client";
import { Input } from "@/components/ui/field";
import { KIND_LABEL } from "./types";

type Hit = { id: string; slug: string; title: string; kind: string; space: string; spaceName: string; snippet: string };

/** Title/body search across all spaces. Results show a snippet. */
export function WikiSearch() {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) { setHits(null); return; }
    const t = setTimeout(() => { api<{ results: Hit[] }>(`/api/wiki/search?q=${encodeURIComponent(term)}`).then((d) => setHits(d.results)).catch(() => setHits([])); }, 250);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
      <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search the wiki" aria-label="Search the wiki" className="pl-8" data-testid="wiki-search" />
      {hits && (
        <div className="absolute z-20 mt-1 max-h-[60vh] w-full min-w-[320px] overflow-y-auto rounded-lg border bg-card p-1 shadow-lg" data-testid="wiki-results">
          {hits.length === 0 ? <p className="px-3 py-2 text-xs text-muted-foreground">No pages match.</p> : hits.map((h) => (
            <Link key={h.id} href={`/wiki/${h.space}/${h.slug}`} onClick={() => setQ("")} className="block rounded-md px-3 py-2 hover:bg-muted" data-testid={`hit-${h.slug}`}>
              <p className="text-sm font-medium">{h.title} <span className="text-[11px] font-normal text-muted-foreground">{h.spaceName} {"·"} {KIND_LABEL[h.kind] ?? h.kind}</span></p>
              <p className="text-xs text-muted-foreground">{h.snippet}</p>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
