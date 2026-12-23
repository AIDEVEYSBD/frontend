"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { readMine, type MyApp } from "@/lib/api/connect";
import { connectHref } from "./home";

/** Where a person's own apps' runs are, for a list that shows only what their role lets them see. Nothing while they have none. */
export function OwnAppsLine() {
  const [apps, setApps] = useState<MyApp[]>([]);
  useEffect(() => {
    let live = true;
    // Only an offer of a link: when it cannot be read, the list above it still says what it knows.
    readMine().then((a) => live && setApps(a), () => {});
    return () => {
      live = false;
    };
  }, []);
  return <OwnApps apps={apps.filter((a) => !a.ref.startsWith("app:"))} />;
}

export function OwnApps({ apps }: { apps: MyApp[] }) {
  if (!apps.length) return null;
  return (
    <p className="px-4 py-3 text-[12px] text-dim" data-own-apps={apps.length}>
      Your own apps&apos; runs are on their pages:{" "}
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
