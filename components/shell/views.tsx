"use client";

import { createContext, useCallback, useContext } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Segmented } from "../kit/primitives";

/**
 * One page, a few views of its subject (Users and access: people, live sessions). The open view is in the address
 * (`?tab=` or `?view=`), so a link, a reload and the back button land on it. A view's body may be another screen's
 * body: inside `Embedded` its own page header draws only its actions, never a second title.
 */
export const Embedded = createContext(false);

export const useEmbedded = (): boolean => useContext(Embedded);

/** The view the address names, one of `ids`, else the first. */
export function viewOf<T extends string>(ids: readonly T[], asked: string | null | undefined): T {
  return (ids as readonly string[]).includes(asked ?? "") ? (asked as T) : ids[0];
}

/** The open view and a way to open another, kept in the address under `key`. */
export function useView<T extends string>(ids: readonly T[], key = "tab"): [T, (v: T) => void] {
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const view = viewOf(ids, params?.get(key));
  const open = useCallback(
    (v: T) => {
      const q = new URLSearchParams(params?.toString() ?? "");
      if (v === ids[0]) q.delete(key);
      else q.set(key, v);
      const qs = q.toString();
      router.replace(qs ? `${path}?${qs}` : path, { scroll: false });
    },
    [params, router, path, ids, key],
  );
  return [view, open];
}

/** The views as the design system's segmented control. */
export function ViewSwitch<T extends string>({ label, views, value, onChange }: { label: string; views: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return <Segmented label={label} options={views} value={value} onChange={onChange} size="filter" />;
}
