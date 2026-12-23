"use client";

import { useCallback } from "react";
import { usePathname, useSearchParams } from "next/navigation";

/**
 * Test apps (`workloads.test_app` in the service): apps a person marked on their record. Every page of figures leaves
 * them out until the reader asks for them, and says how many it left out. The answer is kept in the address
 * (`?tests=true`, the service's own word), so a link and the lists a figure opens hold to the same choice.
 */
export interface TestApps {
  shown: boolean;
  count: number;
  /** Which ones, of those the reader may see. */
  ids?: string[];
}

/** What an answer says of its test apps; null from a service that does not say. */
export function testAppsOf(body: unknown): TestApps | null {
  const t = (body as { test_apps?: Partial<TestApps> } | null | undefined)?.test_apps;
  if (!t || typeof t.count !== "number" || typeof t.shown !== "boolean") return null;
  return { shown: t.shown, count: t.count, ids: Array.isArray(t.ids) ? t.ids.filter((i): i is string => typeof i === "string") : [] };
}

/** What needs a person, without the runs that ended badly of test apps left out of the figures beside it. What waits on a person and what security raised stay. */
export function withoutTestRuns<T extends { kind: string; agent: string }>(items: readonly T[] | null, apps: TestApps | null): readonly T[] | null {
  if (!items || !apps || apps.shown) return items;
  const hidden = new Set(apps.ids);
  return items.filter((i) => i.kind !== "run" || !hidden.has(i.agent));
}

/** `href` with the page's cut added, so what a figure opens is cut as the figure is: the window (left out when it is "all") and the test apps. */
export function sameCut(href: string, cut: { win?: string; tests?: boolean }): string {
  const [path, query = ""] = href.split("?");
  const q = new URLSearchParams(query);
  if (cut.win && cut.win !== "all") q.set("window", cut.win);
  if (cut.tests) q.set("tests", "true");
  return q.size ? `${path}?${q}` : path;
}

/** Whether the page shows test apps, and the switch: it changes the address in place. */
export function useTests(): [boolean, (on: boolean) => void] {
  const on = useSearchParams()?.get("tests") === "true";
  const path = usePathname();
  const set = useCallback(
    (next: boolean) => {
      const q = new URLSearchParams(window.location.search);
      if (next) q.set("tests", "true");
      else q.delete("tests");
      window.history.replaceState(null, "", `${path}${q.size ? `?${q}` : ""}`);
    },
    [path],
  );
  return [on, set];
}
