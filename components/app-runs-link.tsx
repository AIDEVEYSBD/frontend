"use client";

import type { ReactNode } from "react";
import { sameCut } from "@/lib/test-apps";
import { DrillLink } from "./drill";
import { RunsDrill } from "./overview-parts";
import type { Win } from "./window-pick";

/** A count of one app's runs, opening those runs over the page; Go to page is the Runs page cut the same way. */
export function AppRunsLink({ app, name, win, tests, className, children }: { app: string; name: string; win: Win; tests: boolean; className?: string; children: ReactNode }) {
  return (
    <DrillLink href={sameCut(`/runs?app=${encodeURIComponent(app)}&shadows=without`, { win, tests })} className={className} title={`${name}: runs`} modal={() => <RunsDrill win={win} app={app} tests={tests} names={{ [app]: name }} none="No run." />}>
      {children}
    </DrillLink>
  );
}
