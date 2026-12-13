import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { exportFindings, exportLine, findingsExportPath } from "@/lib/api/approvals-ui";
import { notAppliedLine } from "@/components/findings";
import { html, buttons } from "./support";

vi.mock("@/components/drill", () => import("./support"));

/** W3-approvals-ui-25: the findings list exports what its filters match, through the shell's request. */
afterEach(() => vi.unstubAllGlobals());

function answer(r: Response) {
  const f = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => r);
  vi.stubGlobal("fetch", f);
  return f;
}

describe("findings export", () => {
  it("carries the list's filters and only those set", () => {
    const p = findingsExportPath("csv", { run: "r-1", agent: "a", workload: "w-2", severity: "high", status: "open", evidence: "none" });
    const q = new URL(p, "http://console.invalid");
    expect(q.pathname).toBe("/api/findings/export");
    expect(Object.fromEntries(q.searchParams)).toEqual({ format: "csv", run: "r-1", agent: "a", workload: "w-2", severity: "high", status: "open", evidence: "none" });
    expect(findingsExportPath("json", { workload: "", status: "open" })).toBe("/api/findings/export?format=json&status=open");
  });

  it("reads the row count and scoping from the service's headers", async () => {
    const f = answer(new Response("id,title\nf1,x\n", { status: 200, headers: { "content-type": "text/csv", "x-findings-count": "1", "x-findings-scoped": "true" } }));
    const e = await exportFindings("csv", { severity: "high" });
    expect(f.mock.calls[0][0]).toBe("/api/findings/export?format=csv&severity=high");
    expect(e.ok).toBe(true);
    if (!e.ok) return;
    expect(e.count).toBe(1);
    expect(e.scoped).toBe(true);
    expect(await e.blob.text()).toContain("f1,x");
    expect(exportLine(e)).toBe("Exported 1 finding, only those of the workloads you may see.");
    expect(exportLine({ ...e, count: 3, scoped: false })).toBe("Exported 3 findings.");
  });

  it("shows the service's refusal sentence on 400 (narrow the filters)", async () => {
    const said = "60,001 findings match; an export holds at most 50,000. Narrow it by workload, severity, status or run";
    answer(new Response(JSON.stringify({ error: said }), { status: 400, headers: { "content-type": "application/json" } }));
    const e = await exportFindings("json", {});
    expect(e).toEqual({ ok: false, status: 400, message: said });
    expect(exportLine(e)).toBe(`Not exported: ${said}`);
  });

  it("says the status when the refusal has no sentence, and when nothing answers", async () => {
    answer(new Response("boom", { status: 502 }));
    expect(exportLine(await exportFindings("csv", {}))).toBe("Not exported: GET /api/findings/export answered 502.");
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("offline"))));
    const e = await exportFindings("csv", {});
    expect(e.ok).toBe(false);
    if (!e.ok) expect(e.message).toContain("did not answer");
  });

  it("says when Whose or the search box narrows the list but not the export", () => {
    expect(notAppliedLine(false, false)).toBe("");
    expect(notAppliedLine(true, false)).toBe(" Whose is not applied to an export.");
    expect(notAppliedLine(false, true)).toBe(" The search box is not applied to an export.");
    expect(notAppliedLine(true, true)).toBe(" Whose and the search box are not applied to an export.");
  });

  it("offers solid Export CSV and Export JSON on the findings page header", async () => {
    vi.mock("next/navigation", () => ({ useRouter: () => ({ replace() {} }), useSearchParams: () => new URLSearchParams() }));
    const { ExportFindings } = await import("@/components/findings");
    const out = html(createElement(ExportFindings, { filters: {}, whose: "all" }));
    expect(buttons(out).map((b) => b.label)).toEqual(["Export CSV", "Export JSON"]);
  });
});
