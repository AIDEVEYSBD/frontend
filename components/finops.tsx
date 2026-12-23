"use client";
import { bucketName, readersZone, stamp } from "@/lib/when";
import { RowOf } from "@/components/block-boundary";
import { OwnOnlyLine } from "./own-only";
import { ownOnlyOf } from "@/lib/own-only";
import { getJson } from "@/lib/api/shell";
import { appName, useNames } from "@/lib/names";
import { Failure } from "./pending";

import Link from "next/link";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Button, Mono, Status, TableScroll } from "./ui";
import { PageHeader } from "./section";
import { CAT } from "./charts";
import { usePageFacts } from "./assistant";
import { DrillLink, DrillModal, DrillTable } from "./drill";
import { Pick } from "./select";
import { hueFor } from "@/lib/hue";
import { WINDOWS, WindowPick, type Win } from "./window-pick";
import { testAppsOf, useTests } from "@/lib/test-apps";
import { TestAppsSwitch } from "./test-apps";
import { emptyLine, fmtUsd, saveModelSettings, writeFailure, type ModelSettingsSaved, type SentForApproval } from "@/lib/api/security-ui";
import { SentForApprovalLine } from "./security/sent-for-approval";
import { ToolSpendButton } from "./security/tool-spend";

/**
 * Costs: what model calls cost, from the cost recorded with every call.
 *
 * Every figure is the service's (`GET /api/finops?window=`, agentfactory/
 * budgets/): the recorded model calls of runs, of the model gateway and of
 * the service on its own account (`source` "service"), cut
 * by model, agent, step, application, person and team over the page window,
 * as a series, and checked run by run against the runs' own costs. A call
 * on a model with no price set has a cost of null; it is counted apart as
 * "no price set" and never added as $0. The records themselves (`calls`,
 * `runs`) are only listed here, behind a figure, never summed again.
 *
 * Cost planning (`GET /api/finops/planning`) prices each step's recorded
 * tokens on every other offered, priced model; whether a smaller model could
 * do a step's work is not built, and the page says so in the service's words.
 * Nothing on this page stops a call: each app's own limit is on its page.
 * Step routes are model settings (`POST /api/config`).
 */

/* ═══════════════════ shapes (mirror /api/finops) ═══════════════════ */

type Rec = Record<string, unknown>;

interface Offered { id: string; label: string; class?: string; price_in: number | null; price_out: number | null; provider?: string; cleared_for?: string[]; fallbacks?: string[] }
interface Config { models: Offered[]; default_model: string; class_defaults: Partial<Record<"small" | "medium" | "large", string>>; node_routes: Record<string, string> }
/** The model a step's calls go to now, the endpoint and the rule; or why none could be chosen. */
interface Effective { model?: string; endpoint?: string; rule?: string; error?: string }
interface NodeSpec { id: string; harness: string; model: string; model_class: string; purpose: string; effective: Effective | null }
interface AgentSpec { id: string; name: string; deployed: boolean; nodes: NodeSpec[] }
interface RunOwner { sub: string; name: string; email?: string; team?: string }
interface Run { id: string; system: string; state: string; at: string; ms: number; cost: number | null; tokens: { in: number; out: number }; modelCalls: number; use_case: string; owner: RunOwner | null }
/**
 * One recorded call: a run's journal entry (`source: run`), a gateway
 * completion (`source: gateway`, no run or step), or a call the service made
 * on its own account (`source: service`: the Ask assistant, a knowledge
 * answer, a re-ranking search, an evaluation's judge; `purpose` says which,
 * and `run` names the run it was made for, when it was).
 */
interface Call { source: "run" | "gateway" | "service"; ref: string; run: string; system: string; application: string; at: string; node: string; model: string; in: number; out: number; ms: number; cost: number | null; unpriced: boolean; purpose?: string }
/** What a group of calls cost (budgets/spend.py `figures`): `cost_usd` null when it has calls and none was priced. */
interface Figures { calls: number; tokens_in: number; tokens_out: number; cost_usd: number | null; priced_calls: number; unpriced_calls: number; unpriced_models: string[]; /** Without the shadow runs, as on every other page. */ runs: number; shadow_runs?: number }
interface Point { at: string; calls: number; cost_usd: number | null; unpriced_calls: number }
interface Reconciled { runs: number; agree: number; cost_unknown: number; differ: { run: string; recorded_usd: number | null; calls_usd: number | null; unpriced_calls: number }[] }
interface NotIncluded { what: string; why: string }
interface Spend {
  window: Win;
  since: string | null;
  until: string;
  totals: Figures;
  /** What the test apps left out of every figure came to. */
  test_app_spend?: Figures;
  by_source: (Figures & { source: "run" | "gateway" | "service" })[];
  by_model: (Figures & { model: string; label: string; offered: boolean })[];
  by_agent: (Figures & { agent: string })[];
  by_step: (Figures & { agent: string; node: string })[];
  by_application: (Figures & { application: string })[];
  by_person: (Figures & { sub: string; name: string; email: string })[];
  by_team: (Figures & { team: string; label: string })[];
  /** Every call under the workload it was made for; `workload` null for Saros's own calls made for none (api/catalogue.md "Wave 2: costs"). Absent from a service that does not split spend this way. */
  by_workload?: (Figures & { kind: "agent" | "application" | null; workload: string | null; label: string })[];
  /** Every call under its workload's business unit; `business_unit` null for "no business unit". Absent from a service that does not split spend this way. */
  by_business_unit?: (Figures & { business_unit: string | null; label: string })[];
  series: { bucket: "hour" | "day"; points: Point[] };
  runs: Reconciled;
}
interface Data { scoped?: unknown; own_only?: unknown; now: string; config: Config; agents: AgentSpec[]; agentsBasis: string; runs: Run[]; calls: Call[]; spend: Spend; costBasis: string; not_built: string[]; not_included: NotIncluded[] }
interface PlanStep extends Figures { agent: string; node: string; models: string[]; elsewhere: { model: string; label: string; cost_usd: number; difference_usd: number | null; cleared?: boolean | null; why?: string }[] }
/** Whether a part of the plan answers, and why (budgets/planning.py COULD_TAKE_IT). */
interface PlanPart { built: boolean; why: string }
/**
 * GET /api/finops/planning as served at I2 (budgets/planning.py): `could_take_it` says, per part, whether a cheaper model is
 * named: never for a native step (`steps`), from benchmarks for a workload (`workloads`, each row's own `could_take_it`).
 */
export interface Planning { steps: PlanStep[]; unpriced_models: string[]; could_take_it: { steps: PlanPart; workloads: PlanPart }; basis: string }

const planPart = (x: unknown): PlanPart | null => {
  const o = x && typeof x === "object" ? (x as Record<string, unknown>) : null;
  return o && typeof o.built === "boolean" && typeof o.why === "string" ? { built: o.built, why: o.why } : null;
};

/**
 * The planning answer, or the sentence saying what it lacks. The steps list and the two parts of `could_take_it` are read as
 * served; an answer in the old `{built, why}` shape alone is refused rather than read as "no part answers" (W3-security-ui-28).
 */
export function planningOf(body: unknown): Planning | string {
  const o = body && typeof body === "object" ? (body as Record<string, unknown>) : null;
  if (!o || !Array.isArray(o.steps)) return "GET /api/finops/planning answered without its list of steps";
  const c = o.could_take_it && typeof o.could_take_it === "object" ? (o.could_take_it as Record<string, unknown>) : {};
  const steps = planPart(c.steps);
  const workloads = planPart(c.workloads);
  if (!steps || !workloads) return "GET /api/finops/planning answered without what it can say for steps and for workloads (could_take_it)";
  const unpriced = Array.isArray(o.unpriced_models) ? o.unpriced_models.filter((m): m is string => typeof m === "string") : [];
  return { steps: o.steps as PlanStep[], unpriced_models: unpriced, could_take_it: { steps, workloads }, basis: typeof o.basis === "string" ? o.basis : "" };
}

/* ═══════════════════ formatting ═══════════════════ */

/** Whether the answer is cut to the principal's scope (`scoped`, contracts/16 §6, additive): null while the service does not say. */
export const scopedOf = (d: { scoped?: unknown }): boolean | null => (typeof d.scoped === "boolean" ? d.scoped : null);

/** The Models and routing page (components/security/catalogue.tsx), reached from Costs' routing card. */
export const CATALOGUE_PAGE = "/finops/catalogue";

export { fmtUsd };
/** A group's cost: its priced sum, or "no price set" when it has calls and none was priced. */
const groupCost = (f: Pick<Figures, "cost_usd" | "calls">) => (f.cost_usd === null ? (f.calls ? "no price set" : "$0.00") : fmtUsd(f.cost_usd));
const fmtTokens = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : String(Math.round(n)));
const fmtMs = (ms: number) => (ms < 1000 ? `${Math.round(ms)}ms` : ms < 60_000 ? `${(ms / 1000).toFixed(1)}s` : `${(ms / 60_000).toFixed(1)}m`);
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;
const when = (iso: string | null) => stamp(iso);
const ago = (iso: string, now: number) => {
  const s = Math.max(0, (now - new Date(iso).getTime()) / 1000);
  if (s < 60) return `${Math.round(s)}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86_400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86_400)}d ago`;
};
const unpricedNote = (f: Figures) => (f.unpriced_calls ? `${plural(f.unpriced_calls, "call")} with no price set` : "");

/** Whether a set of groups adds up to the window's totals: calls, unpriced calls and priced spend (to the millionth of a dollar per call). */
function addsUp(rows: Figures[], totals: Figures): { ok: boolean; cost: number; calls: number; unpriced: number } {
  const cost = rows.reduce((s, r) => s + (r.cost_usd ?? 0), 0);
  const calls = rows.reduce((s, r) => s + r.calls, 0);
  const unpriced = rows.reduce((s, r) => s + r.unpriced_calls, 0);
  const ok = calls === totals.calls && unpriced === totals.unpriced_calls && Math.abs(cost - (totals.cost_usd ?? 0)) <= 1e-6 * Math.max(1, totals.calls);
  return { ok, cost, calls, unpriced };
}

/** A read through shell's layer (shared with an identical read in flight). A refusal, a 501 or a proxy's page is its ApiError; an empty body or a 2xx carrying an error is a failed read too, never an answer to draw. */
async function read<T>(path: string): Promise<T> {
  const d = await getJson<T | null>(path);
  if (!d || typeof d !== "object" || (d as Rec).error) throw new Error(typeof (d as Rec | null)?.error === "string" ? String((d as Rec).error) : `GET ${path.split("?")[0]} answered with no record.`);
  return d;
}

/** The KPI band: spend, calls with no price set (the service's count, never 0 while unpriced calls exist), calls, tokens and the run check. */
export function SpendBand({ s, callsIn, onDrill }: { s: Spend; callsIn: Call[]; onDrill: (o: Open) => void }) {
  const setDrill = onDrill;
  const gatewayCalls = s.by_source.find((x) => x.source === "gateway")?.calls ?? 0;
  const runCalls = s.by_source.find((x) => x.source === "run")?.calls ?? 0;
  const serviceCalls = s.by_source.find((x) => x.source === "service")?.calls ?? 0;
  return (
    <section className="flex flex-col overflow-hidden rounded-lg border border-line bg-surface elev-1">
      <div data-hue="green" className="flex min-h-9 flex-wrap items-center gap-2 border-b border-line bg-raise/55 px-3 py-1.5">
        <span className="text-[12px] font-semibold">Spend · {s.window}</span>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5">
        <Kpi label="Spend" value={groupCost(s.totals)} sub={`${plural(s.totals.priced_calls, "priced call")}${s.since ? ` since ${when(s.since)}` : ""}`} 
          onOpen={() => setDrill({ kind: "calls", title: `Model calls · ${s.window}`, subtitle: "Every recorded call, newest first.", rows: [...callsIn].reverse() })} />
        <Kpi label="No price set" value={s.totals.unpriced_calls.toLocaleString("en-GB")} sub={s.totals.unpriced_calls ? `${s.totals.unpriced_calls === 1 ? "call" : "calls"} on ${s.totals.unpriced_models.join(", ")}` : "every call was priced"} tone={s.totals.unpriced_calls ? "warn" : undefined}
          onOpen={() => setDrill({ kind: "calls", title: "Calls with no price set", subtitle: "Setting a price later does not price them.", rows: callsIn.filter((c) => c.unpriced).reverse() })} />
        <Kpi label="Model calls" value={s.totals.calls.toLocaleString("en-GB")} sub={`${plural(runCalls, "run call")} · ${plural(gatewayCalls, "gateway call")} · ${plural(serviceCalls, "service call")}`}
          onOpen={() => setDrill({ kind: "calls", title: `Model calls · ${s.window}`, rows: [...callsIn].reverse() })} />
        <Kpi label="Tokens" value={fmtTokens(s.totals.tokens_in + s.totals.tokens_out)} sub={`${fmtTokens(s.totals.tokens_in)} in · ${fmtTokens(s.totals.tokens_out)} out`}
          onOpen={() => setDrill({ kind: "calls", title: "Calls by tokens", rows: [...callsIn].sort((a, b) => b.in + b.out - (a.in + a.out)) })} />
        <Kpi label="Runs checked" value={`${s.runs.agree} of ${s.runs.runs}`} sub={s.runs.differ.length ? `${plural(s.runs.differ.length, "run")} whose calls do not add up` : "each run's calls add up to its cost"} tone={s.runs.differ.length ? "err" : undefined}
          onOpen={() => setDrill({ kind: "check" })} />
      </div>
    </section>
  );
}

/* ═══════════════════ the page ═══════════════════ */

type Drill = { kind: "calls"; title: string; subtitle?: string; rows: Call[] } | { kind: "runs"; title: string; subtitle?: string; rows: Run[] };
/** What is open over the page: a list behind a figure, or a tile drawn from the page's live figures. */
type Open = Drill | { kind: "check" };

export function FinOps() {
  return (
    <Suspense>
      <Costs />
    </Suspense>
  );
}

function Costs() {
  const asked = useSearchParams()?.get("window");
  const [win, setWin] = useState<Win>(WINDOWS.find((w) => w.id === asked)?.id ?? "30d");
  const [tests, setTests] = useTests();
  const [data, setData] = useState<{ win: Win; tests: boolean; d: Data } | null>(null);
  const [error, setError] = useState("");
  const [plan, setPlan] = useState<{ win: Win; tests: boolean; p: Planning } | null>(null);
  const [planError, setPlanError] = useState("");
  const [drill, setDrill] = useState<Open | null>(null);
  const [folds, setFolds] = useState<Record<string, boolean>>({});

  const load = useCallback((w: Win) => {
    const cut = `window=${w}${tests ? "&tests=true" : ""}`;
    read<Data>(`/api/finops?${cut}&tz=${encodeURIComponent(readersZone())}`)
      .then((d) => {
        if (!d.spend || !d.config) throw new Error("the answer of GET /api/finops carries no spend or model settings");
        setData({ win: w, tests, d });
        setError("");
      })
      .catch((e: Error) => setError(e.message));
    read<unknown>(`/api/finops/planning?${cut}`)
      .then((body) => {
        const p = planningOf(body);
        if (typeof p === "string") throw new Error(p);
        setPlan({ win: w, tests, p });
        setPlanError("");
      })
      .catch((e: Error) => setPlanError(e.message));
  }, [tests]);
  useEffect(() => { load(win); }, [load, win]);

  const d = data?.d ?? null;
  const current = data?.win === win && data.tests === tests;
  const s = d?.spend ?? null;
  // A principal scoped to some workloads gets only their calls (contracts/16 §6): an empty list then reads "None you can see".
  const held = ownOnlyOf(d?.own_only);
  const scoped = d ? (held ? true : scopedOf(d)) : null;
  const now = d ? new Date(d.now).getTime() : 0;
  const since = s?.since ? new Date(s.since).getTime() : 0;
  /** The records in the window the figures were cut over: for the lists behind a figure. */
  const callsIn = useMemo(() => (d ? d.calls.filter((c) => new Date(c.at).getTime() >= since) : []), [d, since]);
  const runsIn = useMemo(() => (d ? d.runs.filter((r) => new Date(r.at).getTime() >= since) : []), [d, since]);
  const agentsById = useMemo(() => new Map((d?.agents ?? []).map((a) => [a.id, a])), [d]);
  useNames();
  const name = (agent: string) => appName(agent, agentsById.get(agent)?.name);
  const toggleFold = (id: string) => setFolds((f) => ({ ...f, [id]: !f[id] }));

  usePageFacts(
    s && d
      ? {
          window: s.window,
          spendUSD: s.totals.cost_usd,
          modelCalls: s.totals.calls,
          callsWithNoPriceSet: s.totals.unpriced_calls,
          runsChecked: s.runs,
          notBuilt: d.not_built,
        }
      : null,
  );

  return (
    <div className="min-h-full" data-hue="green">
      <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-5 px-5 py-7">
        <PageHeader
          title="Costs"
          action={
            <span className="flex flex-wrap items-center gap-2">
              <ToolSpendButton />
              <span className="text-[11px] text-faint">{d && !current ? "Reading this window…" : "Window"}</span>
              <WindowPick value={win} onChange={setWin} />
            </span>
          }
        >
          What model calls cost, by model, workload, business unit, step, person and team.
        </PageHeader>

        {error && <Failure what="The costs could not be read" message={error} />}

        {d && s && (
          <>
            {held && <OwnOnlyLine own={held} />}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <TestAppsSwitch apps={testAppsOf(d)} on={tests} onChange={setTests} />
              {!tests && Boolean(s.test_app_spend?.calls) && (
                <span className="text-[11.5px] text-faint" data-test-app-spend>
                  Left out: {groupCost(s.test_app_spend!)} over {plural(s.test_app_spend!.calls, "model call")}. Their own limits count them.
                </span>
              )}
            </div>
            {/* ── KPI band ── */}
            <SpendBand s={s} callsIn={callsIn} onDrill={setDrill} />

            {/* ── over time + by model ── */}
            <div className="grid grid-cols-1 gap-5 xl:grid-cols-[1.2fr_1fr]">
              <Section id="time" title="Spend over time" caption={`Priced spend ${s.series.bucket === "hour" ? "each hour" : "each day"}; click a bar for its calls.`} folded={folds.time} onToggle={() => toggleFold("time")}>
                <Series spend={s} calls={callsIn} onDrill={setDrill} />
              </Section>

              <Section id="models" title="Spend by model" caption="Every call by the model that answered it." folded={folds.models} onToggle={() => toggleFold("models")}>
                <TableScroll stack className="af-list">
                  <table className="w-full border-collapse text-[11.5px]">
                    <thead>
                      <tr className="border-b border-line text-left text-[10.5px] text-faint">
                        {["Model", "Price per M, in · out", "Calls", "Tokens", "No price set", "Cost"].map((h, i) => (
                          // Headers wrap so the six columns fit the half-width card; the figures below stay on one line.
                          <th key={h} className={`px-3 py-2 align-bottom font-medium ${i >= 2 ? "text-right" : ""}`}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {s.by_model.map((m) => {
                        const o = d.config.models.find((x) => x.id === m.model);
                        return (
                          <tr key={m.model} onClick={() => setDrill({ kind: "calls", title: m.model, subtitle: `Calls answered by ${m.model} in the window.`, rows: callsIn.filter((c) => c.model === m.model).reverse() })} className="cursor-pointer border-b border-line last:border-0 hover:bg-raise/40">
                            <td data-label="" className="px-3 py-2 font-mono text-[11px] font-medium whitespace-nowrap">{m.model}</td>
                            <td className="px-3 py-2 whitespace-nowrap text-dim">{!m.offered ? "not offered now" : o && o.price_in !== null && o.price_out !== null ? `$${o.price_in} · $${o.price_out}` : <span className="text-warn">no price set</span>}</td>
                            <td className="tnum px-3 py-2 text-right">{m.calls}</td>
                            <td className="tnum px-3 py-2 text-right whitespace-nowrap text-dim">{fmtTokens(m.tokens_in)} / {fmtTokens(m.tokens_out)}</td>
                            <td className={`tnum px-3 py-2 text-right ${m.unpriced_calls ? "text-warn" : "text-ghost"}`}>{m.unpriced_calls}</td>
                            <td className="tnum px-3 py-2 text-right font-medium whitespace-nowrap">{groupCost(m)}</td>
                          </tr>
                        );
                      })}
                      {!s.by_model.length && <tr><td colSpan={6} className="px-3 py-5 text-center text-faint">{emptyLine(scoped, "No model call was recorded in this window.")}</td></tr>}
                    </tbody>
                  </table>
                </TableScroll>
                <AddsUp rows={s.by_model} totals={s.totals} />
              </Section>
            </div>

            {/* ── by person + by team ── */}
            <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
              <Section id="people" title="Spend by person" caption="Click for the runs they started." folded={folds.people} onToggle={() => toggleFold("people")}>
                <Groups
                  rows={s.by_person.map((p) => ({ key: p.sub, label: p.name, f: p }))}
                  totals={s.totals}
                  empty={emptyLine(scoped, "No model call was recorded in this window.")}
                  onPick={(key, label) => setDrill({ kind: "runs", title: label, subtitle: "Runs this person started in the window.", rows: runsIn.filter((r) => (key ? r.owner?.sub === key : !r.owner)) })}
                />
              </Section>
              <Section id="teams" title="Spend by team" caption="Click for the team's runs." folded={folds.teams} onToggle={() => toggleFold("teams")}>
                <Groups
                  rows={s.by_team.map((t) => ({ key: t.team, label: t.label, f: t }))}
                  totals={s.totals}
                  empty={emptyLine(scoped, "No model call was recorded in this window.")}
                  onPick={(key, label) => setDrill({ kind: "runs", title: label, subtitle: "Runs of this team in the window.", rows: runsIn.filter((r) => (r.owner?.team ?? "") === key) })}
                />
              </Section>
            </div>

            {/* ── by workload + by business unit ── */}
            <WorkloadSpend s={s} scoped={scoped} folds={folds} onToggle={toggleFold} />

            {/* ── by agent + by application ── */}
            <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
              <Section id="agents" title="Spend by agent" caption="Run calls by agent; click for its runs." folded={folds.agents} onToggle={() => toggleFold("agents")}>
                <Groups
                  rows={s.by_agent.map((a) => ({ key: a.agent, label: name(a.agent), f: a }))}
                  empty={emptyLine(scoped, "No run made a model call in this window.")}
                  onPick={(key, label) => setDrill({ kind: "runs", title: label, subtitle: "Runs of this agent in the window.", rows: runsIn.filter((r) => r.system === key) })}
                />
              </Section>
              <Section id="applications" title="Spend by application" caption="Gateway calls by registered application; click for the application." folded={folds.applications} onToggle={() => toggleFold("applications")}>
                <Groups
                  rows={s.by_application.map((a) => ({ key: a.application, label: a.application, f: a }))}
                  empty={emptyLine(scoped, "No gateway call in this window.")}
                  href={(key) => `/applications/${encodeURIComponent(key)}`}
                />
              </Section>
            </div>
            <TogetherLine s={s} />

            {/* ── by step ── */}
            <Section id="steps" title="Spend by step" caption="Each agent step that made model calls; click for its calls." folded={folds.steps} onToggle={() => toggleFold("steps")}>
              <TableScroll stack className="af-list">
                <table className="w-full border-collapse text-[11.5px]">
                  <thead>
                    <tr className="border-b border-line text-left text-[10.5px] text-faint">
                      {["Agent › step", "Calls", "Runs", "Tokens in / out", "No price set", "Cost"].map((h, i) => (
                        <th key={h} className={`px-3 py-2 font-medium whitespace-nowrap ${i >= 1 ? "text-right" : ""}`}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {s.by_step.map((p) => (
                      <tr key={`${p.agent}/${p.node}`} onClick={() => setDrill({ kind: "calls", title: `${name(p.agent)} › ${p.node}`, rows: callsIn.filter((c) => c.source === "run" && c.system === p.agent && c.node === p.node).reverse() })} className="cursor-pointer border-b border-line last:border-0 hover:bg-raise/40">
                        <td data-label="" className="px-3 py-2 sm:whitespace-nowrap"><span className="text-dim">{name(p.agent)}</span> <span className="text-faint">›</span> <span className="font-mono text-[11px] font-medium text-fg">{p.node}</span></td>
                        <td className="tnum px-3 py-2 text-right">{p.calls}</td>
                        <td className="tnum px-3 py-2 text-right text-dim" title={runsWords(p).slice(3)}>{p.runs}{p.shadow_runs ? <span className="text-faint"> + {p.shadow_runs} shadow</span> : null}</td>
                        <td className="tnum px-3 py-2 text-right whitespace-nowrap text-dim">{fmtTokens(p.tokens_in)} / {fmtTokens(p.tokens_out)}</td>
                        <td className={`tnum px-3 py-2 text-right ${p.unpriced_calls ? "text-warn" : "text-ghost"}`}>{p.unpriced_calls}</td>
                        <td className="tnum px-3 py-2 text-right font-medium">{groupCost(p)}</td>
                      </tr>
                    ))}
                    {!s.by_step.length && <tr><td colSpan={6} className="px-3 py-5 text-center text-faint">{emptyLine(scoped, "No step made a model call in this window.")}</td></tr>}
                  </tbody>
                </table>
              </TableScroll>
            </Section>

            {/* ── cost planning ── */}
            <Section id="planning" title="Cost planning" caption="Each step's tokens priced on other models; not a measured cost." folded={folds.planning} onToggle={() => toggleFold("planning")}>
              <PlanningView plan={plan?.win === win && plan.tests === tests ? plan.p : null} error={planError} name={name} />
            </Section>

            {/* ── runs checked ── */}
            <Section id="check" title="Runs checked against their calls" caption="Whether each run's recorded calls add up to its recorded cost." folded={folds.check} onToggle={() => toggleFold("check")}>
              <RunsCheck runs={s.runs} />
            </Section>

            {/* ── routing ── */}
            <Section id="routing" title="Model routing" caption="Where each step's calls go now, and by which rule." folded={folds.routing} onToggle={() => toggleFold("routing")}>
              <Routing agents={d.agents} config={d.config} bySteps={s.by_step} window={s.window} onSaved={() => load(win)} />
            </Section>
          </>
        )}
        {!d && !error && <p className="text-[12px] text-faint">Reading the costs…</p>}
      </div>

      {(drill?.kind === "calls" || drill?.kind === "runs") && <DrillView drill={drill} now={now} name={name} onClose={() => setDrill(null)} />}
      {drill?.kind === "check" && s && (
        <DrillModal title="Runs checked against their calls" subtitle="Whether each run's recorded calls add up to its recorded cost." size="lg" onClose={() => setDrill(null)}>
          <RunsCheck runs={s.runs} />
        </DrillModal>
      )}
    </div>
  );
}

/* ═══════════════════ pieces ═══════════════════ */

function Section({ id, title, caption, meta, children, folded = false, onToggle }: { id: string; title: string; caption: string; meta?: React.ReactNode; children: React.ReactNode; folded?: boolean; onToggle?: () => void }) {
  return (
    <section id={id} className="flex scroll-mt-4 flex-col overflow-hidden rounded-lg border border-line bg-surface elev-1">
      <div data-hue={hueFor(title)} className={`flex w-full items-start gap-3 bg-raise/55 px-4 py-2.5 text-left ${folded ? "" : "border-b border-line"}`}>
        <button type="button" onClick={onToggle} aria-expanded={!folded} aria-controls={`${id}-body`} className="focusable flex min-w-0 grow items-start gap-3 text-left">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={`mt-0.5 shrink-0 text-faint transition-transform ${folded ? "-rotate-90" : ""}`}>
            <path d="M6 9l6 6 6-6" />
          </svg>
          <span className="flex min-w-0 grow flex-col gap-0.5">
            <span className="flex items-center gap-2 text-[15px] font-semibold tracking-[-0.005em]">{title}</span>
            {!folded && <span className="max-w-[110ch] text-[11px] leading-[1.55] text-faint">{caption}</span>}
          </span>
        </button>
        <span className="flex shrink-0 items-center gap-2 pt-0.5">{meta}<span className="text-[10.5px] text-ghost">{folded ? "show" : ""}</span></span>
      </div>
      <div id={`${id}-body`} hidden={folded}>
        {children}
      </div>
    </section>
  );
}

function Kpi({ label, value, sub, tone, onOpen }: { label: string; value: string; sub: string; tone?: "ok" | "warn" | "err"; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="focusable -mr-px -mb-px flex cursor-pointer flex-col gap-1 border-r border-b border-line px-3 py-2.5 text-left transition-colors hover:bg-raise/50">
      {/* The figure stays plain; a tone is a dot beside the label. The sub-line wraps to a second line rather than lose a figure or a date. */}
      <span className="flex min-w-0 items-center gap-1.5 text-[10.5px] text-faint">
        {tone && <span aria-hidden className="size-1.5 shrink-0 rounded-full" style={{ background: `var(--color-${tone})` }} />}
        <span className="truncate">{label}</span>
      </span>
      <span className="tnum text-[22px] leading-none font-semibold tracking-[-0.02em] text-fg">{value}</span>
      <span className="line-clamp-2 text-[10px] leading-[1.35] break-words text-ghost" title={sub}>{sub}</span>
    </button>
  );
}

/** Whether a card's rows add up to the window's totals, said under the card. */
function AddsUp({ rows, totals }: { rows: Figures[]; totals: Figures }) {
  if (!rows.length) return null;
  const a = addsUp(rows, totals);
  return (
    <p className={`border-t border-line px-3 py-2 text-[10.5px] leading-[1.5] ${a.ok ? "text-faint" : "text-err"}`}>
      {a.ok ? "Adds up: " : "Does not add up: "}
      {fmtUsd(a.cost)} over {plural(a.calls - a.unpriced, "priced call")}, {a.unpriced} with no price set{a.ok ? "" : `; total ${groupCost(totals)} over ${plural(totals.calls - totals.unpriced_calls, "priced call")}, ${totals.unpriced_calls} with no price set`}
    </p>
  );
}

function AddsUpLine({ label, rows, totals }: { label: string; rows: Figures[]; totals: Figures }) {
  if (!totals.calls) return null;
  const a = addsUp(rows, totals);
  return (
    <p className={`-mt-3 px-1 text-[10.5px] leading-[1.5] ${a.ok ? "text-faint" : "text-err"}`}>
      {label} {a.ok ? "add up" : "do not add up"}: {fmtUsd(a.cost)} over {plural(a.calls - a.unpriced, "priced call")}, {a.unpriced} with no price set
      {a.ok ? "" : `; total ${groupCost(totals)} over ${plural(totals.calls - totals.unpriced_calls, "priced call")}, ${totals.unpriced_calls} with no price set`}
    </p>
  );
}

/** The two lists above, and the calls Saros made for no workload (the assistant's, say): in the totals, in neither list. */
export function TogetherLine({ s }: { s: Pick<Spend, "by_agent" | "by_application" | "by_workload" | "totals"> }) {
  const own = (s.by_workload ?? []).filter((w) => !w.kind);
  return <AddsUpLine label={own.length ? `Agents, applications and Saros's own calls (${groupCost(own[0])}) together` : "Agents and applications together"} rows={[...s.by_agent, ...s.by_application, ...own]} totals={s.totals} />;
}

/** What a split the service does not answer says: never an empty "none". */
export const notSplit = (by: string) => `This service does not split spend by ${by}.`;

/**
 * Spend by workload and by business unit (G-catalogue-16, REQ-364): each list covers every call in the window, so each
 * is checked against the totals. A service that answers neither list says so in the section; it is never read as none.
 */
export function WorkloadSpend({ s, scoped, folds = {}, onToggle = () => {} }: { s: Spend; scoped: boolean | null; folds?: Record<string, boolean>; onToggle?: (id: string) => void }) {
  useNames();
  const empty = emptyLine(scoped, "No model call was recorded in this window.");
  const notServed = (by: string) => <p className="px-4 py-6 text-center text-[12px] text-faint">{notSplit(by)}</p>;
  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
      <Section id="workloads" title="Spend by workload" caption="Every call under the agent or application it was made for." folded={folds.workloads} onToggle={() => onToggle("workloads")}>
        {s.by_workload ? (
          <Groups
            rows={s.by_workload.map((w) => ({ key: `${w.kind ?? ""}:${w.workload ?? ""}`, label: w.kind ? `${appName(w.workload ?? "", w.label)} · ${w.kind}` : w.label, f: w }))}
            totals={s.totals}
            empty={empty}
          />
        ) : (
          notServed("workload")
        )}
      </Section>
      <Section id="units" title="Spend by business unit" caption="Every call under its workload's business unit." folded={folds.units} onToggle={() => onToggle("units")}>
        {s.by_business_unit ? (
          <Groups rows={s.by_business_unit.map((u) => ({ key: u.business_unit ?? "", label: u.label, f: u }))} totals={s.totals} empty={empty} />
        ) : (
          notServed("business unit")
        )}
      </Section>
    </div>
  );
}

/** A ranked list of groups: the bar is the priced spend; calls with no price set are named on the row, never drawn as $0. */
function Groups({ rows, totals, empty, onPick, href }: { rows: { key: string; label: string; f: Figures }[]; totals?: Figures; empty: string; onPick?: (key: string, label: string) => void; href?: (key: string) => string }) {
  if (!rows.length) return <p className="px-4 py-6 text-center text-[12px] text-faint">{empty}</p>;
  return (
    <>
      <div className="af-list flex flex-col px-3 py-1">
        {rows.map((r) => (
<RowOf key={r.key} what="This row" draw={() => {
          const max = Math.max(...rows.map((x) => x.f.cost_usd ?? 0));
          const width = max > 0 ? ((r.f.cost_usd ?? 0) / max) * 100 : 0;
          const body = (
            <>
              <span className="truncate text-[12px] text-mist max-sm:col-span-2" title={r.label}>{r.label}</span>
              <span className="flex h-3.5 items-center">{width > 0 && <span className="h-full rounded-[2px]" style={{ width: `${width}%`, background: CAT[0] }} />}</span>
              <span className="tnum text-right text-[11px] text-dim sm:whitespace-nowrap">
                {groupCost(r.f)} · {plural(r.f.calls, "call")}
                {runsWords(r.f)}
                {r.f.unpriced_calls && r.f.cost_usd !== null ? <span className="text-warn"> · {r.f.unpriced_calls} no price set</span> : ""}
              </span>
            </>
          );
          // On a phone the name takes the first line, the bar and the figures the second.
          const cls = "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 border-b border-line py-2 last:border-0 sm:grid-cols-[minmax(96px,1fr)_1.4fr_auto]";
          if (href) return <DrillLink key={r.key || "none"} href={href(r.key)} className={`${cls} focusable -mx-1 rounded-sm px-1 hover:bg-raise/60`}>{body}</DrillLink>;
          return (
            <div key={r.key || "none"} role={onPick ? "button" : undefined} onClick={onPick ? () => onPick(r.key, r.label) : undefined} className={`${cls} ${onPick ? "focusable -mx-1 cursor-pointer rounded-sm px-1 hover:bg-raise/60" : ""}`}>
              {body}
            </div>
          );
        }} />
))}
      </div>
      {totals && <AddsUp rows={rows.map((r) => r.f)} totals={totals} />}
    </>
  );
}

/** " · 5 runs and 1 shadow run": a shadow run's calls were paid for, and no page counts it as a run. */
export function runsWords(f: Pick<Figures, "runs" | "shadow_runs">): string {
  const said = [f.runs ? plural(f.runs, "run") : "", f.shadow_runs ? plural(f.shadow_runs, "shadow run") : ""].filter(Boolean).join(" and ");
  return said && ` · ${said}`;
}

function Series({ spend, calls, onDrill }: { spend: Spend; calls: Call[]; onDrill: (d: Drill) => void }) {
  const hourly = spend.series.bucket === "hour";
  const points = spend.series.points;
  const label = (p: Point) => bucketName(p.at, hourly);
  const withUnpriced = points.filter((p) => p.unpriced_calls > 0);
  const priced = points.some((p) => (p.cost_usd ?? 0) > 0);
  const max = Math.max(0, ...points.map((p) => p.cost_usd ?? 0));
  const bucketCalls = (at: string) => {
    const t = new Date(at).getTime();
    const next = points[points.findIndex((p) => p.at === at) + 1];
    const end = next ? new Date(next.at).getTime() : Infinity; // a day may be 23 or 25 hours long
    return calls.filter((c) => {
      const x = new Date(c.at).getTime();
      return x >= t && x < end;
    });
  };
  // Three labels under the bars: the first bucket, the middle one and the last.
  const marks = new Set([0, Math.floor((points.length - 1) / 2), points.length - 1]);
  return (
    <div className="flex flex-col gap-2 p-3">
      {priced ? (
        <div className="flex flex-col gap-1">
          <div className="flex items-baseline justify-between text-[10px] text-faint">
            <span>Peak {fmtUsd(max)}</span>
            <span className="flex items-center gap-1.5">
              <span aria-hidden className="size-1.5 rounded-full bg-warn" />
              Calls with no price set
            </span>
          </div>
          <div className="flex h-[170px] items-end gap-px border-b border-line">
            {points.map((p) => (
              <button
                key={p.at}
                type="button"
                title={`${label(p)}: ${p.cost_usd === null ? (p.calls ? "no price set" : "no call") : fmtUsd(p.cost_usd)} over ${plural(p.calls, "call")}${p.unpriced_calls ? `, ${p.unpriced_calls} with no price set` : ""}`}
                onClick={() => p.calls && onDrill({ kind: "calls", title: label(p), rows: bucketCalls(p.at).reverse() })}
                className={`focusable flex h-full min-w-0 grow flex-col justify-end ${p.calls ? "cursor-pointer hover:bg-raise/60" : "cursor-default"}`}
              >
                {(p.cost_usd ?? 0) > 0 && <span className="block w-full rounded-t-[2px]" style={{ height: `${((p.cost_usd ?? 0) / max) * 100}%`, background: CAT[0] }} />}
              </button>
            ))}
          </div>
          <div className="flex gap-px">
            {points.map((p, i) => (
              <span key={p.at} className="relative h-4 min-w-0 grow">
                {p.unpriced_calls > 0 && <span className="absolute top-0 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full bg-warn" />}
                {marks.has(i) && <span className={`tnum absolute top-1 text-[10px] whitespace-nowrap text-faint ${i === 0 ? "left-0" : i === points.length - 1 ? "right-0" : "left-1/2 -translate-x-1/2"}`}>{label(p)}</span>}
              </span>
            ))}
          </div>
        </div>
      ) : (
        <p className="px-1 py-6 text-center text-[12px] text-faint">{points.some((p) => p.calls > 0) ? "No priced call in this window." : "No model call was recorded in this window."}</p>
      )}
      {withUnpriced.length > 0 && (
        <p className="px-1 text-[10.5px] leading-[1.5] text-warn">
          No price set: {withUnpriced.slice(0, 8).map((p) => `${label(p)} (${p.unpriced_calls})`).join(", ")}
          {withUnpriced.length > 8 ? `, and ${withUnpriced.length - 8} more ${hourly ? "hours" : "days"}` : ""}.
        </p>
      )}
    </div>
  );
}

function PlanningView({ plan, error, name }: { plan: Planning | null; error: string; name: (a: string) => string }) {
  if (error) return <p className="px-4 py-3"><Failure inline message={error} /></p>;
  if (!plan) return <p className="px-4 py-3 text-[12px] text-faint">Reading the cost plan…</p>;
  return (
    <div className="flex flex-col">
      <TableScroll stack stickyFirst className="af-list">
        <table className="w-full border-collapse text-[11.5px]">
          <thead>
            <tr className="border-b border-line text-left text-[10.5px] text-faint">
              <th className="px-3 py-2 font-medium">Agent › step</th>
              <th className="px-3 py-2 font-medium">Model used</th>
              <th className="px-3 py-2 text-right font-medium">Tokens in / out</th>
              <th className="px-3 py-2 text-right font-medium">Recorded cost</th>
              <th className="px-3 py-2 font-medium">The same tokens on each other offered, priced model</th>
            </tr>
          </thead>
          <tbody>
            {plan.steps.map((p) => (
<RowOf key={`${p.agent}/${p.node}`} what="This step" table draw={() => (
              <tr key={`${p.agent}/${p.node}`} className="border-b border-line align-top last:border-0">
                <td data-label="" className="px-3 py-2 sm:whitespace-nowrap"><span className="text-dim">{name(p.agent)}</span> <span className="text-faint">›</span> <span className="font-mono text-[11px] font-medium">{p.node}</span></td>
                <td className="px-3 py-2">
                  {p.models.map((m, i) => (
                    <span key={m} className="font-mono text-[10.5px] sm:whitespace-nowrap">
                      {m}
                      {i < p.models.length - 1 ? ", " : ""}
                    </span>
                  ))}
                </td>
                <td className="tnum px-3 py-2 text-right whitespace-nowrap text-dim">{fmtTokens(p.tokens_in)} / {fmtTokens(p.tokens_out)}</td>
                <td className="tnum px-3 py-2 text-right">
                  {groupCost(p)}
                  {p.unpriced_calls > 0 && p.cost_usd !== null && <span className="block text-[10px] text-warn">{unpricedNote(p)}</span>}
                </td>
                <td data-label="On other models" className="px-3 py-2">
                  {p.elsewhere.length ? (
                    <span className="flex flex-wrap gap-x-4 gap-y-1">
                      {p.elsewhere.map((e) => (
                        <span key={e.model} className="tnum sm:whitespace-nowrap">
                          <Mono className="text-[10.5px]">{e.model}</Mono> {fmtUsd(e.cost_usd)}
                          {e.cleared === false ? (
                            <span className="text-err"> (not cleared for this step&rsquo;s data)</span>
                          ) : (
                            e.difference_usd !== null && <span className={e.difference_usd < 0 ? "text-ok" : "text-faint"}> ({e.difference_usd < 0 ? "−" : "+"}{fmtUsd(Math.abs(e.difference_usd))})</span>
                          )}
                          {e.cleared === null && <span className="text-faint"> · clearance unknown</span>}
                        </span>
                      ))}
                    </span>
                  ) : (
                    <span className="text-faint">no other offered model has a price set</span>
                  )}
                </td>
              </tr>
            )} />
))}
            {!plan.steps.length && <tr><td colSpan={5} className="px-3 py-5 text-center text-faint">No step made a model call in this window.</td></tr>}
          </tbody>
        </table>
      </TableScroll>
      {plan.unpriced_models.length > 0 && (
        <div className="flex flex-col gap-1 border-t border-line px-3 py-2 text-[10.5px] leading-[1.5] text-faint">
          <span className="text-warn">No price set: {plan.unpriced_models.join(", ")}</span>
        </div>
      )}
    </div>
  );
}

/* ═══════════════════ runs checked ═══════════════════ */

/** Whether each run's recorded calls add up to its recorded cost: the section's body, and the "Runs checked" tile's modal. */
function RunsCheck({ runs }: { runs: Reconciled }) {
  return (
    <div className="flex flex-col gap-2 px-4 py-3 text-[12px] leading-[1.55]">
      <p className="text-dim">
        {plural(runs.runs, "run")} with calls in this window: <span className="text-ok">{runs.agree} agree</span>
        {runs.cost_unknown ? `, ${runs.cost_unknown} with no price set` : ""}
        {runs.differ.length ? <span className="text-err">; {plural(runs.differ.length, "run does", "runs do")} not add up</span> : ""}.
      </p>
      {runs.differ.length > 0 && (
        <TableScroll stack className="max-sm:[&_tbody>tr]:!px-0">
        <table className="w-full border-collapse text-[11.5px]">
          <thead>
            <tr className="border-b border-line text-left text-[10.5px] text-faint">
              <th className="py-1.5 pr-3 font-medium">Run</th>
              <th className="px-3 py-1.5 text-right font-medium">Recorded on the run</th>
              <th className="px-3 py-1.5 text-right font-medium">Its calls add up to</th>
              <th className="px-3 py-1.5 text-right font-medium">No price set</th>
            </tr>
          </thead>
          <tbody>
            {runs.differ.map((x) => (
              <tr key={x.run} className="border-b border-line last:border-0">
                <td data-label="" className="py-1.5 pr-3 whitespace-nowrap"><span title={x.run}><DrillLink href={`/runs?id=${encodeURIComponent(x.run)}`} className="font-mono text-[11px] underline decoration-line-strong">{x.run}</DrillLink></span></td>
                <td className="tnum px-3 py-1.5 text-right">{x.recorded_usd === null ? "none" : fmtUsd(x.recorded_usd)}</td>
                <td className="tnum px-3 py-1.5 text-right">{x.calls_usd === null ? "none" : fmtUsd(x.calls_usd)}</td>
                <td className="tnum px-3 py-1.5 text-right">{x.unpriced_calls}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </TableScroll>
      )}
    </div>
  );
}

/* ═══════════════════ routing ═══════════════════ */

/** What a routes save did: applied ("Routes saved", or the routes the service left out), or sent for approval (202: nothing applied). */
export function routesOutcome(saved: ModelSettingsSaved): { said: { tone: "ok" | "warn"; text: string } | null; sent: SentForApproval | null } {
  if (saved.sent) return { said: null, sent: saved.sent };
  const d = saved.applied;
  const dropped = (d.dropped && typeof d.dropped === "object" ? (d.dropped as Rec).node_routes : null) as Record<string, string> | null;
  return {
    said: dropped && Object.keys(dropped).length ? { tone: "warn", text: `Saved, except: ${Object.entries(dropped).map(([k, why]) => `${k} (${why})`).join("; ")}.` } : { tone: "ok", text: "Routes saved: each applies from the step's next call." },
    sent: null,
  };
}

/** The steps the routes card takes with a save's outcome, passed in so the branch is tested as the card runs it. */
export interface RoutesSteps {
  setRoutes: (routes: Record<string, string>) => void;
  setSent: (sent: SentForApproval) => void;
  setSaid: (said: { tone: "ok" | "warn"; text: string } | null) => void;
  onSaved: () => void;
}

/** Sent for approval: the picks go back to the routes in force (`stored`), so no step reads as routed while it waits. Applied: the line and a re-read. */
export function applyRoutesOutcome(out: ReturnType<typeof routesOutcome>, stored: Record<string, string>, to: RoutesSteps): void {
  if (out.sent) {
    to.setRoutes(stored);
    to.setSent(out.sent);
    return;
  }
  to.setSaid(out.said);
  to.onSaved();
}

function Routing({ agents, config, bySteps, window, onSaved }: { agents: AgentSpec[]; config: Config; bySteps: Spend["by_step"]; window: Win; onSaved: () => void }) {
  const [routes, setRoutes] = useState<Record<string, string>>(config.node_routes ?? {});
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ tone: "ok" | "err" | "warn"; text: string } | null>(null);
  const [sent, setSent] = useState<SentForApproval | null>(null);
  // Compared entry by entry, sorted: the stored routes come back in no particular key order.
  const sorted = (r: Record<string, string>) => JSON.stringify(Object.entries(r).sort(([a], [b]) => a.localeCompare(b)));
  const dirty = sorted(routes) !== sorted(config.node_routes ?? {});

  const rows = agents.flatMap((a) => a.nodes.filter((n) => n.effective !== null).map((n) => ({ key: `${a.id}/${n.id}`, agent: a, node: n, f: bySteps.find((x) => x.agent === a.id && x.node === n.id) })));
  const options = [{ value: "", label: "no route" }, ...config.models.map((m) => ({ value: m.id, label: m.label || m.id }))];
  const setRoute = (key: string, model: string) =>
    setRoutes((r) => {
      const next = { ...r };
      if (model) next[key] = model;
      else delete next[key];
      return next;
    });

  const save = async () => {
    setBusy(true);
    setSaid(null);
    setSent(null);
    try {
      applyRoutesOutcome(routesOutcome(await saveModelSettings({ node_routes: routes })), config.node_routes ?? {}, { setRoutes, setSent, setSaid, onSaved });
    } catch (e) {
      setSaid({ tone: "err", text: writeFailure(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2">
        {sent && <SentForApprovalLine sent={sent} what="The route change" />}
        {said && <span className={`text-[11.5px] ${said.tone === "ok" ? "text-ok" : said.tone === "warn" ? "text-warn" : "text-err"}`}>{said.tone === "err" ? `Not saved. ${said.text}` : said.text}</span>}
        <span className="grow" />
        {dirty && (
          <Button size="sm" variant="solid" tone="neutral" onClick={() => setRoutes(config.node_routes ?? {})}>
            Discard
          </Button>
        )}
        <Button size="sm" variant="solid" tone="ink" permission="configure" loading={busy} disabled={!dirty} title={dirty ? undefined : "Change a route first"} onClick={save}>
          Save routes
        </Button>
      </div>
      <TableScroll stack stickyFirst className="af-list">
        <table className="w-full border-collapse text-[11.5px]">
          <thead>
            <tr className="border-b border-line text-left text-[10.5px] text-faint">
              {["Agent › step", "The step names", "Its calls go to now", "Route", `Calls · ${window}`, `Cost · ${window}`].map((h, i) => (
                <th key={h} className={`px-3 py-2 font-medium whitespace-nowrap ${i >= 4 ? "text-right" : ""}`}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
<RowOf key={r.key} what="This route" table draw={() => {
              const changed = (routes[r.key] ?? "") !== (config.node_routes?.[r.key] ?? "");
              return (
                <tr key={r.key} className={`border-b border-line align-top last:border-0 ${routes[r.key] ? "bg-ok/5" : ""}`}>
                  <td data-label="" className="px-3 py-1.5 sm:whitespace-nowrap"><span className="text-dim">{r.agent.name}</span> <span className="text-faint">›</span> <span className="font-mono text-[11px] font-medium">{r.node.id}</span></td>
                  <td className="px-3 py-1.5 text-[10.5px] text-faint">{r.node.model ? `model ${r.node.model}` : r.node.model_class ? `the ${r.node.model_class} tier` : "nothing: the deployment default"}</td>
                  <td className="px-3 py-1.5">
                    {r.node.effective?.error ? (
                      <span className="text-[11px] text-err">{r.node.effective.error}</span>
                    ) : (
                      <span className="flex flex-col">
                        <Mono className="text-[10.5px]">{r.node.effective?.model}</Mono>
                        <span className="text-[10px] text-faint">{changed ? "changes when the routes are saved" : r.node.effective?.rule}</span>
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-1.5"><div className="w-full sm:w-56"><Pick value={routes[r.key] ?? ""} onChange={(v) => setRoute(r.key, v)} options={options} aria-label={`Route ${r.key}`} /></div></td>
                  <td className="tnum px-3 py-1.5 text-right text-dim">{r.f?.calls ?? 0}</td>
                  <td className="tnum px-3 py-1.5 text-right">{r.f ? groupCost(r.f) : "$0.00"}</td>
                </tr>
              );
            }} />
))}
            {!rows.length && <tr><td colSpan={6} className="px-3 py-5 text-center text-faint">No agent has a step that calls a model.</td></tr>}
          </tbody>
        </table>
      </TableScroll>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-line px-3 py-2 text-[10.5px] text-faint">
        <span>Deployment default: <Mono>{config.default_model || "none"}</Mono></span>
        {(["small", "medium", "large"] as const).map((c) => (
          <span key={c}>{c} tier: <Mono>{config.class_defaults?.[c] || "no default"}</Mono></span>
        ))}
        <span className="grow" />
        <Link href={CATALOGUE_PAGE} className="underline max-sm:inline-flex max-sm:min-h-8 max-sm:items-center">Models and routing</Link>
        <Link href="/configuration?tab=models" className="underline max-sm:inline-flex max-sm:min-h-8 max-sm:items-center">Models</Link>
      </div>
    </div>
  );
}

/* ═══════════════════ drill-downs ═══════════════════ */

function DrillView({ drill, now, name, onClose }: { drill: Drill; now: number; name: (a: string) => string; onClose: () => void }) {
  const cost = (c: number | null, unpriced: boolean) => (c !== null ? fmtUsd(c) : unpriced ? "no price set" : "none");
  if (drill.kind === "calls") {
    return (
      <DrillModal title={drill.title} subtitle={<>{drill.subtitle}{drill.rows.length > 500 ? ` · the first 500 of ${drill.rows.length.toLocaleString("en-GB")} are listed below` : ""}</>} count={drill.rows.length} onClose={onClose}>
        <DrillTable
          columns={[
            { label: "When", cell: (c: Call) => <span className="whitespace-nowrap text-dim">{ago(c.at, now)}</span> },
            {
              label: "Where",
              cell: (c: Call) =>
                c.source === "run" ? (
                  <span className="flex flex-col">
                    <span><span className="text-dim">{name(c.system)}</span> › <span className="font-mono text-[10.5px]">{c.node}</span></span>
                    <DrillLink href={`/runs?id=${encodeURIComponent(c.run)}`} className="font-mono text-[10px] text-faint underline decoration-line-strong">{c.run}</DrillLink>
                  </span>
                ) : c.source === "service" ? (
                  <span className="flex flex-col">
                    <span className="text-dim">the service&rsquo;s own call{c.purpose ? `: ${c.purpose}` : ""}</span>
                    {c.run ? (
                      <DrillLink href={`/runs?id=${encodeURIComponent(c.run)}`} className="font-mono text-[10px] text-faint underline decoration-line-strong">for {c.run}</DrillLink>
                    ) : (
                      <span className="text-[10px] text-faint">made for no run</span>
                    )}
                  </span>
                ) : (
                  <span className="flex flex-col">
                    <DrillLink href={`/applications/${encodeURIComponent(c.application)}`} className="underline decoration-line-strong">{c.application}</DrillLink>
                    <span className="text-[10px] text-faint">through the gateway</span>
                  </span>
                ),
            },
            { label: "Model", cell: (c: Call) => <Mono className="text-[10.5px] sm:whitespace-nowrap">{c.model}</Mono> },
            { label: "In / out", cell: (c: Call) => <span className="sm:whitespace-nowrap">{fmtTokens(c.in)} / {fmtTokens(c.out)}</span>, right: true },
            { label: "Latency", cell: (c: Call) => fmtMs(c.ms), right: true },
            { label: "Cost", cell: (c: Call) => <span className={c.unpriced ? "text-warn" : ""}>{cost(c.cost, c.unpriced)}</span>, right: true },
          ]}
          rows={drill.rows.slice(0, 500)}
          stack
          keyOf={(c) => c.ref}
          empty="No recorded call matches."
        />
      </DrillModal>
    );
  }
  return (
    <DrillModal title={drill.title} subtitle={<>{drill.subtitle}{drill.rows.length > 500 ? ` · the first 500 of ${drill.rows.length.toLocaleString("en-GB")} are listed below` : ""}</>} count={drill.rows.length} onClose={onClose}>
      <DrillTable
        columns={[
          { label: "When", cell: (r: Run) => <span className="whitespace-nowrap text-dim">{ago(r.at, now)}</span> },
          { label: "Run", cell: (r: Run) => <span title={r.id}><DrillLink href={`/runs?id=${encodeURIComponent(r.id)}`} className="font-mono text-[10.5px] [overflow-wrap:anywhere] underline decoration-line-strong">{r.id}</DrillLink></span> },
          { label: "Agent", cell: (r: Run) => name(r.system) },
          { label: "Started by", cell: (r: Run) => <span className="text-dim">{r.owner ? `${r.owner.name}${r.owner.team ? ` · ${r.owner.team}` : ""}` : "not recorded"}</span> },
          { label: "State", cell: (r: Run) => <Status tone={r.state === "done" ? "ok" : r.state === "failed" || r.state === "killed" ? "err" : r.state === "suspended" ? "warn" : "neutral"}>{r.state}</Status> },
          { label: "Calls", cell: (r: Run) => String(r.modelCalls), right: true },
          { label: "Tokens", cell: (r: Run) => fmtTokens(r.tokens.in + r.tokens.out), right: true },
          { label: "Cost", cell: (r: Run) => (r.cost !== null ? fmtUsd(r.cost) : r.modelCalls ? <span className="text-warn">no price set</span> : "$0.00"), right: true },
        ]}
        rows={drill.rows.slice(0, 500)}
        stack
        keyOf={(r) => r.id}
        empty="No run matches."
      />
    </DrillModal>
  );
}

