import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { appEntry, summaryAnswer } from "./support/summary";

/**
 * W-shell-46 (contracts/16 §11.14, REQ-488): the dashboards' per-workload view lists the workloads the answer names,
 * in its order, with no workload known to the console by id. A fifth workload, registered after the four seeded ones,
 * appears like any other, named by what the answer says and with its counts linked to its findings.
 */

vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboards",
  useSearchParams: () => new URLSearchParams(""),
  useRouter: () => ({ prefetch: () => {}, push: () => {}, replace: () => {} }),
}));

const row = (workload: string, runs: number, high: number) => appEntry(workload, { runs, findings: high, by_severity: { high }, by_status: { open: high } });

describe("the dashboards' per-workload view (W-shell-46)", () => {
  it("a fifth workload in the register's answer is a row like the others, in the answer's order, with a generic name and its own findings links", async () => {
    const { WorkloadsDrill } = await import("@/components/dashboards");
    const summary = summaryAnswer([row("sast", 3, 1), row("pentest", 2, 0), row("firewall", 1, 0), row("threat_hunt", 1, 0), row("dast_scanner", 4, 2)]);
    const html = renderToStaticMarkup(createElement(WorkloadsDrill, { summary, win: "7d" }));
    expect(html).toContain("dast_scanner");
    expect(html).toContain("/findings?agent=dast_scanner&amp;severity=high&amp;window=7d");
    expect(html).toContain("/findings?agent=dast_scanner&amp;status=open&amp;window=7d");
    // The answer's order is kept: the fifth comes after the fourth.
    expect(html.indexOf("dast_scanner")).toBeGreaterThan(html.indexOf("threat_hunt"));
    expect(html.match(/<tr/g)?.length).toBe(6);
  });

  it("an answer naming no workload says so, never an invented row", async () => {
    const { WorkloadsDrill } = await import("@/components/dashboards");
    expect(renderToStaticMarkup(createElement(WorkloadsDrill, { summary: summaryAnswer([]), win: "7d" }))).toContain("No app has a run or a finding in this window.");
  });
});
