import { describe, expect, it, vi } from "vitest";
import { createElement, type ComponentProps, type ReactNode } from "react";

/* W3-approvals-ui-13: a findings drill names its workload from the register (useWorkloadName), never from the seeded
   WORKLOADS list. A fifth workload, which only the register knows, reads by its registered name in the filter line. */

const OFFERS = [
  { id: "sast", name: "Code scanning", kind: "agent", line: "", inputs: [], gates: [] },
  { id: "sbom-scan", name: "SBOM scanner", kind: "application", line: "Reads software bills of materials", inputs: [], gates: [] },
];
vi.mock("@/lib/workloads", async (real) => ({ ...(await real<Record<string, unknown>>()), useWorkloadOffers: () => ({ status: "ready", data: OFFERS, error: null, refreshing: false, reload() {} }) }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(""), useRouter: () => ({ replace() {}, push() {} }), usePathname: () => "/outcomes" }));
// The drill link draws its subtitle, which is the filter line a person reads above the findings it opens.
vi.mock("@/components/drill", async () => ({
  ...(await import("./support")),
  DrillLink: ({ subtitle, children }: { subtitle: ReactNode; children: ReactNode }) => createElement("span", null, createElement("em", null, subtitle), children),
  useDrill: () => ({ open() {} }),
}));

import { FindingsDrillLink, WorkloadOffersProvider } from "@/components/finding-marks";
import { useWorkloadOffers } from "@/lib/workloads";
import { html, textOf } from "./support";

/** Inside the page's one read of the register, as every page that draws these links holds it. */
function InPage({ children }: { children: ReactNode }) {
  return createElement(WorkloadOffersProvider, { value: useWorkloadOffers() }, children);
}

/** The link loads its drill lazily (React.lazy): the first static render draws the plain fallback link, so it is drawn
 *  once, the lazy import let settle, then drawn again. */
async function drawn(href: string, children: string): Promise<string> {
  // children go as an argument (react/no-children-prop); the cast is only because createElement's props type wants them listed too.
  const link = createElement(FindingsDrillLink, { href, title: "Open findings" } as ComponentProps<typeof FindingsDrillLink>, children);
  const el = createElement(InPage, null, link);
  html(el);
  await new Promise((r) => setTimeout(r, 20));
  return textOf(html(el));
}

describe("the findings drill's filter line (W3-approvals-ui-13)", () => {
  it("names a fifth workload by the register's name, with the severity", async () => {
    const t = await drawn("/findings?workload=sbom-scan&severity=high", "3");
    expect(t).toContain("SBOM scanner");
    expect(t).toContain("High");
    expect(t).not.toContain("sbom-scan");
  });

  it("names a seeded workload by the register's name too", async () => {
    const t = await drawn("/findings?workload=sast", "1");
    expect(t).toContain("Code scanning");
  });
});
