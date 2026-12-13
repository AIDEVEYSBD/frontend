import { afterEach, describe, expect, it, vi } from "vitest";
import {
  actionLook,
  alertActs,
  alertDetailOf,
  alertRulesOf,
  alertsOf,
  changedRules,
  detectionCountsOf,
  detectionPageOf,
  filterCount,
  filterQuery,
  filtersFromSearch,
  modeChange,
  modeNotApplied,
  NO_FILTERS,
  reviewShowsMode,
  optionsFrom,
  resetRule,
  ruleProblem,
  securityPath,
  sendTo,
  sourceLabel,
  alertWhom,
  detectionWhom,
  sweepLine,
  workloadModesOf,
} from "@/lib/api/security-ui";
import { ApiError, errorFor, getJson } from "@/lib/api/shell";
import { inForceGroups, readControls, withUnusedPaths } from "@/lib/controls-status";
import { answer, stubFetch } from "./security-ui/harness";

/**
 * The Security area's logic, against answers shaped as board api/screening.md writes them and as the service's
 * router answers an address it does not have. Reads and writes go through the shell's layer (lib/api/shell.ts); the
 * mounted polling and view-switch facts are in tests/security-ui/data-layer.test.ts.
 */

afterEach(() => vi.unstubAllGlobals());

const refusal = async (p: Promise<unknown>): Promise<ApiError> => {
  const e = await p.then(() => null, (x: unknown) => x);
  expect(e).toBeInstanceOf(ApiError);
  return e as ApiError;
};

describe("not available on this service yet", () => {
  it("is the service's 501, and its router's 404 whose sentence is \"this service has no address\" (console-ia section 4)", () => {
    expect(errorFor("GET", "/api/detections", 501, "", { error: "not built" }).unavailable).toBe(true);
    expect(errorFor("GET", "/api/detections", 404, "", { error: "this service has no address GET /api/detections" }).unavailable).toBe(true);
  });

  it("is also the router's bare 404 and its 405s, as console-ia section 4 and RW-78 rule (an older service's router)", () => {
    expect(errorFor("GET", "/api/detections", 404, "Not Found", { detail: "Not Found" }).unavailable).toBe(true);
    expect(errorFor("PUT", "/api/alerts/rules", 405, "", { error: "/api/alerts/rules does not take PUT" }).unavailable).toBe(true);
    expect(errorFor("PUT", "/api/alerts/rules", 405, "", { detail: "Method Not Allowed" }).unavailable).toBe(true);
  });

  it("a 404 or 405 with any other sentence stays a refusal, shown with its status", () => {
    const record = errorFor("GET", "/api/alerts/alr_1", 404, "", { error: "no alert alr_1" });
    expect([record.unavailable, record.text]).toEqual([false, "no alert alr_1"]);
    expect(errorFor("GET", "/api/detections", 404, "", { detail: "no detection det:9" }).unavailable).toBe(false);
    expect(errorFor("POST", "/api/alerts/alr_1/resolve", 405, "", { error: "a resolved alert takes no more answers" }).unavailable).toBe(false);
  });

  it("is never a 404 about a record, a refusal, or a fault", () => {
    expect(errorFor("GET", "/api/alerts/alr_1", 404, "", { error: "no alert alr_1" }).unavailable).toBe(false);
    expect(errorFor("GET", "/api/alerts/alr_1", 404, "", null, new Headers({ "x-request-id": "r" })).unavailable).toBe(false);
    expect(errorFor("POST", "/api/alerts/rules", 403, "", { error: "needs configure" }).unavailable).toBe(false);
    expect(errorFor("POST", "/api/alerts/alr_1/resolve", 409, "", { error: "already resolved" }).unavailable).toBe(false);
    expect(errorFor("GET", "/api/alerts", 500, "", { error: "failed" }).unavailable).toBe(false);
  });

  it("a read and a write each come back as the service said: unavailable, its sentence, no answer at all", async () => {
    stubFetch(() => answer(404, { error: "this service has no address GET /api/alerts" }));
    const gone = await refusal(getJson(securityPath("alerts")));
    expect([gone.unavailable, gone.method, gone.path, gone.status]).toEqual([true, "GET", "/api/alerts", 404]);

    stubFetch(() => answer(409, { error: "the alert is already resolved" }));
    const refused = await refusal(sendTo("alertResolve", { params: { id: "alr_1" }, body: {} }));
    expect([refused.unavailable, refused.status, refused.text]).toEqual([false, 409, "the alert is already resolved"]);

    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    expect((await refusal(getJson(securityPath("alerts")))).text).toMatch(/did not answer GET \/api\/alerts \(offline\)/);
  });

  it("sends the body as JSON to the filled address", async () => {
    const asked = stubFetch(() => answer(200, { id: "alr_1" }));
    await sendTo("alertAcknowledge", { params: { id: "alr/1" }, body: { note: "seen" } });
    expect(asked[0]).toEqual({ url: "/api/alerts/alr%2F1/acknowledge", method: "POST", body: { note: "seen" } });
  });
});

describe("detections", () => {
  const page = {
    detections: [
      { id: "det:1042", at: "2026-12-10T09:12:03.120Z", source: "events", workload_id: "sast", run_id: null, completion_id: "acmp_1", place: "broker_result", control: "modelarmor.result.pi_and_jailbreak", family: "injection", action: "monitored", mode: "monitor", softened: false, reasons: ["prompt injection"], detail: { tool: "fetch" } },
      { id: "journal:run-1#4", at: null, workload_id: "pt", place: "prompt", control: "injection.override", family: "injection", action: "blocked", mode: null, softened: null, reasons: [], detail: {} },
      { id: "", control: "dropped: no id" },
    ],
    count: 2,
    next: "2026-12-10T09:12:03.120Z|det:1042",
  };

  it("reads a page; a legacy row's mode stays unknown, never enforce", () => {
    const p = detectionPageOf(page)!;
    expect(p.detections).toHaveLength(2);
    expect(p.detections[0]).toMatchObject({ id: "det:1042", workload: "sast", completion: "acmp_1", mode: "monitor", reasons: ["prompt injection"] });
    expect(p.detections[1].mode).toBeNull();
    expect(p.detections[1].softened).toBeNull();
    expect(p.next).toBe(page.next);
    expect(detectionPageOf({ nothing: true })).toBeNull();
  });

  it("filters go to the query and back, empty ones left out, with the cursor", () => {
    const f = { ...NO_FILTERS, family: "injection", mode: "monitor", control: " x " };
    expect(filterQuery(f, "c1")).toEqual({ family: "injection", mode: "monitor", control: "x", before: "c1" });
    expect(filtersFromSearch("?family=injection&mode=monitor&junk=1")).toEqual({ ...NO_FILTERS, family: "injection", mode: "monitor" });
    expect(filterCount(f)).toBe(3);
  });

  it("an empty or null query value is left out of the address asked", () => {
    expect(securityPath("detections", { query: { place: "", workload: null, limit: 100 } })).toBe("/api/detections?limit=100");
  });

  it("names who an alert or a detection is about, a null workload never shown as every workload", () => {
    expect(alertWhom("sast", "workload")).toBe("sast");
    expect(alertWhom(null, "deployment")).toBe("every workload");
    expect(alertWhom(null, "no_workload")).toMatch(/^no workload/);
    expect(alertWhom(null, "")).toBe("workload not stated");
    expect(alertsOf({ alerts: [{ id: "a1", family: "injection", workload_id: null, scope: "no_workload" }] })![0].whom).toMatch(/^no workload/);
    expect(detectionWhom("")).toBe("no workload");
  });

  it("names where a detection was read from in words, the raw value kept for anything new", () => {
    expect(sourceLabel("attached_completions")).toBe("Agent model call");
    expect(sourceLabel("journal")).toBe("Run journal");
    expect(sourceLabel("something_new")).toBe("something_new");
    expect(sourceLabel(null)).toBe("not stated");
  });

  it("offers each value once, sorted, keeping the chosen one", () => {
    expect(optionsFrom(["b", "a", "b", ""], "z")).toEqual(["a", "b", "z"]);
  });

  it("a monitored detection is not drawn as a pass", () => {
    expect(actionLook("monitored").tone).not.toBe("ok");
    expect(actionLook("blocked").tone).toBe("err");
  });

  it("reads counts; a count the answer leaves out is unknown, never zero", () => {
    const c = detectionCountsOf({ since: "a", until: "b", families: [{ family: "injection", label: "Prompt injection and jailbreak", blocked: 1, flagged: 0, monitored: 3, withheld: 0, refused: 0, total: 4 }, { family: "virus" }], workloads: [{ workload_id: "sast", total: 4, by_family: { injection: 4 } }] })!;
    expect(c.families[0]).toMatchObject({ label: "Prompt injection and jailbreak", monitored: 3, total: 4 });
    expect(c.families[1]).toMatchObject({ label: "Virus scan", total: null, blocked: null });
    expect(c.workloads[0]).toEqual({ workload: "sast", total: 4, byFamily: { injection: 4 } });
    expect(detectionCountsOf({})).toBeNull();
  });
});

describe("alerts", () => {
  const alert = { id: "alr_1", family: "injection", label: "Prompt injection and jailbreak", workload_id: null, state: "acknowledged", severity: "error", threshold: 3, window_min: 10, count: 7, first_at: "f", last_at: "l", opened_at: "o", acknowledged: { by_sub: "s", by_email: "admin@example.com", at: "t", note: "looking" }, resolved: null };

  it("reads an alert; a deployment-wide one has no workload", () => {
    const [a] = alertsOf({ alerts: [alert], count: 1 })!;
    expect(a).toMatchObject({ id: "alr_1", workload: null, state: "acknowledged", windowMin: 10, count: 7, resolved: null });
    expect(a.acknowledged).toEqual({ by: "admin@example.com", at: "t", note: "looking" });
    expect(alertsOf({})).toBeNull();
  });

  it("an unknown state is null and allows no act", () => {
    const [a] = alertsOf({ alerts: [{ ...alert, state: "weird" }] })!;
    expect(a.state).toBeNull();
    expect(alertActs(a.state)).toEqual({ acknowledge: false, resolve: false });
  });

  it("acknowledge only when open; resolve until resolved", () => {
    expect(alertActs("open")).toEqual({ acknowledge: true, resolve: true });
    expect(alertActs("acknowledged")).toEqual({ acknowledge: false, resolve: true });
    expect(alertActs("resolved")).toEqual({ acknowledge: false, resolve: false });
  });

  it("reads one alert with its history and detections", () => {
    const d = alertDetailOf({ ...alert, history: [{ at: "o", action: "opened", by_sub: "", by_email: "", note: "" }], detections: [{ id: "det:1", control: "injection.override" }] })!;
    expect(d.history).toHaveLength(1);
    expect(d.detections[0].id).toBe("det:1");
  });
});

describe("alert rules", () => {
  const rules = alertRulesOf({
    rules: [
      { family: "injection", label: "Prompt injection and jailbreak", enabled: true, threshold: 3, window_min: 10, severity: "error", per: "workload", default: { enabled: true, threshold: 3, window_min: 10, severity: "error", per: "workload" }, updated_at: null, updated_by: null },
      { family: "virus", enabled: true, threshold: 1, window_min: 60, severity: "critical", per: "deployment" },
    ],
  })!;

  it("sends only what changed, keyed by family", () => {
    const edited = [{ ...rules[0], threshold: 5, enabled: false }, rules[1]];
    expect(changedRules(edited, rules)).toEqual({ injection: { threshold: 5, enabled: false } });
    expect(changedRules(rules, rules)).toEqual({});
  });

  it("never sends turning the child-safety rule off", () => {
    const cs = alertRulesOf({ rules: [{ family: "child_safety", enabled: true, threshold: 1, window_min: 60, severity: "critical", per: "deployment" }] })!;
    expect(changedRules([{ ...cs[0], enabled: false }], cs)).toEqual({});
    expect(changedRules([{ ...cs[0], enabled: false, threshold: 2 }], cs)).toEqual({ child_safety: { threshold: 2 } });
  });

  it("checks values as the service will", () => {
    expect(ruleProblem({ threshold: 0, windowMin: 10 })).not.toBe("");
    expect(ruleProblem({ threshold: 1001, windowMin: 10 })).not.toBe("");
    expect(ruleProblem({ threshold: 2.5, windowMin: 10 })).not.toBe("");
    expect(ruleProblem({ threshold: 3, windowMin: 1441 })).not.toBe("");
    expect(ruleProblem({ threshold: null, windowMin: 10 })).not.toBe("");
    expect(ruleProblem({ threshold: 3, windowMin: 10 })).toBe("");
  });

  it("resets to the default the service states, and to nothing it does not", () => {
    expect(resetRule({ ...rules[0], threshold: 9 }).threshold).toBe(3);
    expect(resetRule({ ...rules[1], threshold: 9 }).threshold).toBe(9);
  });
});

describe("screening mode", () => {
  const register = {
    workloads: [
      { id: "sast", kind: "agent", name: "SAST", state: "approved", approval: { state: "approved" }, screening_mode: "monitor", blocked: null, retired: null },
      { id: "pt", kind: "agent", name: "Pentest", state: "proposed", approval: { state: "awaiting" }, screening_mode: "enforce", blocked: { reason: "r" }, retired: null },
      { id: "chat", kind: "application", name: "Chat", state: "approved", screening_mode: null },
      { id: "firewall", kind: "declared", name: "Firewall review", screening_mode: null },
      { id: "odd", kind: "agent", screening_mode: "off" },
    ],
    count: 5,
  };

  it("is the register's resolved mode; null stays unknown (never enforce); declared workloads are left out", () => {
    const w = workloadModesOf(register)!;
    expect(w.map((x) => x.id)).toEqual(["sast", "pt", "chat", "odd"]);
    expect(w[0]).toMatchObject({ mode: "monitor", approved: true, blocked: false });
    expect(w[1]).toMatchObject({ mode: "enforce", approved: false, blocked: true });
    expect(w[2].mode).toBeNull();
    expect(w[3].mode).toBeNull();
    expect(workloadModesOf({})).toBeNull();
  });

  it("an agent awaiting approval changes at once; an approved one, or one not stated, through review; an application has no door", () => {
    expect(modeChange({ id: "pt", kind: "agent", approved: false }, "monitor", "")).toEqual({ via: "now", body: { id: "pt", screening_mode: "monitor" } });
    expect(modeChange({ id: "sast", kind: "agent", approved: true }, "monitor", "testing")).toEqual({ via: "review", body: { target: { kind: "attached", id: "sast" }, proposed: { screening_mode: "monitor" }, effective_at: null, reason: "testing" } });
    expect(modeChange({ id: "sast", kind: "agent", approved: null }, "enforce", "r")?.via).toBe("review");
    expect(modeChange({ id: "chat", kind: "application", approved: false }, "monitor", "")).toBeNull();
  });
});

describe("a mode change sent to review", () => {
  it("counts as proposed only when the reviewer's diff shows the mode", () => {
    expect(reviewShowsMode({ id: "pc-1", diff: { same: false, changes: [{ field: "screening_mode", from: "enforce", to: "monitor" }] } })).toBe(true);
    expect(reviewShowsMode({ id: "pc-2", proposed: { screening_mode: "monitor", screening: {} }, diff: { same: false, changes: [{ field: "screening" }] } })).toBe(false);
    expect(reviewShowsMode({ id: "pc-3" })).toBe(false);
    expect(reviewShowsMode(null)).toBe(false);
  });
});

describe("the alert sweep", () => {
  it("says what it did, or that another sweep held it", () => {
    expect(sweepLine(1, 2, "")).toBe("Checked: 1 opened, 2 updated.");
    expect(sweepLine(null, 2, "")).toBe("Checked.");
    expect(sweepLine(0, 0, "another sweep is running now")).toBe("Not checked: another sweep is running now.");
  });
});

describe("a mode change is read back", () => {
  it("says nothing when the service now states the mode asked for", async () => {
    const asked = stubFetch(() => answer(200, { id: "pt", screening_mode: "monitor" }));
    expect(await modeNotApplied("pt", "monitor")).toBe("");
    expect(asked[0].url).toBe("/api/workloads/register/pt");
  });

  it("says so when the service accepted the change but did not keep it, or cannot show it", async () => {
    stubFetch(() => answer(200, { id: "pt", screening_mode: "enforce" }));
    expect(await modeNotApplied("pt", "monitor")).toBe("The service accepted the change but still states enforce for pt.");
    stubFetch(() => answer(404, { error: "this service has no address GET /api/workloads/register/pt" }));
    expect(await modeNotApplied("pt", "monitor")).toMatch(/cannot show the mode/);
    stubFetch(() => answer(500, { error: "database down" }));
    expect(await modeNotApplied("pt", "monitor")).toMatch(/could not be read back: database down/);
  });
});

describe("controls in force", () => {
  it("a path the service lists but did not judge (`unused`) is read as such, never as holding", async () => {
    stubFetch(() => answer(200, { controls: [{ id: "AF-DP-04", title: "Content screening", enforcement: { state: "partly", why: "w", facts: [
      { path: "screening, applications in monitoring mode", fact: "no application", holds: true, unused: true },
      { path: "screening, attached agents", fact: "the gateway screens", holds: true },
    ] } }] }));
    const read = await readControls();
    expect(read.state).toBe("ok");
    const st = read.state === "ok" ? read.byId.get("AF-DP-04")! : null;
    expect(st?.state).toBe("partly");
    expect(st?.facts.map((f) => f.unused)).toEqual([true, false]);
  });

  it("every fact on a path the service marks unused is not judged, not only the marked one", () => {
    const facts = withUnusedPaths([
      { path: "screening, native runs", fact: "no native run", holds: true, unused: true },
      { path: "screening, native runs", fact: "screener", holds: true, unused: false },
      { path: "screening, attached agents", fact: "gateway screens", holds: true, unused: false },
    ]);
    expect(facts.map((f) => f.unused)).toEqual([true, true, false]);
  });

  it("is read afresh once the last read has landed; reads asked together share one request", async () => {
    let state = "enforced";
    const f = vi.fn(async () => answer(200, { controls: [{ id: "AF-DP-04", enforcement: { state, why: "w", facts: [] } }] }));
    vi.stubGlobal("fetch", f);
    const [a, b] = await Promise.all([readControls(), readControls()]);
    expect(f).toHaveBeenCalledTimes(1);
    expect(a.state === "ok" && b.state === "ok" && a.byId.get("AF-DP-04")?.state).toBe("enforced");
    expect(b.state === "ok" && b.byId.get("AF-DP-04")?.state).toBe("enforced");
    state = "partly";
    const later = await readControls();
    expect(f).toHaveBeenCalledTimes(2);
    expect(later.state === "ok" && later.byId.get("AF-DP-04")?.state).toBe("partly");
  });

  it("only the service's own `enforced` is green; unknown and unreported are their own groups", () => {
    const byId = new Map([
      ["AF-AC-01", { state: "enforced" as const }],
      ["AF-DP-04", { state: "partly" as const }],
      ["AF-HO-01", { state: null }],
      ["AF-AU-01", { state: "not_enforced" as const }],
    ]);
    const g = Object.fromEntries(inForceGroups(byId, ["AF-AC-01", "AF-ID-09"]).map((x) => [x.id, x]));
    expect(g.enforced.ids).toEqual(["AF-AC-01"]);
    expect(g.enforced.tone).toBe("ok");
    expect(g.partly.ids).toEqual(["AF-DP-04"]);
    expect(g.unknown.ids).toEqual(["AF-HO-01"]);
    expect(g.not_enforced.ids).toEqual(["AF-AU-01"]);
    expect(g.absent.ids).toEqual(["AF-ID-09"]);
    for (const k of ["partly", "unknown", "not_enforced", "absent"]) expect(g[k].tone).not.toBe("ok");
    expect(g.not_enforced.tone).toBe("err");
  });
});
