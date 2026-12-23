"use client";

import { useMemo } from "react";
import { useResource } from "@/components/shell/resource";

/** The changes that can take two admins, one setting each (`two_<kind>` of GET /api/controls/settings). */
export type TwoKind = "go_live" | "loosen" | "policy" | "lockdown" | "platform_admin";

/** Which of them a policy change to this kind of target is (oversight/second.py KINDS). */
export function kindsOf(target: string): TwoKind[] {
  if (target === "release") return ["lockdown"];
  if (["attached", "application", "catalogue_model"].includes(target)) return ["policy", "loosen"];
  if (["workload_runner", "catalogue_route", "tool_server"].includes(target)) return ["policy"];
  return ["loosen"];
}

/**
 * Whether any of `kinds` takes two admins; null when the answer does not say. A service from before the five settings answers with its one
 * switch, `second_person`.
 */
export function twoPeopleOf(body: unknown, ...kinds: TwoKind[]): boolean | null {
  const list = body && typeof body === "object" ? (body as { controls?: unknown }).controls : null;
  const valueOf = (key: string): unknown => {
    const row = Array.isArray(list) ? list.find((c) => c && typeof c === "object" && (c as { key?: unknown }).key === key) : null;
    return row ? (row as { value?: unknown }).value : null;
  };
  const set = kinds.map((k) => valueOf(`two_${k}`));
  if (set.length > 0 && set.every((v) => v === "two" || v === "one")) return set.includes("two");
  const old = valueOf("second_person");
  return old === "on" ? true : old === "off" ? false : null;
}

/** The same, read while a screen needs it: null while it is read, or when it could not be. `false` among them: not read (it needs `view`). */
export function useTwoPeople(...kinds: (TwoKind | false)[]): boolean | null {
  const ask = !kinds.includes(false);
  const asked = kinds.filter(Boolean).join(",");
  const read = useMemo(() => (body: unknown) => twoPeopleOf(body, ...(asked.split(",").filter(Boolean) as TwoKind[])), [asked]);
  const r = useResource(ask ? "/api/controls/settings" : null, read);
  return r.status === "ready" ? (r.data ?? null) : null;
}
