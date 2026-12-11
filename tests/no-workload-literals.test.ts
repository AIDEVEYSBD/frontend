import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * W-shell-46 (contracts/16 §11.14): no workload id is written into the console's code; names and order come from the
 * register's answer. The ids are those the register seeds (sast, pentest, firewall, threat_hunt). Files of other teams
 * that still hold one are listed with the patch request sent; the list may only shrink.
 */

const ROOT = join(__dirname, "..");
const IDS = /["'`](sast|pentest|firewall|threat_hunt)["'`]/;

export const OTHER_TEAMS: Record<string, string> = {
  "lib/api/pending.ts": "approvals-ui: the WORKLOADS table (ids, names, lines); drop it once finding-marks and the inbox read names from the register",
  "components/access/apps.tsx": "access-ui: a workload id written in the apps page",
  "lib/api/access-ui.ts": "access-ui: a workload id written in the client",
};

function sources(): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(n) && !n.endsWith(".d.ts")) out.push(p);
    }
  };
  for (const d of ["app", "components", "lib"]) walk(join(ROOT, d));
  return out;
}

describe("no workload id literals (W-shell-46)", () => {
  const hits = sources().filter((f) => IDS.test(readFileSync(f, "utf8"))).map((f) => relative(ROOT, f));

  it("no file outside the listed other teams' files names a workload id", () => {
    expect(hits.filter((f) => !(f in OTHER_TEAMS))).toEqual([]);
  });

  it("the list holds only files that still name one", () => {
    expect(Object.keys(OTHER_TEAMS).filter((f) => !hits.includes(f))).toEqual([]);
  });

  it("the console never counts the workloads in its copy", () => {
    for (const f of ["components/landing.tsx", "components/dashboards.tsx", "components/overview.tsx", "components/chat.tsx"]) {
      expect(readFileSync(join(ROOT, f), "utf8"), f).not.toMatch(/\b(four|4) (security )?workloads\b/i);
    }
  });
});
