import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { readFileSync } from "node:fs";

/* W-approvals-ui-03: findings, outcomes and acceptance read the workload register (contracts/16 section 11.14), not a
   fixed list; a fifth workload's finding renders through the generic detail view. */

const OFFERS = [
  { id: "sast", name: "Code scanning", kind: "agent", line: "", inputs: [], gates: [] },
  { id: "pentest", name: "Penetration testing", kind: "agent", line: "", inputs: [], gates: [] },
  { id: "firewall", name: "Firewall review", kind: "agent", line: "", inputs: [], gates: [] },
  { id: "threat_hunt", name: "Threat hunting", kind: "agent", line: "", inputs: [], gates: [] },
  { id: "sbom-scan", name: "SBOM scanner", kind: "application", line: "Reads software bills of materials", inputs: [], gates: [] },
];
vi.mock("@/lib/workloads", async (real) => ({ ...(await real<Record<string, unknown>>()), useWorkloadOffers: () => ({ status: "ready", data: OFFERS, error: null, refreshing: false, reload() {} }) }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(""), useRouter: () => ({ replace() {}, push() {} }), usePathname: () => "/findings" }));
vi.mock("@/components/drill", async () => ({ ...(await import("./support")), DrillLink: () => null, useDrill: () => ({ open() {} }) }));
/** The acceptance page's reads: the records (out of the register's order, plus one of a workload it does not list), and no registered use case to open. */
const RECORD = (use_case: string) => ({ use_case, agent: `${use_case}-agent`, status: "in_test", digest: "sha256:r", criteria: [], issues: [], signoffs: [] });
vi.mock("@/components/pending", async (real) => ({
  ...(await real<Record<string, unknown>>()),
  useDoor: (id: string) => ({
    answer: id === "acceptance" ? { state: "ok", data: { use_cases: ["unlisted", "sbom-scan", "pentest", "sast"].map(RECORD) } } : id === "useCases" ? { state: "ok", data: { use_cases: [] } }
      : id === "findingsSummary" ? { state: "ok", data: { window: "7d", workloads: [], totals: { apps: 0, runs: 0, findings: 0, by_severity: {}, by_status: {} } } } : null,
    reload() {},
  }),
}));

import { WorkloadOffersProvider, useWorkloadName } from "@/components/finding-marks";
import { useWorkloadOffers } from "@/lib/workloads";
import { FindingDetail, panelFor } from "@/components/finding-detail";
import { FindingsView, workloadOptions } from "@/components/findings";
import { OutcomesBody } from "@/components/outcomes";
import { AcceptanceView, inRegisterOrder } from "@/components/acceptance";
import { html, textOf } from "./support";

function Named({ id }: { id: string }) {
  return createElement("span", null, useWorkloadName()(id));
}
/** A name drawn inside a page's one read of the register (WorkloadOffersProvider), as the pages hold it. */
function Name({ id }: { id: string }) {
  return createElement(WorkloadOffersProvider, { value: useWorkloadOffers() }, createElement(Named, { id }));
}

describe("a fifth workload from the register", () => {
  it("is named from the register, and an id it does not list stays the id", () => {
    expect(textOf(html(createElement(Name, { id: "sbom-scan" })))).toBe("SBOM scanner");
    expect(textOf(html(createElement(Name, { id: "unlisted" })))).toBe("unlisted");
  });

  it("appears in the findings workload filter", () => {
    expect(workloadOptions(OFFERS)).toContainEqual({ value: "sbom-scan", label: "SBOM scanner" });
    expect(readFileSync("components/findings.tsx", "utf8")).toContain("...workloadOptions(offers)]");
    expect(() => html(createElement(FindingsView))).not.toThrow();
  });

  it("gets its own outcomes card", () => {
    expect(textOf(html(createElement(OutcomesBody, { win: "7d" })))).toContain("SBOM scanner");
  });

  it("takes its place in the acceptance list in the register's order, ahead of a workload the register does not list", () => {
    expect(inRegisterOrder(["unlisted", "sbom-scan", "pentest", "sast"].map(RECORD), OFFERS).map((r) => r.use_case)).toEqual(["sast", "pentest", "sbom-scan", "unlisted"]);
    expect(inRegisterOrder(["sbom-scan", "sast"].map(RECORD), []).map((r) => r.use_case)).toEqual(["sast", "sbom-scan"]);
    const m = html(createElement(AcceptanceView));
    expect([...m.matchAll(/data-use-case="([^"]+)"/g)].map((x) => x[1])).toEqual(["sast", "pentest", "sbom-scan", "unlisted"]);
    expect(textOf(m)).toContain("SBOM scanner");
  });

  it("its finding renders through the generic detail view, field by field", () => {
    const finding = { id: "f-1", workload: "sbom-scan", detail: { component: "openssl", version: "3.0.1", advisory: "CVE-2026-0001" } };
    expect(panelFor(finding.detail)).toBeNull();
    const t = textOf(html(createElement(FindingDetail, { finding: finding as never })));
    expect(t).toContain("openssl");
    expect(t).toContain("CVE-2026-0001");
  });

  it("a code-scanning-shaped detail still gets the code panel, whatever workload filed it", () => {
    expect(panelFor({ file: "app.py", line_start: 3, cwe: "CWE-89" })).not.toBeNull();
  });

  it("no page of this team names a workload id literal (the seeded list stays in lib/api/pending.ts for other teams' imports)", () => {
    const owned = ["components/findings.tsx", "components/finding-detail.tsx", "components/outcomes.tsx", "components/acceptance.tsx", "components/acceptance-dialogs.tsx", "components/deliverables.tsx", "lib/deliverables.ts", "components/inbox/model.ts"];
    for (const f of owned) expect(readFileSync(f, "utf8"), f).not.toMatch(/"(sast|pentest|firewall|threat_hunt)"/);
  });
});
