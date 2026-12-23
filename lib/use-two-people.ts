"use client";

import { useResource } from "@/components/shell/resource";

/** Whether the deployment asks for a second person (`second_person` of GET /api/controls/settings); null when the answer does not say. */
export function twoPeopleOf(body: unknown): boolean | null {
  const list = body && typeof body === "object" ? (body as { controls?: unknown }).controls : null;
  const row = Array.isArray(list) ? list.find((c) => c && typeof c === "object" && (c as { key?: unknown }).key === "second_person") : null;
  const value = row ? (row as { value?: unknown }).value : null;
  return value === "on" ? true : value === "off" ? false : null;
}

/** The same, read while a screen needs it: null while it is read, or when it could not be. `ask` false: not read (it needs `view`). */
export function useTwoPeople(ask = true): boolean | null {
  const r = useResource(ask ? "/api/controls/settings" : null, twoPeopleOf);
  return r.status === "ready" ? (r.data ?? null) : null;
}
