import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { answer, buttonsOf, html, stubFetch, textOf } from "./harness";
import { CATALOGUE_PAGE, SpendBand, WorkloadSpend, fmtUsd, notSplit, planningOf, scopedOf } from "@/components/finops";
import { ToolPricesList, ToolSpendBody, ToolSpendButton, ToolUsageList, budgetWorkloads } from "@/components/security/tool-spend";
import { emptyLine, toolPricesOf, toolUsageOf } from "@/lib/api/security-ui";

/**
 * Costs (W-security-ui-13, W-16, W-43, verify-1 low on fmtUsd). Answers are shaped as I1's GET /api/finops answers (catalogue's
 * budgets/spend.py figures: cost_usd null when a group has calls and none was priced) and as tools' I1 budgets.listing() and
 * budgets.usage() answer. None was recorded from a running service.
 */

vi.mock("@/lib/use-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/use-session")>()),
  useSession: () => ({ session: { appRoles: ["auditor"], permissions: ["view"], email: "auditor@example.test", sub: "auditor" }, loaded: true, failure: null, can: (x: string) => x === "view", signOut: async () => {} }),
}));

afterEach(() => vi.unstubAllGlobals());

const figures = (over: Record<string, unknown> = {}) => ({ calls: 0, tokens_in: 0, tokens_out: 0, cost_usd: null, priced_calls: 0, unpriced_calls: 0, unpriced_models: [], runs: 0, ...over });

/** A 30-day window: 12 calls, 3 of them on a model with no price set; the 9 priced ones cost $0.0042. */
const spend = (totals: Record<string, unknown>) => ({
  window: "30d",
  since: "2026-11-10T00:00:00Z",
  until: "2026-12-10T00:00:00Z",
  totals: figures(totals),
  by_source: [{ ...figures(totals), source: "gateway" }],
  by_model: [],
  by_agent: [],
  by_step: [],
  by_application: [],
  by_person: [],
  by_team: [],
  series: { bucket: "day", points: [] },
  runs: { runs: 0, agree: 0, cost_unknown: 0, differ: [] },
});
const data = (s: ReturnType<typeof spend>) => ({ now: "2026-12-10T00:00:00Z", config: { models: [], default_model: "", class_defaults: {}, node_routes: {} }, agents: [], agentsBasis: "", runs: [], calls: [], budgetState: null, budgets: [], spend: s, costBasis: "", not_built: [], not_included: [] });

const band = (totals: Record<string, unknown>) => {
  const s = spend(totals);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return textOf(html(createElement(SpendBand, { s: s as any, d: data(s) as any, callsIn: [], onDrill: () => {} })));
};

describe("Costs: unpriced calls and unknown cost (W-security-ui-13)", () => {
  it("N calls with no price set is the service's count, never 0 while unpriced calls exist", () => {
    const text = band({ calls: 12, priced_calls: 9, unpriced_calls: 3, unpriced_models: ["model-x"], cost_usd: 0.0042 });
    expect(text).toContain("No price set 3 calls on model-x");
    expect(text).toContain("Spend $0.0042 9 priced calls");
  });

  it("a window whose calls are all unpriced shows no price set for the spend, never $0", () => {
    const text = band({ calls: 4, priced_calls: 0, unpriced_calls: 4, unpriced_models: ["model-x"], cost_usd: null });
    expect(text).toContain("Spend no price set");
    expect(text).not.toContain("Spend $0.00");
  });

  it("a window with no call says $0.00 and every call was priced", () => {
    expect(band({})).toContain("No price set 0 every call was priced");
  });
});

/**
 * Spend by workload and by business unit (W-security-ui-13, G-catalogue-16). The lists are shaped as catalogue's wave 2
 * budgets/costs.py views() builds them (api/catalogue.md "Wave 2: costs"): `by_workload` rows carry kind, workload and label
 * ("no workload" for Saros's own calls), `by_business_unit` rows carry business_unit and label ("no business unit"). Read
 * from the catalogue workspace's code, not recorded from a running service.
 */
describe("Costs: spend by workload and by business unit (W-security-ui-13)", () => {
  const totals = { calls: 12, priced_calls: 9, unpriced_calls: 3, unpriced_models: ["model-x"], cost_usd: 0.0042, runs: 2 };
  const split = () => ({
    ...spend(totals),
    by_workload: [
      { ...figures({ calls: 7, priced_calls: 7, cost_usd: 0.003, runs: 2 }), kind: "agent", workload: "sast-triage", label: "sast-triage" },
      { ...figures({ calls: 4, priced_calls: 1, unpriced_calls: 3, unpriced_models: ["model-x"], cost_usd: 0.0012 }), kind: "application", workload: "pentest-bot", label: "pentest-bot" },
      { ...figures({ calls: 1, priced_calls: 1, cost_usd: 0 }), kind: null, workload: null, label: "no workload" },
    ],
    by_business_unit: [
      { ...figures({ calls: 7, priced_calls: 7, cost_usd: 0.003, runs: 2 }), business_unit: "Process Automation", label: "Process Automation" },
      { ...figures({ calls: 5, priced_calls: 2, unpriced_calls: 3, unpriced_models: ["model-x"], cost_usd: 0.0012 }), business_unit: null, label: "no business unit" },
    ],
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const render = (s: unknown, scoped: boolean | null = false) => textOf(html(createElement(WorkloadSpend, { s: s as any, scoped })));

  it("shows each workload and business unit with its cost, the unpriced calls named on the row, and checks both against the totals", () => {
    const text = render(split());
    expect(text).toContain("Spend by workload");
    expect(text).toContain("sast-triage · agent $0.003 · 7 calls · 2 runs");
    expect(text).toContain("pentest-bot · application $0.0012 · 4 calls · 3 no price set");
    expect(text).toContain("no workload $0.00 · 1 call");
    expect(text).toContain("Spend by business unit");
    expect(text).toContain("Process Automation $0.003 · 7 calls");
    expect(text).toContain("no business unit $0.0012 · 5 calls · 3 no price set");
    expect(text.match(/Adds up: \$0\.0042 over 9 priced calls, 3 with no price set/g)).toHaveLength(2);
  });

  it("a business unit whose calls are all unpriced reads no price set, never $0", () => {
    const s = { ...split(), by_business_unit: [{ ...figures({ calls: 3, unpriced_calls: 3, unpriced_models: ["model-x"] }), business_unit: "Motion", label: "Motion" }] };
    const text = render(s);
    expect(text).toContain("Motion no price set · 3 calls");
    expect(text).not.toContain("Motion $0.00");
  });

  it("a service that answers neither list says it does not split spend that way, never an empty none", () => {
    const text = render(spend(totals));
    expect(text).toContain(notSplit("workload"));
    expect(text).toContain(notSplit("business unit"));
    expect(text).not.toContain("No model call was recorded");
  });

  it("an empty list is none, and None you can see for a scoped reader", () => {
    const s = { ...spend(totals), by_workload: [], by_business_unit: [] };
    expect(render(s).match(/No model call was recorded in this window\./g)).toHaveLength(2);
    expect(render(s, true).match(/None you can see\./g)).toHaveLength(2);
  });
});

describe("fmtUsd at the edges (verify-1 low)", () => {
  it("a positive amount too small for six places says so; a negative amount puts the sign before the dollar", () => {
    expect(fmtUsd(0.0000004)).toBe("under $0.000001");
    expect(fmtUsd(-0.5)).toBe("−$0.50");
    expect(fmtUsd(-1234.4)).toBe("−$1,234");
    expect(fmtUsd(0.000002)).toBe("$0.000002");
  });
});

describe("scoped cost lists (W-security-ui-16)", () => {
  it("an answer marked scoped turns an empty list into None you can see; unmarked or false keeps the plain line", () => {
    expect(emptyLine(scopedOf({ scoped: true }), "No gateway call in this window.")).toBe("None you can see.");
    expect(emptyLine(scopedOf({ scoped: false }), "No gateway call in this window.")).toBe("No gateway call in this window.");
    expect(emptyLine(scopedOf({}), "No gateway call in this window.")).toBe("No gateway call in this window.");
  });

  it("every empty list on the Costs page goes through the scoped line", () => {
    const src = readFileSync(join(__dirname, "..", "..", "components", "finops.tsx"), "utf8");
    const page = src.slice(src.indexOf("export function FinOps()"), src.indexOf("\nfunction ", src.indexOf("export function FinOps()")));
    expect(page).not.toMatch(/empty="[^"]+"/);
    expect(page.match(/emptyLine\(scoped, /g)?.length).toBe(6);
  });
});

describe("Costs links to Models and routing (W-security-ui-07)", () => {
  it("the routing card links to /finops/catalogue, so the page is reachable before shell's nav line", () => {
    const src = readFileSync(join(__dirname, "..", "..", "components", "finops.tsx"), "utf8");
    expect(CATALOGUE_PAGE).toBe("/finops/catalogue");
    expect(src).toContain("<Link href={CATALOGUE_PAGE}");
  });
});

/** tools' I1 budgets.listing(): one priced pattern, one budget for a workload and one for every workload. */
const LISTING = {
  budgets: [
    { id: "tb-1", workload: "sast", tool: "desk.*", metric: "cost_usd", window: "day", window_type: "rolling", amount: 2.5, action: "refuse", created_by: "admin", created_at: "2026-12-09T10:00:00Z" },
    { id: "tb-2", workload: "*", tool: "*", metric: "call_seconds", window: "run", window_type: "rolling", amount: 30, action: "refuse", created_by: "admin", created_at: "2026-12-09T10:00:00Z" },
  ],
  prices: [{ tool: "desk.*", usd_per_call: 0.002, set_by: "admin", set_at: "2026-12-09T10:00:00Z" }],
};
/** tools' I1 budgets.usage("sast"): the cost rule's window holds calls of unknown cost; the cap is never counted. */
const USAGE = {
  workload: "sast",
  usage: [
    { budget: LISTING.budgets[0], used: null, limit: 2.5, unknown: true, counted: true },
    { budget: LISTING.budgets[1], used: null, limit: 30, unknown: false, counted: false },
  ],
};

describe("tool prices and usage on Costs (W-security-ui-43)", () => {
  it("renders the recorded prices per call; a price the answer does not state is no price set, never $0", () => {
    const read = toolPricesOf(LISTING)!;
    expect(textOf(html(createElement(ToolPricesList, { prices: read.prices })))).toContain("desk.* $0.002 per call admin · 2026-12-09");
    const unstated = toolPricesOf({ budgets: [], prices: [{ tool: "desk.close_ticket", set_by: "admin" }] })!;
    expect(unstated.prices[0].usdPerCall).toBeNull();
    expect(textOf(html(createElement(ToolPricesList, { prices: unstated.prices })))).toContain("desk.close_ticket no price set");
    expect(budgetWorkloads(read.budgets)).toEqual(["sast"]);
  });

  it("renders a workload's usage: unknown spend reads unknown, a per-call cap reads not counted", () => {
    const read = toolUsageOf(USAGE)!;
    const text = textOf(html(createElement(ToolUsageList, { usage: read.usage, workload: read.workload })));
    expect(text).toContain("desk.* cost usd per day · refuse unknown: calls with no recorded cost");
    expect(text).toContain("* call seconds · refuse a cap on each call, not counted");
    expect(text).not.toMatch(/\b0 of 2\.5\b/);
  });

  it("an answer without the lists is not read as none", () => {
    expect(toolPricesOf({ budgets: [] })).toBeNull();
    expect(toolUsageOf({ workload: "sast" })).toBeNull();
  });

  it("Costs asks nothing for them until the button is pressed", () => {
    const asked = stubFetch(() => answer(200, LISTING));
    expect(textOf(html(createElement(ToolSpendButton)))).toBe("Tool prices and usage");
    expect(asked).toHaveLength(0);
  });
});

describe("Tool prices and usage is a read-only drill-down (W3-security-ui-08)", () => {
  it("its only field and button sit in a role=\"search\" region, and the body holds no other control (the modal adds only its close)", () => {
    stubFetch(() => answer(200, LISTING));
    const h = html(createElement(ToolSpendBody));
    const search = h.match(/<section\b[^>]*role="search"[^>]*>[\s\S]*?<\/section>/)?.[0] ?? "";
    expect(search).toContain('aria-label="Workload"');
    expect(buttonsOf(search).map((b) => b.text)).toEqual(["Read its usage"]);
    const outside = h.replace(search, "");
    expect(outside).not.toMatch(/<input\b|<textarea\b|<select\b/);
    expect(buttonsOf(outside)).toEqual([]);
  });

  it("the file reads two addresses with GET and writes nothing", () => {
    const src = readFileSync(join(__dirname, "..", "..", "components", "security", "tool-spend.tsx"), "utf8");
    expect(src).not.toMatch(/sendJson|method:\s*["'](POST|PUT|PATCH|DELETE)|fetch\(/);
    expect([...src.matchAll(/["'`](\/api\/[^"'`?$]+)/g)].map((m) => m[1]).sort()).toEqual(["/api/tool-budgets", "/api/tool-budgets/usage"]);
  });
});

describe("the Costs plan reads GET /api/finops/planning as the I2 service serves it (W3-security-ui-28)", () => {
  const recorded = JSON.parse(readFileSync(join(__dirname, "fixtures", "i2", "planning.json"), "utf8")) as { request: string; status: number; body: Record<string, unknown> };

  it("accepts could_take_it as {steps, workloads}, each part with whether it answers and why", () => {
    expect(recorded.status).toBe(200);
    const plan = planningOf(recorded.body);
    expect(typeof plan).not.toBe("string");
    const p = plan as Exclude<ReturnType<typeof planningOf>, string>;
    expect(p.could_take_it.steps.built).toBe(false);
    expect(p.could_take_it.workloads.built).toBe(true);
    expect(p.could_take_it.workloads.why).toMatch(/benchmark/);
    expect(p.unpriced_models).toEqual(recorded.body.unpriced_models);
  });

  it("an answer whose could_take_it is the old single {built, why} is said to lack the two parts, never read as not built", () => {
    const old = { ...recorded.body, could_take_it: { built: false, why: "not built" } };
    expect(planningOf(old)).toMatch(/could_take_it/);
  });

  it("no type in finops.tsx gives could_take_it the old {built, why} shape", () => {
    const src = readFileSync(join(__dirname, "..", "..", "components", "finops.tsx"), "utf8");
    expect(src).toMatch(/could_take_it: \{ steps: PlanPart; workloads: PlanPart \}/);
    expect(src).not.toMatch(/could_take_it\??:\s*\{\s*built/);
    expect(src).not.toMatch(/could_take_it\??:\s*PlanPart\b/);
  });
});
