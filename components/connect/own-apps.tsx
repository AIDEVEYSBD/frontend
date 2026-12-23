"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { readMine, said, type MyApp } from "@/lib/api/connect";
import { ButtonLink } from "../kit/primitives";
import { connectHref } from "./home";

/**
 * Where a person's own apps' runs are, for a list that shows only what their role lets them see. Nothing while they have none.
 * `also`: the line above already said they see only the runs they started, so this one adds to it.
 */
export function OwnAppsLine({ also = false }: { also?: boolean }) {
  const [apps, setApps] = useState<MyApp[]>([]);
  useEffect(() => {
    let live = true;
    // Only an offer of a link: when it cannot be read, the list above it still says what it knows.
    readMine().then((a) => live && setApps(a), () => {});
    return () => {
      live = false;
    };
  }, []);
  return <OwnApps apps={apps.filter((a) => !a.ref.startsWith("app:"))} also={also} />;
}

/** The apps this person's teams have and those they own. `apps` is null until they are read. */
export function useOwnApps(): { apps: MyApp[] | null; error: string } {
  const [got, setGot] = useState<{ apps: MyApp[] | null; error: string }>({ apps: null, error: "" });
  useEffect(() => {
    let live = true;
    readMine().then(
      (apps) => live && setGot({ apps, error: "" }),
      (e: unknown) => live && setGot({ apps: null, error: said(e) }),
    );
    return () => {
      live = false;
    };
  }, []);
  return got;
}

/** "Your apps" on Overview: each opens its own page. Nothing for a person who has none. */
export function YourApps({ apps, error }: { apps: MyApp[] | null; error: string }) {
  if (error) return <p className="m-0 text-[12px] text-err">Your apps could not be read. {error}</p>;
  if (!apps?.length) return null;
  return (
    <section aria-label="Your apps" data-your-apps={apps.length} className="flex flex-wrap items-center gap-2 rounded-md border border-line bg-surface px-3 py-2">
      <h2 className="m-0 text-[13px] font-semibold">Your apps</h2>
      {apps.slice(0, 5).map((a) => (
        <ButtonLink key={a.ref} href={connectHref(a.ref)} variant="secondary" h={32}>
          {a.name}
        </ButtonLink>
      ))}
      {apps.length > 5 && (
        <Link href="/workloads" className="focusable rounded-sm text-[12px] font-medium text-fg underline">
          {apps.length - 5} more
        </Link>
      )}
    </section>
  );
}

const ARRIVED = "saros.arrived";

/**
 * Signing in with exactly one app opens that app's page. Once in a tab, and only from Overview, where a sign-in with no page of its own
 * lands: any other address is where the person asked to be, and Overview opens as usual from then on. Not for who onboards apps for
 * others (`configure`): theirs is the whole console. The mark goes with the person (lib/tab-memory.ts).
 */
export function useArrival(ready: boolean, configures: boolean, pathname: string, open: (href: string) => void): void {
  useEffect(() => {
    if (!ready || pathname === "/") return;
    try {
      if (window.sessionStorage.getItem(ARRIVED)) return;
      window.sessionStorage.setItem(ARRIVED, "1");
    } catch {
      return; // without storage it would send them on at every visit
    }
    if (configures || pathname !== "/overview" || window.location.search) return;
    readMine().then(
      (apps) => {
        if (apps.length === 1 && window.location.pathname === "/overview") open(connectHref(apps[0].ref));
      },
      () => {}, // Overview says itself that they could not be read
    );
  }, [ready, configures, pathname, open]);
}

export function OwnApps({ apps, also = false }: { apps: MyApp[]; also?: boolean }) {
  if (!apps.length) return null;
  return (
    <p className="px-4 py-3 text-[12px] text-dim" data-own-apps={apps.length}>
      {also ? "You can also open every run of your own apps, on their pages:" : "Your own apps' runs are on their pages:"}{" "}
      {apps.slice(0, 5).map((a, i) => (
        <span key={a.ref}>
          {i > 0 && ", "}
          <Link href={connectHref(a.ref)} className="focusable rounded-sm font-medium text-fg underline [overflow-wrap:anywhere]">
            {a.name}
          </Link>
        </span>
      ))}
      {apps.length > 5 && ` and ${apps.length - 5} more`}.
    </p>
  );
}
