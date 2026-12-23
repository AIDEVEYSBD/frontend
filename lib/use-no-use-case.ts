"use client";

import { useResource } from "@/components/shell/resource";

/** The deployment control that says whether a search made for no use case may read a store that names its use cases. */
const CONTROL = "retrieval_use_case";

/** Its value in the answer of GET /api/controls/settings; null when the answer does not say. */
export function noUseCaseOf(body: unknown): "allow" | "refuse" | null {
  const list = body && typeof body === "object" ? (body as { controls?: unknown }).controls : null;
  const row = Array.isArray(list) ? list.find((c) => c && typeof c === "object" && (c as { key?: unknown }).key === CONTROL) : null;
  const value = row ? (row as { value?: unknown }).value : null;
  return value === "allow" || value === "refuse" ? value : null;
}

/** What to say beside a store's named use cases about apps that have none: "" when they are refused, or while the control is read. */
export function useNoUseCaseLine(): string {
  const r = useResource("/api/controls/settings", noUseCaseOf);
  if (r.status === "loading") return "";
  return noUseCaseLine(r.status === "ready" ? (r.data ?? null) : null);
}

export const noUseCaseLine = (value: "allow" | "refuse" | null): string =>
  value === "refuse" ? "" : value === "allow" ? "Apps with no use case can still read it if it's in their policy." : "Couldn't check whether apps with no use case can read it.";
