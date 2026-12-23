import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { readFileSync } from "node:fs";

/* W-approvals-ui-05 (evidence-less and run-less findings marked) and W-approvals-ui-37 (verification state and missing
   checks). CONTRACTS 2.18 amended (RW-21, RW-22), contracts/16 section 11.2, approvals G-approvals-21. */

vi.mock("@/lib/workloads", async (real) => ({ ...(await real<Record<string, unknown>>()), useWorkloadOffers: () => ({ status: "ready", data: [], error: null, refreshing: false, reload() {} }) }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(""), useRouter: () => ({ replace() {}, push() {} }), usePathname: () => "/findings" }));
vi.mock("@/components/drill", async () => ({ ...(await import("./support")), DrillLink: ({ href, children }: { href: string; children: unknown }) => createElement("a", { href }, children as never), useDrill: () => ({ open() {} }) }));

import { FindingView, RowMarks, noEvidenceLine, triageRefusal } from "@/components/findings";
import { NO_RUN, RunLink, confirmNeedsCheck, findingRun, missingChecksLine, servesEvidenceFilter } from "@/components/finding-marks";
import { DeliverableDetailView, DeliverablesListView } from "@/components/deliverables";
import type { Finding } from "@/lib/api/pending";
import { deliverableViewOf } from "@/lib/api/l8b";
import { html, textOf } from "./support";

const finding = (extra: Partial<Finding> & Record<string, unknown> = {}): Finding =>
  ({ id: "f-1", run: "run-1", agent: "sast", workload: "sast", title: "SQL injection", severity: "high", status: "open", evidence: [], created_at: "2026-12-10T10:00:00Z", ...extra }) as Finding;

describe("a finding that cites no evidence", () => {
  it("is marked in the list row and in the detail", () => {
    const f = finding({ evidence_cited: false });
    expect(textOf(html(createElement(RowMarks, { finding: f })))).toContain("No evidence cited");
    const detail = textOf(html(createElement(FindingView, { finding: f, onChanged() {} })));
    expect(detail).toContain("No evidence cited");
    expect(detail).toContain("The finding cites no evidence.");
    expect(noEvidenceLine(finding())).toBe("No journal entry is linked to this finding.");
  });
  it("a finding with evidence, or from a service that predates the field, carries no mark", () => {
    expect(html(createElement(RowMarks, { finding: finding({ evidence_cited: true }) }))).toBe("");
    expect(html(createElement(RowMarks, { finding: finding() }))).toBe("");
  });
  it("the evidence filter is offered once the service's findings carry the field, and sends ?evidence=none", () => {
    expect(servesEvidenceFilter([finding()])).toBe(false);
    expect(servesEvidenceFilter([finding({ evidence_cited: true })])).toBe(true);
    const src = readFileSync("components/findings.tsx", "utf8");
    expect(src).toContain("useFindingPages({ run, agent, workload, severity, status, verdict, evidence, scope");
    expect(src).toContain('{ value: "none", label: "No evidence cited" }');
  });
});

describe("a finding or deliverable filed without a run", () => {
  it("a finding with run null renders no run link and says it was filed without a run", () => {
    const f = finding({ run: null as unknown as string, run_id: null });
    expect(findingRun(f)).toBeNull();
    expect(findingRun({ run_id: "run-9" })).toBe("run-9");
    const markup = html(createElement(FindingView, { finding: f, onChanged() {} }));
    expect(markup).not.toContain("/runs?id=");
    expect(textOf(markup)).toContain(NO_RUN);
    expect(html(createElement(RunLink, { run: null }))).not.toContain("href");
  });
  it("a deliverable with run_id null renders no run link and says so, in the list and the detail", () => {
    const d = deliverableViewOf({ id: "d-1", run: null, agent: "pentest", title: "Report", state: "draft", history: [{ state: "draft", entry: "e1" }], file: { available: false, why: "missing" } });
    const detail = html(createElement(DeliverableDetailView, { deliverable: d }));
    expect(detail).not.toContain("/runs?id=");
    expect(textOf(detail)).toContain(NO_RUN);
    const list = textOf(html(createElement(DeliverablesListView, { list: { deliverables: [d], count: 1, states: {}, not_built: [] } })));
    expect(list).toContain(NO_RUN);
  });
});

describe("verification state and missing checks", () => {
  it("list and detail show the state and the missing checks", () => {
    const f = finding({ verification: "unverified", missing_checks: ["reproduce", "reachability"] });
    expect(textOf(html(createElement(RowMarks, { finding: f })))).toContain("Unverified");
    const detail = textOf(html(createElement(FindingView, { finding: f, onChanged() {} })));
    expect(detail).toContain("Unverified");
    expect(detail).toContain("Missing checks: reproduce, reachability");
    expect(missingChecksLine({ missing_checks: [] })).toBeNull();
  });
  it("confirming an unverified finding asks for a note naming the check; the button stays off without a note", () => {
    expect(confirmNeedsCheck({ verification: "unverified" }, "confirmed")).toBe(true);
    expect(confirmNeedsCheck({ verification: "verified" }, "confirmed")).toBe(false);
    expect(confirmNeedsCheck({ verification: "unverified" }, "false_positive")).toBe(false);
    const src = readFileSync("components/findings.tsx", "utf8");
    expect(src).toContain("const ready = Boolean(finding && to && note.trim());");
    expect(src).toContain("Required: name the check that confirms it.");
  });
  it("the service's 400 shows at the note field; any other refusal under the button", () => {
    expect(triageRefusal({ state: "error", status: 400, message: "name the check (400 from POST /api/findings/{id}/status)" })).toEqual({ at: "note", message: "name the check (400 from POST /api/findings/{id}/status)" });
    expect(triageRefusal({ state: "error", status: 403, message: "no" })?.at).toBe("line");
    expect(triageRefusal({ state: "ok" })).toBeNull();
    expect(readFileSync("components/findings.tsx", "utf8")).toMatch(/error=\{noteError \|\| undefined\}/);
  });
});
