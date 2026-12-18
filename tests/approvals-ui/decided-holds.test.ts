import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import type { Resource } from "@/components/shell/resource";
import type { ApiError } from "@/lib/api/http";

vi.mock("@/components/drill", () => import("./support"));

/** The two reads the view makes, by path, set per test. */
const reads = new Map<string, Resource<unknown>>();
vi.mock("@/components/shell/resource", () => ({
  useResource: (path: string, read: (b: unknown) => unknown) => {
    const r = reads.get(path);
    if (!r) throw new Error(`unexpected read ${path}`);
    return r.status === "ready" && r.data !== undefined && !Array.isArray(r.data) ? { ...r, data: read(r.data) } : r;
  },
}));

import {
  HOLDS_CONTINUED_PATH,
  HOLDS_STOPPED_PATH,
  bothReads,
  decidedHoldsOf,
  decidedHoldsShown,
  holdOutcome,
  holdSpent,
  joinDecided,
  type DecidedHold,
} from "@/components/inbox/model";
import { DecidedHoldDialog, DecidedHolds } from "@/components/inbox/decided-holds";
import { html, textOf } from "./support";

/** Row 42: runs' budget holds once decided (budgets/paused.py `_view`), shown in the Answered view. */

const runHold = {
  id: "bh-1", run: "run-a", agent: "pentest", agent_name: "Pentest agent", measure: "cost_usd", limit: 0.5, used: 0.52, paused_at: "2026-12-17T09:00:00Z",
  state: "continued", scope: "run", key: "", paused_because: "the run reached its budget of $0.50",
  decided_by: { sub: "u2", name: "Second Admin", email: "second@example.com", team: "SecOps" }, decided_at: "2026-12-17T10:00:00Z", raised_to: 1.25, reason: "Needs one more scan",
};
const periodHold = { ...runHold, id: "bh-2", run: "run-b", scope: "use_case", key: "sast", decided_at: "2026-12-17T11:00:00Z", raised_to: 40, reason: "Release week" };
const stoppedByEngine = { id: "bh-3", run: "run-c", agent: "triage", measure: "cost_usd", limit: 2, used: 2.1, paused_at: "2026-12-16T08:00:00Z", state: "stopped", scope: "deployment", key: "", paused_because: "", decided_at: "2026-12-16T09:00:00Z" };

const ready = <T,>(data: T): Resource<T> => ({ status: "ready", data, error: null, refreshing: false, reload() {} });
const failed = (text: string, status = 403): Resource<never> => ({ status: "error", data: undefined, error: { text, status } as ApiError, refreshing: false, reload() {} });
const loading: Resource<never> = { status: "loading", data: undefined, error: null, refreshing: false, reload() {} };

describe("reading decided holds", () => {
  it("reads each field the service sends, and leaves what it omits not recorded", () => {
    const [c] = decidedHoldsOf({ holds: [runHold] });
    expect(c).toMatchObject({ id: "bh-1", run: "run-a", agent: "Pentest agent", state: "continued", raised_to: 1.25, by: "Second Admin", byTeam: "SecOps", at: "2026-12-17T10:00:00Z", reason: "Needs one more scan" });
    const [s] = decidedHoldsOf({ holds: [stoppedByEngine] });
    expect(s).toMatchObject({ agent: "triage", by: "", reason: "", raised_to: null });
  });

  it("a body without a holds list is a failed read, never none", () => {
    expect(() => decidedHoldsOf({})).toThrow(/without a holds list/);
    expect(() => decidedHoldsOf(null)).toThrow();
    expect(decidedHoldsOf({ holds: [] })).toEqual([]);
  });

  it("says the outcome and the new ceiling by the budget reached", () => {
    const [run, period, stopped] = [runHold, periodHold, stoppedByEngine].map((h) => decidedHoldsOf({ holds: [h] })[0]);
    expect(holdOutcome(run)).toEqual({ tone: "ok", label: "Continued", ceiling: "Budget raised to $1.25" });
    expect(holdOutcome(period).ceiling).toBe("May go on until $40.00 is spent in the period");
    expect(holdOutcome({ ...run, raised_to: null }).ceiling).toBe("New ceiling not recorded");
    expect(holdOutcome(stopped)).toEqual({ tone: "err", label: "Stopped", ceiling: "" });
    expect(holdSpent(run)).toBe("$0.52 of $0.50 spent");
  });

  it("joins both states, latest decision first, and filters by window, kind and search", () => {
    const all = joinDecided(decidedHoldsOf({ holds: [runHold, periodHold] }), decidedHoldsOf({ holds: [stoppedByEngine] }));
    expect(all.map((h) => h.id)).toEqual(["bh-2", "bh-1", "bh-3"]);
    expect(decidedHoldsShown(all, Date.parse("2026-12-17T00:00:00Z"), "", "").map((h) => h.id)).toEqual(["bh-2", "bh-1"]);
    expect(decidedHoldsShown(all, 0, "budget_hold", "release").map((h) => h.id)).toEqual(["bh-2"]);
    expect(decidedHoldsShown(all, 0, "run_gate", "")).toEqual([]);
  });
});

describe("two reads shown as one", () => {
  const join = (a: DecidedHold[], b: DecidedHold[]) => joinDecided(a, b);
  it("has data only when both reads succeeded", () => {
    expect(bothReads(ready(decidedHoldsOf({ holds: [runHold] })), ready([] as DecidedHold[]), join).data?.map((h) => h.id)).toEqual(["bh-1"]);
    expect(bothReads(ready([] as DecidedHold[]), ready([] as DecidedHold[]), join)).toMatchObject({ status: "ready", data: [] });
    expect(bothReads(ready([] as DecidedHold[]), loading, join)).toMatchObject({ status: "loading", data: undefined });
  });
  it("either read failing is the failure, with no data", () => {
    const r = bothReads(ready(decidedHoldsOf({ holds: [runHold] })), failed("you may not view budget holds"), join);
    expect(r).toMatchObject({ status: "error", data: undefined });
    expect(r.error?.text).toBe("you may not view budget holds");
    expect(bothReads(failed("down", 503), ready([] as DecidedHold[]), join).status).toBe("error");
  });
});

describe("the Answered view's decided holds", () => {
  beforeEach(() => reads.clear());
  const view = () => html(createElement(DecidedHolds, { from: 0, kind: "", q: "" }));

  it("lists continued and stopped holds", () => {
    reads.set(HOLDS_CONTINUED_PATH, ready({ holds: [runHold, periodHold] }));
    reads.set(HOLDS_STOPPED_PATH, ready({ holds: [stoppedByEngine] }));
    const t = textOf(view());
    expect(t).toContain("Budget holds decided");
    expect(t).toContain("Continued");
    expect(t).toContain("Budget raised to $1.25");
    expect(t).toContain("Stopped");
    expect(t).toContain("Second Admin");
    expect(t).toContain("Needs one more scan");
    expect(t).not.toContain("No budget hold was decided");
  });

  it("says none only after both reads returned none", () => {
    reads.set(HOLDS_CONTINUED_PATH, ready({ holds: [] }));
    reads.set(HOLDS_STOPPED_PATH, ready({ holds: [] }));
    expect(textOf(view())).toContain("No budget hold was decided yet");
  });

  it("a failed or forbidden read shows its failure, never none", () => {
    reads.set(HOLDS_CONTINUED_PATH, ready({ holds: [] }));
    reads.set(HOLDS_STOPPED_PATH, failed("GET /api/budget/holds answered 403: you need the view permission"));
    const m = view();
    expect(m).toContain('data-state="error"');
    expect(textOf(m)).toContain("you need the view permission");
    expect(textOf(m)).not.toContain("No budget hold was decided");
  });

  it("a row's modal says the outcome, who decided, when and why", () => {
    const t = textOf(html(createElement(DecidedHoldDialog, { hold: decidedHoldsOf({ holds: [runHold] })[0], onClose() {} })));
    expect(t).toContain("Budget raised to $1.25");
    expect(t).toContain("Second Admin · SecOps");
    expect(t).toContain("Needs one more scan");
    const s = textOf(html(createElement(DecidedHoldDialog, { hold: decidedHoldsOf({ holds: [stoppedByEngine] })[0], onClose() {} })));
    expect(s).toMatch(/Decided by\s*not recorded/);
  });
});
