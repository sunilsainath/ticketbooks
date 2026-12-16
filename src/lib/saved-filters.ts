"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { api } from "@/lib/client";

/*
 * Per-user list filters that survive closing the browser and signing out: they are stored in the user's prefs on the
 * server (key "filters:<page>"), so they also follow the user to another device.
 * useSavedState is a drop-in for useState; its third value, ready, turns true once the saved values are applied, so a
 * page can hold its first fetch until then and not load the list twice.
 */
type Store = Record<string, Record<string, unknown>>;
let store: Store | null = null; // page -> field -> value, for the signed-in user
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

function load(): Promise<void> {
  loading ??= api<{ user: { prefs?: Record<string, unknown> } }>("/api/auth/me")
    .then((d) => {
      const next: Store = {};
      for (const [k, v] of Object.entries(d.user.prefs ?? {})) {
        if (k.startsWith("filters:") && v && typeof v === "object" && !Array.isArray(v)) next[k.slice("filters:".length)] = v as Record<string, unknown>;
      }
      store = next;
    })
    .catch(() => { store = {}; }) // filters then just start empty
    .finally(() => listeners.forEach((l) => l()));
  return loading;
}

function persist(page: string) {
  clearTimeout(timers.get(page));
  timers.set(page, setTimeout(() => {
    // a page with nothing set is removed rather than stored, so per-project pages don't pile up keys
    const value = store?.[page] && Object.keys(store[page]).length ? store[page] : null;
    void api("/api/auth/me", { method: "PATCH", json: { prefs: { [`filters:${page}`]: value } } }).catch(() => {});
  }, 500));
}

/** Forget the cached filters (on sign-out), so the next user in this tab loads their own. */
export function resetSavedFilters() {
  store = null;
  loading = null;
  timers.forEach((t) => clearTimeout(t));
  timers.clear();
}

export function useSavedState<T>(page: string, field: string, initial: T): [T, (v: T | ((prev: T) => T)) => void, boolean] {
  const loaded = useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => store !== null, () => false);
  const [value, setValue] = useState<T>(() => (store?.[page]?.[field] as T | undefined) ?? initial);
  const [applied, setApplied] = useState(store !== null);

  useEffect(() => { if (store === null) void load(); }, []);
  useEffect(() => {
    if (!loaded || applied) return;
    const saved = store?.[page]?.[field];
    if (saved !== undefined) setValue(saved as T);
    setApplied(true);
  }, [loaded, applied, page, field]);

  const set = (v: T | ((prev: T) => T)) => {
    setValue((prev) => {
      const next = typeof v === "function" ? (v as (p: T) => T)(prev) : v;
      store ??= {};
      const fields = { ...(store[page] ?? {}) };
      if (JSON.stringify(next) === JSON.stringify(initial)) delete fields[field]; // back to default: nothing to remember
      else fields[field] = next;
      if (JSON.stringify(fields) !== JSON.stringify(store[page] ?? {})) { store[page] = fields; persist(page); }
      return next;
    });
  };
  return [value, set, loaded && applied];
}
