"use client";

import { useEffect, useSyncExternalStore } from "react";
import { readNames, type WorkloadName } from "@/lib/api/names";

/**
 * Which one a record belongs to, in words. Records keep a workload by its id; a name can pass from a retired one to a new
 * one, so every place that shows an id shows its label: "triage", or "triage (retired 18 Dec)". One read, shared by the page.
 * An id the names do not hold (a saved agent, a peer), or names that could not be read, show as they are.
 */
const FRESH_MS = 30_000;
let held: ReadonlyMap<string, WorkloadName> = new Map();
let asked = 0;
const listeners = new Set<() => void>();

const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => void listeners.delete(f);
};
const snapshot = () => held;

/** Put the names in place (the read's answer; a test's own). */
export function holdNames(rows: readonly WorkloadName[]): void {
  held = new Map(rows.map((r) => [r.id, r]));
  listeners.forEach((f) => f());
}

/** Read the names again when they are old, or now (`force`: a name just changed). */
export function refreshNames(force = false): void {
  if (!force && asked && Date.now() - asked < FRESH_MS) return;
  asked = Date.now();
  readNames().then(
    (r) => {
      if (r.state === "ok") holdNames(r.data);
      else asked = 0;
    },
    () => {
      asked = 0;
    },
  );
}

/** The label of an id, given the names. Pure. A live application keeps its id: its page names it. */
export function labelIn(names: ReadonlyMap<string, WorkloadName>, id: string): string {
  const n = names.get(id);
  if (!n || (n.kind === "application" && (n.state === "live" || n.state === "disconnected"))) return id;
  return n.label;
}

/** The label of the workload a service address is about (`/api/workloads/register/{id}/retire`, `/api/attached?id=`), or "". Pure. */
export function labelInPath(names: ReadonlyMap<string, WorkloadName>, path: string): string {
  const [road, query = ""] = path.split("?");
  const parts = [...road.split("/"), ...new URLSearchParams(query).values()];
  for (const part of parts) {
    let id = part;
    try {
      id = decodeURIComponent(part);
    } catch {
      /* not an encoded id: read as it is */
    }
    const n = names.get(id);
    if (n) return n.label;
  }
  return "";
}

/** The label now, for text that is not an element (a title, a filter's words). */
export const nameOf = (id: string): string => labelIn(held, id);

/** The name a person gave it, and which one once it is retired ("Code triage"); the id where the names do not hold it. Pure. */
export const displayIn = (names: ReadonlyMap<string, WorkloadName>, id: string): string => names.get(id)?.titleLabel ?? id;

/** A display name that says which one, or null for a first holder still in use (its own words then stand). */
export function titleOf(id: string): string | null {
  const n = held.get(id);
  return n && (n.state === "retired" || n.state === "name_given_away" || n.id !== n.name) && n.kind !== "application" ? n.titleLabel : null;
}

/** An app's display name, a retired one saying so; two that share one also show their id. `named`: what the service called it, for a reader who may not read the names. */
export function appName(id: string, named = ""): string {
  const n = held.get(id);
  if (!n) return named || id;
  for (const other of held.values()) if (other.id !== id && other.titleLabel === n.titleLabel) return `${n.titleLabel} (${id})`;
  return n.titleLabel;
}

/** The names as they stand, without asking for them: for a part that asks only when it is about to be used (`refreshNames`). */
export const useHeldNames = (): ReadonlyMap<string, WorkloadName> => useSyncExternalStore(subscribe, snapshot, snapshot);

export function useNames(): ReadonlyMap<string, WorkloadName> {
  const names = useSyncExternalStore(subscribe, snapshot, snapshot);
  useEffect(() => { refreshNames(); }, []);
  return names;
}
