import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { alertDetailOf, alertsOf, detectionCountsOf, detectionOf, detectionPageOf, emptyLine, familyLabel, familyOptions, filterQuery, NO_FILTERS, workloadCount, type Detection } from "@/lib/api/security-ui";
import { errorFor } from "@/lib/api/shell";
import { ClearFilters, ControlFilter, DetectionFacts, DetectionTable } from "@/components/security/detections";
import { AlertBody, AlertRows } from "@/components/security/alerts";
import { FailureLine } from "@/components/security/area";
import { html, textOf } from "./harness";

/**
 * Detections, alerts and the watch, rendered from recorded answers (shapes of board api/screening.md and the 0132
 * additions of contracts/16 section 1.3).
 */

vi.mock("@/lib/use-session", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/use-session")>()), useSession: () => ({ session: null, loaded: true, can: () => true, signOut: async () => {} }) }));

const row = (over: Record<string, unknown>) => detectionOf({ id: "det:1", at: "2026-12-10T09:12:03Z", source: "events", workload_id: "sast", place: "prompt", control: "injection.override", family: "injection", action: "blocked", mode: "enforce", reasons: [], detail: {}, ...over }) as Detection;

describe("new detection and alert families (0132)", () => {
  const counts = detectionCountsOf({
    families: [
      { family: "injection", label: "Prompt injection and jailbreak", total: 2 },
      { family: "vertex_safety", total: 1 },
      { family: "llm_firewall", total: 0 },
      { family: "routing_denied", total: 3 },
      { family: "privileged_use", total: 1 },
      { family: "something_brand_new", total: 4 },
    ],
    workloads: [],
  })!;

  it("the watch lists every family in a recorded /api/detections/counts answer, the new ones with labels", () => {
    expect(counts.families.map((f) => f.family)).toEqual(["injection", "vertex_safety", "llm_firewall", "routing_denied", "privileged_use", "something_brand_new"]);
    expect(counts.families.map((f) => f.label).slice(1, 5)).toEqual([
      "Vertex AI safety filters (outside Saros)",
      "LLM firewall (outside Saros)",
      "Refused by a routing rule",
      "Privileged use (break-glass)",
    ]);
    for (const f of ["vertex_floor", "vertex_inline_armor", "write_tools", "dataset", "wrong_placement", "routing_drift", "evidence_tamper", "source_concentration", "loop", "screener_unavailable"]) expect(familyLabel(f)).not.toBe(f);
  });

  it("an unrecognised family is shown by its name, never dropped, and offered in the family filter", () => {
    expect(counts.families[5].label).toBe("something_brand_new");
    expect(familyOptions(["something_brand_new", "injection"])).toContain("something_brand_new");
    expect(familyOptions([]).filter((f) => f === "injection")).toHaveLength(1);
  });

  it("the detection modal shows policy_ref and enforcement_point from a recorded row", () => {
    const d = row({ policy_ref: "rule:deny-restricted-to-external", enforcement_point: "agent gateway", family: "routing_denied", action: "refused", control: "routing.deny" });
    const text = textOf(html(createElement(DetectionFacts, { d })));
    expect(text).toContain("Policy or rule rule:deny-restricted-to-external");
    expect(text).toContain("Enforced at agent gateway");
    const legacy = textOf(html(createElement(DetectionFacts, { d: row({}) })));
    expect(legacy).not.toContain("Policy or rule");
    expect(legacy).not.toContain("Enforced at");
  });
});

describe("denied calls in the detections view", () => {
  const authz = row({ id: "authz:77", source: "authz_decisions", family: "authorization", action: "refused", control: "authz.deny", place: "tool_call", reasons: ["needs approve on workload sast"], mode: null });
  const budget = row({ id: "acmp:c1:0", source: "attached_completions", family: "budget", action: "refused", control: "over_budget", reasons: ["the use case's daily budget of $5.00 is spent"] });

  it("a recorded detection row from an authorization refusal and one from a budget refusal render with their control or reason and a \"Read from\" label", () => {
    const table = textOf(html(createElement(DetectionTable, { rows: [authz, budget], onOpen: () => {} })));
    expect(table).toContain("authz.deny");
    expect(table).toContain("Needs approve on workload sast");
    expect(table).toContain("over_budget");
    expect(table).toContain("The use case's daily budget of $5.00 is spent");
    expect(table).toContain("refused");
    expect(textOf(html(createElement(DetectionFacts, { d: authz })))).toContain("Read from Authorization decision");
    expect(textOf(html(createElement(DetectionFacts, { d: budget })))).toContain("Read from Agent model call");
  });
});

describe("scoped lists say \"None you can see\"", () => {
  it("an empty list with scoped: true shows \"None you can see\"; with scoped: false it shows the plain empty line", () => {
    const scoped = detectionPageOf({ detections: [], count: 0, next: null, scoped: true })!;
    const all = detectionPageOf({ detections: [], count: 0, next: null, scoped: false })!;
    expect(emptyLine(scoped.scoped, "No detection is on record on this deployment.")).toBe("None you can see.");
    expect(emptyLine(all.scoped, "No detection is on record on this deployment.")).toBe("No detection is on record on this deployment.");
    expect(emptyLine(null, "No alert is open.")).toBe("No alert is open.");
  });

  it("with scoped: true a workload the counts leave out is unknown; unscoped it had none", () => {
    expect(workloadCount(detectionCountsOf({ families: [], workloads: [{ workload_id: "sast", total: 2 }], scoped: true })!, "pt")).toBeNull();
    expect(workloadCount(detectionCountsOf({ families: [], workloads: [{ workload_id: "sast", total: 2 }], scoped: false })!, "pt")).toBe(0);
    expect(workloadCount(detectionCountsOf({ families: [], workloads: [{ workload_id: "sast", total: 2 }] })!, "sast")).toBe(2);
  });
});

describe("the alert modal", () => {
  it("AlertModal with a null-workload detection renders \"no workload\"", () => {
    const a = alertDetailOf({ id: "alr_1", family: "injection", workload_id: null, scope: "no_workload", state: "open", history: [], detections: [{ id: "det:9", control: "injection.override", action: "blocked", workload_id: null }] })!;
    const text = textOf(html(createElement(AlertBody, { a })));
    expect(text).toContain("injection.override blocked no workload");
  });
});

describe("the alerts list (W3-security-ui-25)", () => {
  it("shows a no_workload alert with a null workload_id as \"no workload\", never as every workload or blank", () => {
    const list = alertsOf({
      alerts: [
        { id: "alr_7", family: "injection", workload_id: null, scope: "no_workload", state: "open", severity: "high", count: 3, threshold: 3, window_min: 10, last_at: "2026-12-11T09:00:00Z" },
        { id: "alr_8", family: "pii", workload_id: "sast", scope: "workload", state: "acknowledged", severity: "medium", count: 5, threshold: 5, window_min: 10, last_at: "2026-12-11T09:05:00Z" },
      ],
    })!;
    expect(list.map((a) => a.whom)).toEqual(["no workload (the service's own calls)", "sast"]);
    const out = html(createElement(AlertRows, { list, onOpen: () => {}, onAct: () => {} }));
    const row = textOf(out.match(/<li[^>]*data-alert="alr_7"[\s\S]*?<\/li>/)?.[0] ?? "");
    expect(row).toContain("no workload (the service's own calls) · 3 detections");
    expect(row).not.toMatch(/every workload|deployment-wide/i);
  });
});

describe("the Control filter", () => {
  it("with a recorded first page lacking control X, the Control filter still takes X and sends it", () => {
    const page = detectionPageOf({ detections: [{ id: "det:1", control: "injection.override", family: "injection" }] })!;
    const text = html(createElement(ControlFilter, { value: "modelarmor.result.csam", suggestions: page.detections.map((d) => d.control), onChange: () => {} }));
    expect(text).toContain('type="search"');
    expect(text).toContain('aria-label="Control"');
    expect(text).toContain('value="modelarmor.result.csam"');
    expect(text).toContain('<option value="injection.override"');
    expect(filterQuery({ ...NO_FILTERS, control: "modelarmor.result.csam" })).toEqual({ control: "modelarmor.result.csam" });
  });

  it("clearing the filters is a solid neutral button, not the red of cancel or delete", () => {
    const b = html(createElement(ClearFilters, { n: 2, onClear: () => {} }));
    expect(textOf(b)).toBe("Clear 2 filters");
    expect(b).not.toMatch(/bg-err|tone-err/);
    expect(html(createElement(ClearFilters, { n: 0, onClear: () => {} }))).toBe("");
  });
});

describe("a refused acknowledge or resolve, in the dialog", () => {
  it("renders the service's 409 and 403 sentences from recorded answers", () => {
    const twice = errorFor("POST", "/api/alerts/alr_1/resolve", 409, "", { error: "the alert alr_1 is already resolved" }, new Headers({ "x-request-id": "r1" }));
    const role = errorFor("POST", "/api/alerts/alr_1/acknowledge", 403, "", { error: 'needs the "approve" permission; your roles: viewer', needs: "approve" }, new Headers({ "x-request-id": "r2" }));
    expect(textOf(html(createElement(FailureLine, { error: twice })))).toBe("the alert alr_1 is already resolved");
    expect(textOf(html(createElement(FailureLine, { error: role })))).toBe('needs the "approve" permission; your roles: viewer');
    const gone = errorFor("POST", "/api/alerts/alr_1/resolve", 501, "", { error: "not built" }, new Headers({ "x-request-id": "r3" }));
    expect(textOf(html(createElement(FailureLine, { error: gone })))).toBe("Not available on this service yet (POST /api/alerts/alr_1/resolve answered 501).");
  });
});
