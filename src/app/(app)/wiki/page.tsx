"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { BookOpen, Building2 } from "lucide-react";
import { api, ApiError } from "@/lib/client";
import { Skeleton } from "@/components/ui/field";
import { WikiSearch } from "@/components/wiki/search";

type Space = { key: string; name: string; pages: number };

export default function WikiHome() {
  const [spaces, setSpaces] = useState<Space[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api<{ spaces: Space[] }>("/api/wiki/spaces").then((d) => setSpaces(d.spaces)).catch((e) => setError(e instanceof ApiError ? e.message : "Failed to load the wiki")); }, []);
  if (error) return <p className="text-sm text-destructive">{error}</p>;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex-1">
          <h1 className="text-lg font-bold tracking-tight">Wiki</h1>
          <p className="text-xs text-muted-foreground">Functionality, how-tos and release notes, one space per project plus one for the whole organization.</p>
        </div>
        <div className="w-80"><WikiSearch /></div>
      </div>
      {!spaces ? <Skeleton className="h-40" /> : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" data-testid="wiki-spaces">
          {spaces.map((s) => (
            <li key={s.key}>
              <Link href={`/wiki/${s.key}`} data-testid={`space-${s.key}`} className="flex items-center gap-3 rounded-xl border bg-card p-4 shadow-sm transition-colors hover:bg-muted/40">
                <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">{s.key === "org" ? <Building2 className="h-5 w-5" /> : <BookOpen className="h-5 w-5" />}</span>
                <span className="min-w-0 flex-1"><b className="block truncate text-sm">{s.name}</b><span className="text-xs text-muted-foreground">{s.key === "org" ? "All teams" : s.key} {"·"} {s.pages} page{s.pages === 1 ? "" : "s"}</span></span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
