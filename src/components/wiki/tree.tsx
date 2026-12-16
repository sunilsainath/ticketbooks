"use client";

import Link from "next/link";
import { FileText } from "lucide-react";
import { cn } from "@/lib/utils";
import type { TreePage } from "./types";

/** Left navigation: the page tree of one space. */
export function Tree({ space, pages, activeSlug }: { space: string; pages: TreePage[]; activeSlug?: string }) {
  const ids = new Set(pages.map((p) => p.id));
  const kids = (parent: string | null) => pages.filter((p) => (parent === null ? !p.parentId || !ids.has(p.parentId) : p.parentId === parent));
  const render = (parent: string | null, depth: number): React.ReactNode => {
    const rows = kids(parent);
    if (!rows.length) return null;
    return (
      <ul className={depth ? "ml-3 border-l pl-2" : ""}>
        {rows.map((p) => (
          <li key={p.id}>
            <Link
              href={`/wiki/${space}/${p.slug}`}
              data-testid={`tree-${p.slug}`}
              aria-current={p.slug === activeSlug ? "page" : undefined}
              className={cn("flex items-center gap-1.5 rounded-md px-2 py-1 text-[13px] hover:bg-muted", p.slug === activeSlug && "bg-primary/10 font-semibold text-primary")}
            >
              <FileText className="h-3.5 w-3.5 shrink-0 opacity-60" /> <span className="truncate">{p.title}</span>
            </Link>
            {render(p.id, depth + 1)}
          </li>
        ))}
      </ul>
    );
  };
  return <nav aria-label="Wiki pages" data-testid="wiki-tree">{pages.length ? render(null, 0) : <p className="px-2 text-xs text-muted-foreground">No pages yet.</p>}</nav>;
}
