import type { FindingsSummary } from "@/lib/api/pending";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push() {}, replace() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

import { totalsOf } from "@/components/apps/list-figures";
import { usedLine } from "@/components/budget-holds-parts";
import { RunLink, noRunWords } from "@/components/finding-marks";
import { askedBy, serviceItems } from "@/components/inbox/model";
import { firstCallLine } from "@/components/onboarding/status";
import { CostBody, FindingRows } from "@/components/connect/records";
import { callsText } from "@/components/connect/subagents";
import { resultTotals } from "@/components/dashboards-data";
import { lastRunCell } from "@/components/onboarding/register";
import { WorkloadCard, unseenIn } from "@/components/outcomes";
import { filedByWords } from "@/components/run-findings";
import { metricsOf } from "@/lib/api/l4";
import { fleetStateOf } from "@/lib/api/l5";
import { blastOf, depNodeOf } from "@/lib/api/l7";
import { rowOf } from "@/lib/api/onboarding";
import { limitsOf, toolUsageOf, toolUsageWords } from "@/lib/api/security-ui";
import { blastCountsLine } from "@/lib/dependencies";
import { FINDINGS_HIDDEN, RUNS_HIDDEN, seesSome } from "@/lib/runs-hidden";
import { lastRunOf } from "@/lib/use-case-cards";
import { holdLine, holdOf } from "@/lib/workload-ceremony";

/** What the service answers an Operator about an app whose runs they can't see (`runs_hidden`): the console says so, never 0 and never "none". */
const text = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const spent = { calls: 0, tokens_in: 0, tokens_out: 0, cost_usd: 0, unpriced_calls: 0, tokens_unknown_calls: 0 };

const ENTRY = { workload: "a", name: "A", test_app: false, use_cases: [], runs: null, runs_hidden: true, reported: true, findings: 2, verdicts: {}, by_severity: { high: 2 }, by_status: { open: 2 } } as FindingsSummary["workloads"][number];

describe("an app whose runs the reader can't see", () => {
  it("says so in place of its cost, and that only their own runs count where they have some", () => {
    const none = { window: "30d" as const, totals: { ...spent, runs: 0 }, by_model: [], by_person: [], series: { bucket: "day" as const, points: [] } };
    expect(text(renderToStaticMarkup(<CostBody costs={{ ...none, runs_hidden: true }} />))).toContain("You can't see its runs, so its cost is not shown.");
    expect(text(renderToStaticMarkup(<CostBody costs={none} />))).toContain("No model call in this period.");
    const some = text(renderToStaticMarkup(<CostBody costs={{ ...none, totals: { ...spent, calls: 2, cost_usd: 0.1, runs: 1 }, runs_hidden: true }} />));
    expect(some).toContain("Only your own runs are counted.");
  });

  it("says so in place of its last run, on the register and on a use-case card", () => {
    const row = { id: "a", kind: "agent", last_run: null, runs_hidden: true };
    expect(lastRunCell(rowOf(row))).toBe(RUNS_HIDDEN);
    expect(lastRunCell(rowOf({ ...row, runs_hidden: undefined }))).toBe("no run yet");
    expect(lastRunOf(row)).toEqual({ kind: "hidden" });
  });

  it("does not say it has no run in flight", () => {
    const state = fleetStateOf({ paused: {}, lockdown: {}, live: { mine: 0 }, runs_hidden: true });
    expect(holdLine(holdOf(state, "theirs"))).toBe(`Not paused or draining. ${RUNS_HIDDEN}.`);
    expect(holdLine(holdOf(state, "mine"))).toBe("Not paused or draining. No run in flight.");
  });

  it("does not show what a limit has used as unknown", () => {
    const read = limitsOf({ items: [{ id: "l", standing: { used: null, amount: 5 }, runs_hidden: true }], in_policies: [{ workload_id: "a", used: null, amount: 5, runs_hidden: true }] })!;
    expect([read.items[0].runsHidden, read.policies[0].runsHidden]).toEqual([true, true]);
    expect(toolUsageWords(toolUsageOf({ workload: "a", usage: [{ budget: {}, used: null, limit: 5, counted: false }], runs_hidden: true })!.usage[0])).toBe(RUNS_HIDDEN);
  });

  it("does not count its calls, runs or subagents as none", () => {
    expect(depNodeOf({ id: "agent:a", count: 0, health: null, runs_hidden: true }).runsHidden).toBe(true);
    const blast = blastOf({ node: { id: "agent:a" }, agents: [], runs_in_flight: [], applications: [], counts: {}, runs_hidden: true });
    expect(blastCountsLine(blast)).toContain("no run in flight you can see");
    expect(metricsOf({ completions: null, cost: null, runs_hidden: true }).runsHidden).toBe(true);
    expect(callsText({ name: "x", model_calls: null as never, tool_calls: null as never, refused: null as never, last_seen: null, runs_hidden: true })).toBe(RUNS_HIDDEN);
  });

  it("still shows its findings, and does not call one filed without a run", () => {
    expect(filedByWords({ run: "", runs_hidden: true, subagent: "triage" })).toBe("By triage");
    expect(filedByWords({ run: "" })).toBe("Filed outside a run");
    const card = text(renderToStaticMarkup(<WorkloadCard entry={ENTRY} win="7d" partial />));
    expect(card).toContain(RUNS_HIDDEN);
    expect(card).not.toMatch(/\b0 runs\b/);
    const summary = { window: "7d", workloads: [ENTRY], totals: { apps: 1, runs: null, runs_hidden: true, findings: 2, by_severity: { high: 2 }, by_status: { open: 2 } }, runs_hidden: true, seen_whole: [] } as unknown as FindingsSummary;
    expect(resultTotals(summary)).toMatchObject({ runs: null, hidden: true, findings: 2 });
  });

  it("says why an app's findings are not shown, never 0 of them", () => {
    const none = { ...ENTRY, reported: false, findings: 0, by_severity: {}, by_status: {} };
    const of = (partial: boolean) => text(renderToStaticMarkup(<WorkloadCard entry={none} win="7d" partial={partial} />));
    expect(of(true)).toContain("None you can see");
    expect(of(true)).not.toMatch(/Not reported|\b0\b/);
    expect(of(false)).toContain("Not reported by the app");
    const part = { runs_hidden: true, seen_whole: ["mine"] } as unknown as FindingsSummary;
    expect([unseenIn(part, "a"), unseenIn(part, "mine"), unseenIn({} as FindingsSummary, "a")]).toEqual([true, false, false]);
    const rows = (hidden: boolean) => text(renderToStaticMarkup(<FindingRows findings={[]} narrowed={false} hidden={hidden} onOpen={() => {}} />));
    expect([rows(true), rows(false)].map((x) => x.trim())).toEqual([FINDINGS_HIDDEN, "This app has filed no finding."]);
    expect(resultTotals({ window: "7d", workloads: [], totals: { apps: 0, runs: 0, findings: 0, by_severity: {}, by_status: {} }, runs_hidden: true, seen_whole: [] } as unknown as FindingsSummary)).toMatchObject({ findings: 0, hidden: true });
    expect([seesSome({ runs_hidden: true }), seesSome({}), seesSome(null)]).toEqual([true, false, false]);
  });

  it("says a finding's run is hidden, not that it was filed without one", () => {
    expect([noRunWords({ runs_hidden: true }), noRunWords({})]).toEqual(["a run you can't see", "filed without a run"]);
    expect(text(renderToStaticMarkup(<RunLink run={null} hidden />))).toContain("a run you can't see");
  });

  it("says so where whoever asked, or what a hold used, is left out of an approval", () => {
    const blank = { asked_by: null, runs_hidden: true };
    expect([askedBy(blank), askedBy({ asked_by: null }), askedBy({ asked_by: { name: "Asha" }, runs_hidden: true })]).toEqual([RUNS_HIDDEN, "not recorded", "Asha"]);
    expect(serviceItems([{ kind: "run_gate", id: "g", subject: { id: "r" }, asked_by: { sub: "", email: "", name: "" }, runs_hidden: true }])[0].runs_hidden).toBe(true);
    expect(usedLine({ measure: "cost_usd", used: null, limit: 5, runs_hidden: true })).toBe("You can't see its runs. The ceiling is $5.00.");
  });

  it("does not say its first call has not come", () => {
    expect([firstCallLine(null, true), firstCallLine(null)]).toEqual(["First call: you can't see its runs.", "First call: none yet."]);
  });

  it("leaves it out of the totals over the apps, and says so", () => {
    const chat = (activity: unknown, runsHidden?: boolean) => ({ kind: "chatbot", halves: {}, application: { source: "application", activity, runsHidden } }) as never;
    const seen = { completions: 1, cost: 0, unpriced: 0, controls_fired: 3 };
    expect(totalsOf([chat(null, true)]).fired).toMatchObject({ value: "Not shown", note: "without 1 whose runs you can't see" });
    expect(totalsOf([chat(seen), chat(null, true)]).fired).toMatchObject({ value: "3", partial: true });
    const none = { calls: 0, cost_usd: 0, unpriced_calls: 0, tokens_unknown_calls: 0 };
    expect(totalsOf([chat(null, true)], undefined, none).spend.value).toBe("Not shown");
    expect(totalsOf([chat(null, true)], undefined, { calls: 2, cost_usd: 1, unpriced_calls: 0, tokens_unknown_calls: 0 }).spend.note).toBe("2 model calls you can see");
    expect(totalsOf([chat(seen)], undefined, none).spend.value).not.toBe("Not shown");
  });
});
