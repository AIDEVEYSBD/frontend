"use client";

import { nameOf, useNames } from "@/lib/names";
import type { TestApps } from "@/lib/test-apps";
import { Switch } from "./forms";

/** The "Show test apps" switch with how many there are. Nothing where there are none to show, or the service does not say. */
export function TestAppsSwitch({ apps, on, onChange }: { apps: TestApps | null; on: boolean; onChange: (on: boolean) => void }) {
  useNames();
  if (!on && !apps?.count) return null;
  const n = apps?.count;
  return (
    <span className="flex flex-wrap items-center gap-2 text-[11.5px] text-dim" data-test-apps={on ? "shown" : "hidden"} title={(apps?.ids ?? []).map((i) => nameOf(i)).join(", ") || undefined}>
      <Switch label="Show test apps" checked={on} onChange={onChange} />
      {n !== undefined && <span className="tnum text-faint">{on ? `${n} shown` : `${n} hidden`}</span>}
    </span>
  );
}
