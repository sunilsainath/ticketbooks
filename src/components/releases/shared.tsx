"use client";

import { cn } from "@/lib/utils";
import type { Checklist } from "@/lib/releases/rules";

export type ReleasePerms = { manage: boolean; deployProd: boolean; project: boolean; wiki?: boolean };
export type ReleaseRow = {
  id: string; version: string; name: string | null; status: string; plannedDate: string | null; releasedAt: string | null;
  hasMigration: boolean; migrationRunAt: string | null; signedOffById: string | null;
  ticketCount: number; qaDeployedAt: string | null; prodDeployedAt: string | null; migrationPending: boolean;
};
export type ReleaseList = {
  project: { id: string; key: string; name: string; qaBranch: string | null; prodBranch: string | null; repoUrl: string | null };
  releases: ReleaseRow[];
  currentProd: { id: string; version: string; releasedAt: string | null } | null;
  permissions: ReleasePerms;
};
export type { Checklist };

const TONES: Record<string, string> = {
  PLANNED: "bg-muted text-muted-foreground",
  IN_QA: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  READY: "bg-blue-500/15 text-blue-700 dark:text-blue-400",
  RELEASED: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  ROLLED_BACK: "bg-destructive/15 text-destructive",
};

export function Pill({ children, className }: { children: React.ReactNode; className?: string }) {
  return <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold", className)}>{children}</span>;
}

export const StatusPill = ({ status }: { status: string }) => <Pill className={TONES[status] ?? TONES.PLANNED}>{status.replace("_", " ")}</Pill>;

export const EnvBadge = ({ env, on }: { env: "QA" | "PROD"; on: boolean }) => (
  <Pill className={on ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" : "bg-muted text-muted-foreground/70"}>{on ? "✓ " : ""}{env}</Pill>
);

export const MigrationPending = () => <Pill className="bg-orange-500/15 text-orange-700 dark:text-orange-400">Migration pending</Pill>;

export const Crumbs = ({ children }: { children: React.ReactNode }) => <nav className="flex items-center gap-1.5 text-xs text-muted-foreground">{children}</nav>;
