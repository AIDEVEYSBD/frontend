"use client";
import { RowOf } from "@/components/block-boundary";
import { TraceExport, traceUnread } from "@/components/security/trace-export";
import { OwnOnlyLine } from "./own-only";
import { ownOnlyOf } from "@/lib/own-only";
import { Failure, AnswerFailure } from "./pending";
import { Named } from "./named";
import { displayIn, useNames } from "@/lib/names";
import { saidPlainly } from "@/lib/said-plainly";
import { stamp } from "@/lib/when";
import { ask, type Answer } from "@/lib/api/pending";

import { useAgentLinks } from "@/lib/use-agent-links";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { PageHeader } from "./section";
import Link from "next/link";
import { Button, Label, Mono, Status, Tag } from "./ui";
import { DrillButton, DrillLink, DrillModal, useDrill } from "./drill";
import { NewBenchmarkModal } from "./evals";
import { PeerDrill } from "./breakers";
import { Banner } from "./overlays";
import { useDismiss } from "./dismiss";
import { Sparkline } from "./data";
import { TriangleGlyph, bestOf, logScore, modelColours } from "./tradeoff";
import { Icon } from "./builder/icons";
import { SpanDetail, Waterfall, useTrace, type Span } from "./waterfall";
import { explainControl } from "@/lib/guardrails";
import { ControlRef, KILL_CONTROL } from "./control-ref";
import { hueFor } from "@/lib/hue";
import { usePageFacts } from "./assistant";
import { useMachineOrigin } from "@/lib/use-session";
import { ApproveDialog, useGates, type Gate } from "./approve";
import { soon } from "@/lib/soon";
import { WindowPick, nextWin, winMs, type Win } from "./window-pick";
import { estateShapeError } from "./security/estate-shape";
import { DownloadLink } from "./security/download-link";
import { Pick } from "./select";
import { Checkbox } from "./forms";
import { api, notBuiltDoorOf, notBuiltText, type RunRow as LedgerRow } from "@/lib/api/client";
import { queueOf, readQueue as readQueueSummary, type QueueSummary } from "@/lib/api/l2";
import { ApiError, getJson, sendJson } from "@/lib/api/shell";
import { WorkloadFiguresBody, WorkloadRows, roomWorkloadsOf, workloadDrillOptions } from "./security/room-workloads";
import { readBatchReadings, type BatchReading } from "@/lib/api/security-ui";
import { getLifecycle, STAGE_NAMES, type Lifecycle, type StageName } from "@/lib/api/l8";
import { STAGE_LABEL, spineOf } from "@/lib/lifecycle";
import { DeployDialog } from "./deploy-gate";
import { JOB_STATUS_META, countOf, jobLine } from "@/lib/queue";
import { productionRuns } from "@/lib/production";
import { partnerStatus, type PartnerPeer } from "@/lib/peers";
import { auditLine, inFlight, type RunRowL5 } from "@/lib/api/l5";
import { KillDialog } from "./kill-dialog";
import { StopForm, stopNotice, type StopScope } from "./stop-form";
import { ALREADY_STOPPING, killFailureText, killRefusalOf, killRun, killTooLateOf, pendingKillOf, stoppingTitle, type KillInfo } from "@/lib/api/l7";
import { alreadySummary, killSummary } from "@/lib/run-tree";
import { RunSourceTag } from "./run-source";
import { RunAgents } from "./run-agents";
import { JobsList } from "./jobs";
import { runSourceOf } from "@/lib/api/l6";
import { AttentionPanel } from "./attention";
import { shortReason } from "./overview-parts";
import { FleetBar, FleetPanel, LockdownBanner, LockdownSwitch, liveTotal, useAgentList, useFleetAndLockdown } from "./operate";
import { VersionHistory } from "./versions";
import { Deadline, ShapeTag, useNow } from "./gate-form";
import { escalationPath, servedAccess, historyOf, lastMoved, stepLine } from "@/lib/gates";
import { useSession } from "@/lib/use-session";
import { Allowed } from "./allowed";
import { mayStopOf, mayStopRun } from "@/lib/may-stop";
import { ShownOnly, everyWhileVisible, usePageVisible, useShownOrDialogOpen } from "@/components/security/visible-interval";
import { waits } from "@/components/inbox/waiting";

const PERIOD_DAYS = { day: 1, week: 7, month: 30 } as const;
const PERIOD_LABEL = { day: "day", week: "week", month: "month" } as const;

/**
 * The control plane: everything about the estate, live, and every figure
 * answerable. Click any KPI, agent, model, day or run and the drawer shows
 * the primary records behind it — a number you cannot drill into is a number
 * you have to take on faith, which is the opposite of this product.
 *
 * Nothing here is typed in: deployment stamps, run activity, token spend,
 * benchmark scores and liveness are computed from the registry, the run
 * journals, the eval record and the process table.
 */

/* ═══════════════════ shapes (mirror /api/control) ═══════════════════ */

interface RunRow {
  id: string;
  system: string;
  state: string;
  at: string;
  ms: number;
  entries: number;
  /** The run's own recorded cost: null once one of its calls was on a model with no price set. */
  cost: number | null;
  /** What the run's priced calls cost; null when it made calls and none of them was priced. */
  priced: number | null;
  /** Calls of the run on a model with no price set: counted apart, never as $0. */
  unpricedCalls: number;
  tokens: { in: number; out: number };
  models: string[];
  suspendedAt: string;
  denials: number;
  modelCalls: number;
  toolCalls: number;
  artifacts: number;
  artifactNames: string[];
  byModel: { model: string; in: number; out: number; cost: number | null; unpricedCalls: number }[];
  /** How the run was started: console, trigger, sub_run, api. */
  source?: string;
  /** A canary's shadow run: listed and marked, counted in none of the page's figures (the platform keeps it out of them too). */
  shadow?: boolean;
}

/**
 * An agent's benchmark: the newest finished evaluation of what production
 * runs, else of the agent. `incomplete` when a case could not run (`refused`)
 * or was not graded (`not_graded`): its score is not a measure, and it is
 * left out of a model's accuracy. `matches_deployed` is false when it scored
 * a version other than the one deployed.
 */
interface Benchmark {
  passed: number;
  total: number;
  at: string;
  digest: string;
  model: string;
  score?: number | null;
  threshold?: number | null;
  matches_deployed?: boolean | null;
  refused?: number;
  not_graded?: number;
  incomplete?: boolean;
}

/** A benchmark's caveats in a line: incomplete, or of another version; "" when it has none. */
function benchmarkCaveat(e: Benchmark): string {
  return [
    e.incomplete ? `incomplete: ${[e.refused ? `${e.refused} case${e.refused === 1 ? "" : "s"} could not run` : "", e.not_graded ? `${e.not_graded} not graded` : ""].filter(Boolean).join(", ") || "not every case was graded"}` : "",
    e.matches_deployed === false ? "of a version other than the one deployed" : "",
  ]
    .filter(Boolean)
    .join("; ");
}


/** A shadow run's mark in a run list. */
function ShadowMark({ run }: { run: { shadow?: boolean } }) {
  if (!run.shadow) return null;
  return (
    <span title="A canary's shadow run: the candidate version on a production run's input. Listed here, counted in no figure." className="inline-flex shrink-0">
      <Tag tone="neutral">shadow</Tag>
    </span>
  );
}

/** An agent's figures over one window, as the platform counted them. */
interface AgentWindow {
  runs: number;
  avgMs: number | null;
  cost: number | null;
  unpricedCalls: number;
  tokens: number;
  models: string[];
}

interface AgentRow {
  id: string;
  name: string;
  description: string;
  deployed_at: string | null;
  retired: boolean;
  nodes: number;
  active: number;
  pending: number;
  runsTotal: number;
  ticks: { id: string; state: string; at: string }[];
  /** The agent's benchmark (newest finished evaluation); an empty list when it has none. Null when the answer carries none, and `not_built.evals` then says why, in the platform's words. */
  evals: Benchmark[] | null;
  byWindow: Record<Win, AgentWindow>;
  /* The window's figures, laid on by `rewindow` from `byWindow`. */
  runs7d: number;
  avgMs7d: number | null;
  cost7d: number | null;
  unpriced7d: number;
  tokens7d: number;
  models: string[];
}

interface DayRow {
  day: string;
  runs: number;
  cost: number | null;
  unpricedCalls: number;
  denials: number;
  kills: number;
  avgMs: number | null;
  ids: string[];
}

interface ModelRow {
  model: string;
  tokens: number;
  in: number;
  out: number;
  cost: number | null;
  unpricedCalls: number;
  runs: number;
}

export interface Posture {
  /** Agents the posture was read from; null when the service could not count the estate's external workloads ("native agents only"). */
  agents: number | null;
  /** Attached agents and applications counted in the posture, when the service counts them (G-observability-24); absent: not stated. */
  attached?: number | null;
  applications?: number | null;
  /** True when the posture covers native agents only. */
  native_only?: boolean;
  grants: number | null;
  byRisk: Record<string, number | null>;
  sinks: number | null;
  gatedSinks: number | null;
  conditionalSinks: number | null;
  ungated: { agent: string; node: string; tool: string; risk: string; conditional: boolean }[];
  unregistered: { agent: string; node: string; tool: string }[];
  undeclared: { agent: string; node: string; tool: string }[];
  basis: string;
}

/** One window's figures, counted by the platform (the page never sums records itself). */
interface WindowFigures {
  totals: { runs: number; cost: number | null; unpricedCalls: number; tokens: number; denials: number; kills: number; avgMs: number | null; gatesAnswered: number };
  days: DayRow[];
  models: ModelRow[];
  latency: { p50: number; p95: number; p99: number; max: number; runs: number } | null;
}

interface ControlData {
  posture: Posture;
  /** The register's attached agents and applications (agentfactory/estate/room.py); read by `roomWorkloadsOf`. */
  workloads?: { id: string }[];
  /** The registry's peers. Null when the answer carries no list; `not_built.peers` then says why, in the platform's words. */
  peers: PartnerPeer[] | null;
  /** There when the reader is held to their own runs and apps (lib/own-only.ts reads it). */
  own_only?: unknown;
  finops: {
    /** Null: reading a cloud bill is not built (`not_built.billing` says so). */
    billing: null;
    budget: number | null;
    period: "day" | "week" | "month" | null;
    /** `spent` null when calls were made and none was priced; `remaining`, `exceeded` and `used` null when unpriced calls leave them unknown, and `unknown_why` says why. */
    budgetState: { since: string; spent: number | null; unpriced: number; remaining: number | null; exceeded: boolean | null; used: number | null; unknown_why?: string | null } | null;
    spend7d: number | null;
    unpriced7d: number;
  };
  ledger: { entries: number; runs: number; lastWrite: string | null };
  totals: {
    deployed: number;
    registered: number;
    active: number;
    pending: number;
    pausedAtBudget: number;
    runs7d: number;
    cost7d: number | null;
    unpriced7d: number;
    tokens7d: number;
    denials7d: number;
    kills7d: number;
    avgMs7d: number | null;
    gatesAnswered: number;
  };
  windows: Record<Win, WindowFigures>;
  agents: AgentRow[];
  /** In flight. `step`, `stuck` and `waitingOn` come from the run ledger (GET /api/runs), laid over by `withLive`. */
  live: { id: string; system: string; startedAt: string; stuck?: boolean; waitingOn?: string | null; step?: string; stepMs?: number; stepP95Ms?: number | null; source?: string; state?: string; kill?: KillInfo | null; /** Whether the kill address takes it from this person, as the service says. */ may_stop?: boolean }[];
  days: DayRow[];
  models: ModelRow[];
  latency: WindowFigures["latency"];
  runs: RunRow[];
  /** How many runs there are; `runs` holds the newest of them. */
  runsTotal: number;
  /** A canary's shadow runs on record: listed among `runs`, marked, and counted in no figure. */
  shadowTotal?: number;
  store: string;
  costBasis: string;
  /** What this platform does not have, each with why. */
  not_built: Record<string, string>;
  /** The window the figures are cut over. */
  window: Win;
  /** The clock the window was cut against. */
  now: number;
}


/**
 * Whether the run ledger (GET /api/runs) is read on this refresh. It only lays the runs in flight over the estate's own list
 * (`withLive`), so with an estate that says nothing runs and nothing waits at a gate there is nothing to lay: it is not asked
 * (W-security-ui-55). An SDK run its agent holds open at a gate is live in the ledger and counted under `pending` here, so a
 * waiting gate reads it too. No estate (not read, failed, or not built): read, as before.
 */
export function ledgerWanted(estate: { live?: unknown[]; totals?: { active?: number; pending?: number } } | null): boolean {
  if (!estate) return true;
  return (estate.live?.length ?? 0) > 0 || (estate.totals?.active ?? 0) > 0 || (estate.totals?.pending ?? 0) > 0;
}

/* ── windows: every time-shaped figure is the platform's own count for that window ── */

/** The estate read with one window's figures laid on. Field names keep their "7d" suffix —
    they are "the window" everywhere below, and the label says which. */
function rewindow(d: ControlData, now: number, w: Win): ControlData {
  const f = d.windows[w];
  return {
    ...d,
    agents: d.agents.map((a) => {
      const aw = a.byWindow[w];
      return { ...a, runs7d: aw.runs, avgMs7d: aw.avgMs, cost7d: aw.cost, unpriced7d: aw.unpricedCalls, tokens7d: aw.tokens, models: aw.models };
    }),
    days: f.days,
    models: f.models,
    latency: f.latency,
    finops: { ...d.finops, spend7d: f.totals.cost, unpriced7d: f.totals.unpricedCalls },
    totals: {
      ...d.totals,
      runs7d: f.totals.runs,
      cost7d: f.totals.cost,
      unpriced7d: f.totals.unpricedCalls,
      tokens7d: f.totals.tokens,
      denials7d: f.totals.denials,
      kills7d: f.totals.kills,
      avgMs7d: f.totals.avgMs,
      gatesAnswered: f.totals.gatesAnswered,
    },
    window: w,
    now,
  };
}

/** A run's cost as a list shows it: its own recorded cost, or, once a call had no price, what the priced calls came to and how many had none. */
const runCost = (r: { cost: number | null; priced: number | null; unpricedCalls: number }) =>
  r.cost !== null ? fmtCost(r.cost) : `${r.priced !== null ? `${fmtCost(r.priced)} priced, ` : ""}${r.unpricedCalls} with no price`;

/** "3 calls with no price", for a figure that leaves such calls out. */
const unpricedLine = (n: number) => (n ? `${n} call${n === 1 ? "" : "s"} with no price` : "");

/** The backend's view of what is in flight (GET /api/runs, the `live` flag), laid over the estate read. Null leaves the read as it came. */
export function withLive(d: ControlData, rows: LedgerRow[] | null): ControlData {
  if (rows === null) return d;
  const live = (rows as RunRowL5[]).map((r) => ({
    id: r.id,
    system: r.system,
    startedAt: r.started,
    stuck: r.stuck === true,
    waitingOn: r.waiting_on || null,
    step: r.step ?? "",
    stepMs: r.step_ms ?? 0,
    stepP95Ms: r.step_p95_ms ?? null,
    source: runSourceOf(r),
    // An SDK run its agent holds open stays live at a gate (phase L6): in flight, waiting on a person.
    state: r.state,
    // A stop asked and not yet carried out: the run reads "Stopping" and its Kill button is off.
    kill: pendingKillOf(r),
    may_stop: mayStopOf(r),
  }));
  const bySystem = new Map<string, number>();
  for (const l of live) bySystem.set(l.system, (bySystem.get(l.system) ?? 0) + 1);
  return {
    ...d,
    live,
    totals: { ...d.totals, active: live.length },
    agents: d.agents.map((a) => ({ ...a, active: bySystem.get(a.id) ?? 0 })),
  };
}

type Drill =
  | { kind: "kpi"; which: "deployed" | "active" | "pending" | "runs" | "spend" | "time" | "denials" | "kills" }
  | { kind: "agent"; id: string }
  /** The agent's saved versions and the difference between any two, in spec vocabulary. */
  | { kind: "versions"; id: string }
  | { kind: "day"; day: string }
  | { kind: "model"; id: string }
  | { kind: "run"; id: string }
  | { kind: "span"; run: string; span: Span };

/* ═══════════════════ formatting ═══════════════════ */

const fmtMs = (ms: number | null) =>
  ms === null ? "—" : ms >= 60_000 ? `${(ms / 60_000).toFixed(1)}m` : `${(ms / 1000).toFixed(1)}s`;

const fmtCost = (c: number | null) =>
  c === null ? "—" : c === 0 ? "$0.00" : c < 0.005 ? "<$0.01" : `$${c.toFixed(2)}`;

/**
 * A sum the platform priced, with what it leaves out. The platform's sum covers the priced calls only, so calls on a
 * model with no price set are named beside it and a partial sum never reads as the whole; null with calls left out is
 * "no price set", null with none is nothing to price.
 */
const partialCost = (c: number | null, unpriced: number) =>
  c === null ? (unpriced ? "no price set" : "—") : unpriced ? `${fmtCost(c)} + ${unpriced} unpriced` : fmtCost(c);

const fmtTokens = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(0)}k` : String(n));

const ago = (iso: string | null) => {
  if (!iso) return "never";
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return `${Math.max(1, Math.round(s))}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
};

/* ── Lifecycle: the backend's spine per agent (phase L8), each stage lit only by its own record ── */

/** Where a stage's click goes on the lifecycle page. */

const DOT_BG: Record<string, string> = {
  done: "bg-ok",
  failed: "bg-err",
  suspended: "bg-warn",
  killed: "bg-err",
  running: "bg-run",
};

const STATE_TONE: Record<string, "ok" | "err" | "warn" | "run" | "queue"> = {
  done: "ok",
  failed: "err",
  suspended: "warn",
  killed: "err",
  running: "run",
};

/* ═══════════════════ the page ═══════════════════ */

/** A refusal entry as Explore answers it, as far as the denials drill reads it. */
interface Refusal {
  id: string;
  control: string;
  run: string | null;
  agent: string;
  node: string;
  title: string;
  detail: string;
  at: string;
}

/** A posture figure: the count, or "unknown" when the service gave none. Never a 0 that was not counted. */
const postureFigure = (v: number | null | undefined) => (typeof v === "number" ? String(v) : "unknown");

/**
 * The least-privilege posture as the service counted it. When the posture covers native agents only (agents null or
 * `native_only`), it says so and nothing on it reads green: an estate of attached agents and applications is not
 * "all sinks gated" because nobody counted them.
 */
/** What the "Answer N together" opener knows: still reading, the service's readings, or why they could not be read. */
export type BatchServed = { state: "reading" } | { state: "ok"; readings: Record<string, BatchReading> } | { state: "failed"; message: string };

/**
 * "Answer N together": the ticked inbox rows as the batch the dialog answers, and whether they may go together, as the
 * service reads it (W3-security-ui-03): the batch's shape (at least two, one agent, one shape) and then each gate's
 * `can_answer` / `why_not` from `GET /api/inbox?kind=run_gate` (lib/gates.ts `servedAccess`), never the console's own
 * reading of roles. `override` names the gates this person would answer as a platform-admin override (`answers_as`).
 * The dialog (components/approve.tsx) sends the shared answer to the batch door once, `POST /api/approvals {runs, answer,
 * note}`; a gate given its own answer goes to its own door.
 */
export function batchFrom(gates: readonly Gate[], picked: ReadonlySet<string>, served: BatchServed): { gates: Gate[]; check: { ok: boolean; reason: string }; override: string[] } {
  const chosen = gates.filter((g) => picked.has(g.run));
  if (chosen.length < 2) return { gates: chosen, check: { ok: false, reason: "Select at least two gates to answer them together." }, override: [] };
  const a = servedAccess(chosen, served);
  const override = served.state === "ok" ? chosen.filter((g) => served.readings[g.run]?.answers_as === "platform_admin_override").map((g) => g.run) : [];
  return { gates: chosen, check: { ok: a.ok, reason: a.lines.join(" ") }, override };
}

/** The inbox's "Answer N together" and "Clear": the opener is off with the service's sentence when the batch may not go. */
export function BatchOpener({ count, check, override, onOpen, onClear }: { count: number; check: { ok: boolean; reason: string }; override: string[]; onOpen: () => void; onClear: () => void }) {
  return (
    <span className="flex items-center gap-1.5">
      {check.ok && override.length > 0 && <Status tone="warn">Platform-admin override</Status>}
      <Button size="sm" variant="solid" tone="warn" permission="approve" disabled={!check.ok} title={check.ok ? undefined : check.reason} onClick={onOpen}>
        Answer {count} together
      </Button>
      <Button size="sm" variant="quiet" onClick={onClear}>
        Clear
      </Button>
    </span>
  );
}

/**
 * The service's readings for the ticked gates, read when two or more are ticked and again when the ticked set changes;
 * nothing is read while fewer than two are ticked.
 */
function useBatchReadings(picked: ReadonlySet<string>): BatchServed {
  const [served, setServed] = useState<BatchServed>({ state: "reading" });
  const key = picked.size >= 2 ? [...picked].sort().join("\n") : "";
  useEffect(() => {
    if (!key) return;
    let live = true;
    setServed({ state: "reading" });
    readBatchReadings().then(
      (readings) => live && setServed({ state: "ok", readings }),
      (e: unknown) => live && setServed({ state: "failed", message: e instanceof ApiError ? e.text : e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      live = false;
    };
  }, [key]);
  return served;
}

export function PostureBody({ posture, onAgent }: { posture: Posture; onAgent: (id: string) => void }) {
  const nativeOnly = posture.agents === null || posture.native_only === true;
  const known = (v: number | null | undefined): v is number => typeof v === "number";
  const allGated = !nativeOnly && known(posture.sinks) && known(posture.gatedSinks) && posture.sinks > 0 && posture.gatedSinks === posture.sinks;
  const counted = [
    known(posture.agents) ? `${posture.agents} agent${posture.agents === 1 ? "" : "s"}` : "",
    known(posture.attached) ? `${posture.attached} attached` : "",
    known(posture.applications) ? `${posture.applications} application${posture.applications === 1 ? "" : "s"}` : "",
  ].filter(Boolean);
  return (
    <>
      <p className="border-b border-line px-3 py-2 text-[11px] text-dim" data-posture-scope={nativeOnly ? "native" : "estate"}>
        {nativeOnly ? (
          <>
            Workloads counted: <span className="font-semibold text-warn">{counted.length ? counted.join(", ") : "unknown"}</span> · native agents only
          </>
        ) : (
          <>Workloads counted: {counted.join(", ") || "unknown"}</>
        )}
      </p>
      <div className="grid grid-cols-4 divide-x divide-line border-b border-line">
        {(["read", "write", "risky", "destructive"] as const).map((r) => {
          const v = posture.byRisk[r];
          return (
            <div key={r} className="flex flex-col items-center gap-0.5 px-1 py-2.5">
              <span className={`tnum text-[16px] leading-none font-semibold ${r !== "read" && known(v) && v > 0 ? "text-warn" : known(v) ? "text-fg" : "text-faint"}`}>{postureFigure(v)}</span>
              <span className="text-[9.5px] text-faint">{r}</span>
            </div>
          );
        })}
      </div>
      <div className="flex flex-col gap-1.5 px-3 py-2.5">
        <span className="flex items-baseline justify-between text-[11.5px]">
          <span className="text-dim">Grants across the estate</span>
          <span className="tnum font-semibold text-fg">{postureFigure(posture.grants)}</span>
        </span>
        <span className="flex items-baseline justify-between text-[11.5px]">
          <span className="text-dim">Sinks behind a gate</span>
          <span className={`tnum font-semibold ${allGated ? "text-ok" : known(posture.sinks) && known(posture.gatedSinks) && posture.gatedSinks < posture.sinks ? "text-warn" : "text-fg"}`}>
            {known(posture.sinks) && known(posture.gatedSinks) ? `${posture.gatedSinks}/${posture.sinks}` : "unknown"}
          </span>
        </span>
        {known(posture.conditionalSinks) && posture.conditionalSinks > 0 && (
          <span className="flex items-baseline justify-between text-[11.5px]">
            <span className="text-dim">Sinks gated only when a condition holds</span>
            <span className="tnum font-semibold text-warn">{posture.conditionalSinks}</span>
          </span>
        )}
        {posture.ungated.length > 0 && (
          <div className="mt-1">
            <Banner tone="warn" title={`${posture.ungated.length} sink${posture.ungated.length === 1 ? "" : "s"} no gate always holds`}>
              <span className="flex flex-col gap-1 pt-0.5">
                {posture.ungated.slice(0, 4).map((u, i) => (
                  // The whole chip wraps (tool name and risk are never cut), each part kept whole at the " · " joins.
                  <Button key={i} size="sm" variant="quiet" className="h-auto! max-w-full justify-start! self-start py-1 text-left font-mono whitespace-normal! max-sm:h-auto!" title={`${u.agent} · ${u.node} · ${u.tool} · ${u.risk}${u.conditional ? " · gated under a condition" : ""}`} onClick={() => onAgent(u.agent)}>
                    <span className="min-w-0 leading-[1.45] break-words">
                      {u.agent} · {u.node} · {u.tool} · {u.risk}
                      {u.conditional ? " · gated under a condition" : ""}
                    </span>
                  </Button>
                ))}
              </span>
            </Banner>
          </div>
        )}
        {(posture.unregistered.length > 0 || posture.undeclared.length > 0) && (
          <p className="text-[11px] leading-[1.5] text-warn">
            {[
              posture.unregistered.length ? `${posture.unregistered.length} grant${posture.unregistered.length === 1 ? "" : "s"} of an unregistered tool` : "",
              posture.undeclared.length ? `${posture.undeclared.length} grant${posture.undeclared.length === 1 ? "" : "s"} of an undeclared tool` : "",
            ]
              .filter(Boolean)
              .join("; ")}
            .
          </p>
        )}
      </div>
    </>
  );
}

/** The Control page's header: shell's one page header (a single <h1>), its status beside the title and its toolbar at the right. */
export function ControlHeader({ meta, actions }: { meta: ReactNode; actions: ReactNode }) {
  return (
    <PageHeader title="Control" meta={meta} action={actions}>
      Deployed agents, live runs, approvals, cost and control events.
    </PageHeader>
  );
}

/** The refusals behind the denials tile: the window's `denied` and `contract.breach` entries (`GET /api/explore?kind=refusal`), newest first. */
function useRefusals(active: boolean, window: Win) {
  const [read, setRead] = useState<{ window: Win; rows: Refusal[]; total: number; error: string } | null>(null);
  useEffect(() => {
    if (!active || read?.window === window) return;
    let stop = false;
    getJson<{ entries?: Refusal[]; total?: number; error?: string } | null>(`/api/explore?kind=refusal&window=${window}&limit=200`)
      .then((body) => {
        if (!body || !Array.isArray(body.entries)) throw new Error("GET /api/explore answered without the entries.");
        if (!stop) setRead({ window, rows: body.entries, total: body.total ?? body.entries.length, error: "" });
      })
      .catch((e: Error) => !stop && setRead({ window, rows: [], total: 0, error: e.message }));
    return () => {
      stop = true;
    };
  }, [active, window, read]);
  return read?.window === window ? read : null;
}

/**
 * The estate read (GET /api/control, W3-security-ui-01): asked at once and every 4 s while the tab is shown, never while it is
 * hidden, once on return; after a 501 it is not asked again. The run ledger (GET /api/runs) is read on a refresh only while
 * the estate says something runs or waits (`ledgerWanted`).
 */
export function useEstateRead() {
  const [raw, setRaw] = useState<ControlData | null>(null);
  const [error, setError] = useState("");
  /** The estate read as it answered; `estateNotBuilt` stops asking once it has said 501. */
  const [estateAnswer, setEstateAnswer] = useState<Answer<unknown> | null>(null);
  const estateNotBuilt = useRef(false);
  // What is in flight, from the backend's run ledger; null until it answers.
  const [liveRows, setLiveRows] = useState<LedgerRow[] | null>(null);
  /** Why the run ledger was not read; "" while it answers. Meanwhile what is in flight is the estate read's own list. */
  const [liveError, setLiveError] = useState("");
  // The clock the windows are cut against: stamped when the data arrives, so a
  // render is a pure function of what was loaded and when.
  const [now, setNow] = useState(0);

  const load = useCallback(async () => {
    // The estate is one read (GET /api/control). While the platform answers 501 it is not asked again: the page says it is not built.
    if (estateNotBuilt.current) return;
    const a = await ask<ControlData>("control");
    setEstateAnswer(a);
    if (a.state === "pending") {
      estateNotBuilt.current = true;
      setRaw(null);
      setError("");
      return;
    }
    const shapeError = a.state === "ok" ? estateShapeError(a.data) : "";
    if (a.state === "ok" && !shapeError) {
      setRaw(a.data);
      setNow(Date.now());
      setError("");
    } else setError(a.state === "error" ? a.message : shapeError);
    // Liveness is the backend's: `live` flags the runs it drives in-process,
    // and a worker's or an attached agent's run in flight reads `running`.
    if (!ledgerWanted(a.state === "ok" && !shapeError ? a.data : null)) {
      // Nothing in flight on the estate's word: its own (empty) list stands, and a list from an earlier tick is dropped.
      setLiveRows(null);
      setLiveError("");
      return;
    }
    try {
      const { data } = await api.GET("/api/runs");
      // Production's runs in flight: a canary's shadow runs are listed on the Runs page, never counted here (lib/production.ts).
      setLiveRows(data ? inFlight(productionRuns(data.runs)) : null);
      setLiveError(data ? "" : "the run ledger answered with no list");
    } catch (e) {
      setLiveRows(null);
      setLiveError((e as Error).message || "the run ledger did not answer");
    }
  }, []);

  useEffect(() => {
    const cancel = soon(load);
    // The page refreshes every 4 s only while it is visible: a hidden tab asks nothing (G-qe-concurrency-03).
    const stop = everyWhileVisible(() => void load(), 4000);
    return () => {
      cancel();
      stop();
    };
  }, [load]);
  return { raw, error, estateAnswer, liveRows, liveError, now, load };
}

/**
 * /control's page-wide reads, mounted as the page mounts them (W3-security-ui-01): the estate, the fleet and lockdown
 * (GET /api/fleet, which carries the lockdown) and the inbox's gates (GET /api/approvals, only while the tab is shown). The
 * page mounts the attention queue only while `shown`. A hidden tab asks nothing; showing it asks each read once.
 */
export function useControlPageReads() {
  const shown = usePageVisible();
  const estate = useEstateRead();
  const fleet = useFleetAndLockdown();
  const gates = useGates(shown);
  return { shown, estate, fleet, gates };
}

/**
 * The trigger queue panel's read (W-security-ui-55, W3-security-ui-30): GET /api/queue is asked on opening and every 4 s while it
 * is open and the tab is shown, never on the page's first load; once it says it does not serve the address, not again. Every
 * read of the queue is in this hook.
 */
export function useTriggerQueue() {
  const [queue, setQueue] = useState<QueueData | null>(null);
  /* Why the trigger queue was not read, in the platform's words; "" while it answers. */
  const [queueError, setQueueError] = useState("");
  /* The address GET /api/queue says it does not serve; once said, it is not asked again (readTriggerQueue). */
  const [queueUnserved, setQueueUnserved] = useState<string | null>(null);
  const queueRead = useRef<ReturnType<typeof triggerQueueReader> | null>(null);
  const [queueShown, setQueueShown] = useState(false);
  const readQueue = useCallback(async () => {
    queueRead.current ??= triggerQueueReader();
    const q = await queueRead.current();
    if (q.state === "ok") {
      setQueue(q.queue);
      setQueueError("");
    } else if (q.state === "unavailable") {
      setQueue(null);
      setQueueUnserved(q.door);
    } else if (q.state === "error") {
      setQueue(null);
      setQueueError(q.message);
    }
  }, []);
  const toggleQueue = useCallback(() => setQueueShown((open) => !open), []);
  useEffect(() => {
    if (!queueShown) return;
    const cancel = soon(() => void readQueue());
    const stop = everyWhileVisible(() => void readQueue(), 4000);
    return () => {
      cancel();
      stop();
    };
  }, [queueShown, readQueue]);
  return { queue, queueError, queueUnserved, queueShown, toggleQueue };
}

/**
 * The lifecycle board's spines (W-security-ui-55, W3-security-ui-30): one read per agent (GET /api/agents/{id}/lifecycle), asked
 * only once the board is opened, again after a deploy (`rereadSpines`); never on the page's first load.
 */
export function useSpines(agentIds: string) {
  const [spines, setSpines] = useState<Record<string, Lifecycle>>({});
  /** Each agent whose spine read failed, with the reason: its row says so instead of "reading the spine…". */
  const [spineErrors, setSpineErrors] = useState<Record<string, string>>({});
  const [spineTick, setSpineTick] = useState(0);
  const [spinesShown, setSpinesShown] = useState(false);
  useEffect(() => {
    if (!agentIds || !spinesShown) return;
    let stop = false;
    const ids = agentIds.split(",");
    Promise.allSettled(ids.map((id) => getLifecycle(id))).then((rs) => {
      if (stop) return;
      const out: Record<string, Lifecycle> = {};
      const failed: Record<string, string> = {};
      rs.forEach((r, i) => {
        if (r.status === "fulfilled") out[ids[i]] = r.value;
        else failed[ids[i]] = (r.reason as Error)?.message || "the lifecycle read failed";
      });
      setSpines(out);
      setSpineErrors(failed);
    });
    return () => {
      stop = true;
    };
  }, [agentIds, spineTick, spinesShown]);
  const rereadSpines = useCallback(() => setSpineTick((n) => n + 1), []);
  return { spines, spineErrors, spinesShown, setSpinesShown, rereadSpines };
}

export function Control() {
  /* Drill-downs that are not records of the estate read: a lifecycle stage, the gates answered. */
  const modal = useDrill();
  /* The kill switch's question: which run (none means every run in flight), answered with a reason. */
  const [killAsk, setKillAsk] = useState<{ id?: string } | null>(null);
  /* The stop form (every run, the ticked agents' runs, or the lockdown), and the choice it opens on. */
  const [stopAsk, setStopAsk] = useState<StopScope | null>(null);
  // The page window, and per-card overrides (a KPI tile, the activity chart,
  // the model mix). Changing the page window clears every override.
  const [win, setWinState] = useState<Win>("7d");
  const [cardWin, setCardWin] = useState<Partial<Record<string, Win>>>({});
  const setWin = (w: Win) => {
    setWinState(w);
    setCardWin({});
  };
  const [stack, setStack] = useState<Drill[]>([]);
  /* The gates the inbox dialog is answering: one, or several of one agent and shape together. */
  const [answering, setAnswering] = useState<Gate[] | null>(null);
  /* Inbox rows ticked for a batch answer, by run id. */
  const [picked, setPicked] = useState<Set<string>>(new Set());
  /* Estate rows ticked for a fleet action, by agent id. */
  const [selected, setSelected] = useState<Set<string>>(new Set());
  /* Which agents stand paused or draining, the runs in flight per agent, and the lockdown: one read (GET /api/fleet carries the
     lockdown), read back after every fleet action and every lockdown change. */
  const reads = useControlPageReads();
  const { fleet: fleetState, fleetError, lockdown, lockdownError, setLockdown: setLockdownState, reload: reloadFleet } = reads.fleet;
  const reloadLockdown = reloadFleet;
  const { session } = useSession();
  // The inbox's deadlines tick on a slow clock: the page is large, and a second is finer than a countdown in hours needs.
  const clock = useNow(15_000);
  const [stageNotice, setStageNotice] = useState<string | null>(null);
  /* The agent the deploy dialog is open for: the gate decides, an administrator may override. */
  const [deployAsk, setDeployAsk] = useState<string | null>(null);
  /* Each agent's spine, read from the backend once per agent list (and after a deploy), not on the page's 4-second tick. */
  /* Hover readouts — what a tooltip would have hidden, kept on the page. */
  const [stageHint, setStageHint] = useState<string | null>(null);
  const [tickHint, setTickHint] = useState<string | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const drill = stack[stack.length - 1] ?? null;
  const { gates, failed: gatesFailed, reload: reloadGates } = reads.gates;
  /* The attention queue's own dialogs (KillDialog, TextDialog) are drawn inside this box. */
  const attentionBox = useRef<HTMLDivElement | null>(null);
  const attentionMounted = useShownOrDialogOpen(reads.shown, attentionBox);

  const notice = useCallback((msg: string) => {
    setStageNotice(msg);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setStageNotice(null), 3200);
  }, []);

  const { queue, queueError, queueUnserved, queueShown, toggleQueue } = useTriggerQueue();
  const { raw, error, estateAnswer, liveRows, liveError, now, load } = reads.estate;
  const { spines, spineErrors, spinesShown, setSpinesShown, rereadSpines } = useSpines((raw?.agents ?? []).map((a) => a.id).join(","));

  const estate = useMemo(() => (raw ? withLive(raw, liveRows) : null), [raw, liveRows]);
  const data = useMemo(() => (estate ? rewindow(estate, now, win) : null), [estate, now, win]);
  /** The attached agents and applications, from the same estate answer (W3-security-ui-02): the page asks no list of its own. */
  const workloads = useMemo(() => roomWorkloadsOf(raw), [raw]);
  /* While the estate read is not drawn (GET /api/control is a later phase), the agents for the fleet controls come from GET /api/agents. */
  /* Asked only once the estate read has answered without an estate (failed, or not built), never while it is still on its way. */
  const { agents: fleetAgents, error: fleetAgentsError, reload: reloadFleetAgents } = useAgentList(estateAnswer !== null && !data);
  /* Runs in flight, running or waiting at a gate, from GET /api/fleet: what "Kill all runs" would reach. */
  const inFlightCount = liveTotal(fleetState);
  // A card on its own window gets its own cut of the same ledger.
  const cut = useCallback((card: string): ControlData | null => (estate && cardWin[card] ? rewindow(estate, now, cardWin[card]!) : data), [estate, now, cardWin, data]);
  const wf = (card: string): Win => cardWin[card] ?? win;
  // Each model's one colour on this page, from every model the estate read names, so a card on another window and a
  // drill-down draw a model in the same colour as the model mix and the triangles.
  const modelColour = useMemo(() => modelColours([...(estate?.models ?? []).map((m) => m.model), ...(estate?.runs ?? []).flatMap((r) => r.byModel.map((b) => b.model))]), [estate]);
  const tile = (card: string, w?: Win) => (w ? setCardWin((c) => ({ ...c, [card]: w })) : setCardWin((c) => ({ ...c, [card]: nextWin(wf(card)) })));

  const open = useCallback((d: Drill) => {
    setStack((s) => {
      const top = s[s.length - 1];
      if (top && JSON.stringify(top) === JSON.stringify(d)) return s; // same click closes nothing, keeps state
      return [...s, d].slice(-8);
    });
  }, []);
  /* Each level of the stack is its own modal: Escape, the backdrop or Close shuts the top one (components/drill.tsx). */
  const closeFrom = useCallback((level: number) => setStack((s) => s.slice(0, level)), []);


  /* Each lifecycle stage is a control, not a caption: an undeployed agent's deploy
     opens the gate's dialog; every other stage opens its record from the spine in a
     modal, whose Go to page is the agent's own page for the design and the
     lifecycle page at that record for the rest. */
  const agentLink = useAgentLinks();
  const stageAction = useCallback(
    (a: AgentRow, stage: StageName, lit: boolean, retired: boolean) => {
      if (stage === "deployed" && !lit && !retired) return setDeployAsk(a.id);
      modal.open(<StageDetail stage={stage} spine={spines[a.id]} error={spineErrors[a.id] ?? ""} />, {
        title: `${a.name} · ${STAGE_LABEL[stage]}`,
        subtitle: "Lifecycle stage, from the agent's spine",
        href: agentLink(a.id).href ?? undefined,
        size: "md",
      });
    },
    [modal, spines, spineErrors, agentLink],
  );

  /* Which single-run kill is in flight: the run's id. The button that fired
     it shows the spinner until the request settles. Stopping every run, the
     ticked agents' runs or the whole estate is the stop form's
     (components/stop-form.tsx), which calls those doors itself. */
  const [killing, setKilling] = useState<string | null>(null);
  const kill = useCallback(
    async (reason: string, id: string) => {
      setKilling(id);
      setKillAsk(null);
      try {
        // The kill reaches the run's whole tree (L7); the receipt says whom, and how.
        try {
          notice(killSummary(await killRun(id, reason)));
        } catch (e) {
          // Everything in flight already stopping on an earlier kill is that, not a refusal.
          const refusal = killRefusalOf(e);
          // A run that had ended before the kill arrived says so plainly, with when; any other refusal is the service's own sentence.
          notice(refusal?.already.length ? alreadySummary(refusal) : killTooLateOf(e) ? killFailureText(e) : `Kill refused: ${killFailureText(e).slice(0, 160)}`);
        }
        await load();
      } catch (e) {
        notice(`Kill failed: ${(e as Error).message.slice(0, 120)}`);
      } finally {
        setKilling(null);
      }
    },
    [load, notice],
  );
  /* Every kill button opens the same question; the dialog carries the reason to `kill`. */
  const askKill = useCallback((id: string) => setKillAsk({ id }), []);

  const t = data?.totals;
  /* The estate was not read (not built, or failed): no panel fed by it is drawn, and no figure stands in for it. */
  const regOff = !raw && (Boolean(error) || estateAnswer?.state === "pending");
  const off = regOff;
  usePageFacts(
    data
      ? {
          totals: t,
          runsInFlight: data.live.map((l) => ({ id: l.id, system: l.system })),
          gatesAwaiting: (gates ?? []).map((g) => ({ run: g.run, agent: g.agent, node: g.node })),
          recentRuns: data.runs.slice(0, 8).map((r) => ({ id: r.id, system: r.system, state: r.state, denials: r.denials })),
        }
      : null,
  );
  const locked = Boolean(lockdown?.on);
  const statusLine = locked
    ? `lockdown${lockdown?.reason ? ` · ${lockdown.reason}` : ""}${data && t!.active > 0 ? ` · ${t!.active} in flight` : ""}`
    : estateAnswer?.state === "pending"
      ? "the estate read is not built"
      : off
      ? "the estate could not be read"
      : !data
      ? "reading the estate…"
      : t!.active > 0
        ? `${t!.active} run${t!.active === 1 ? "" : "s"} in flight`
        : t!.pending > 0
          ? `quiet — ${t!.pending} awaiting a person`
          : `all quiet · last activity ${ago(data.runs[0]?.at ?? null)}`;

  /* The inbox dialog for one run's gate; false when the inbox has no row for it yet. */
  const answerRun = useCallback(
    (runId: string): boolean => {
      const g = (gates ?? []).find((x) => x.run === runId);
      if (!g) return false;
      setAnswering([g]);
      return true;
    },
    [gates],
  );
  const batchServed = useBatchReadings(picked);
  const { gates: pickedGates, check: batchCheck, override: batchOverride } = batchFrom(gates ?? [], picked, batchServed);

  const held = ownOnlyOf(data?.own_only);

  return (
    <div className="relative mx-auto w-full max-w-[1520px] px-5 py-7">
      {/* ── Header: the shell's one page header ── */}
      <ControlHeader
        meta={
          <span className="flex min-w-0 items-center gap-1.5 rounded-md border border-line bg-surface px-2 py-1">
            {locked ? (
              <span className="relative flex size-2">
                <span className="absolute inline-flex size-2 animate-ping rounded-full bg-err opacity-60" />
                <span className="relative inline-flex size-2 rounded-full bg-err" />
              </span>
            ) : data && t!.active > 0 ? (
              <span className="relative flex size-2">
                <span className="absolute inline-flex size-2 animate-ping rounded-full bg-run opacity-60" />
                <span className="relative inline-flex size-2 rounded-full bg-run" />
              </span>
            ) : (
              <span className={`size-2 rounded-full ${off ? "bg-faint" : "bg-ok"}`} />
            )}
            <span className={`min-w-0 text-[11.5px] font-medium break-words ${locked ? "text-err" : "text-dim"}`}>{statusLine}</span>
          </span>
        }
        actions={
          <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
            <span className="flex flex-col items-start gap-1 max-sm:basis-full">
              <span className="text-[10px] text-faint" title="Every panel follows this window; a tile's own window overrides it for that tile.">Window</span>
              <WindowPick value={win} onChange={setWin} />
            </span>
            <span className="flex flex-wrap items-center gap-2">
              <LogExport />
              <LockdownSwitch state={lockdown} onChanged={(s) => { setLockdownState(s); load(); }} onNotice={notice} onLockDown={() => setStopAsk("lockdown")} />
              {((inFlightCount ?? 0) > 0 || (t && t.active > 0)) && (
                <Allowed permission="run">
                  <Button tone="err" variant="solid" size="sm" permission="run" onClick={() => setStopAsk("all")}>
                    <span className="size-1.5 rounded-[2px] bg-on-solid" />
                    Kill all runs
                  </Button>
                </Allowed>
              )}
            </span>
          </div>
        }
      />

      {held && <OwnOnlyLine own={held} className="mt-4" />}
      {estateAnswer && estateAnswer.state === "pending" && (
        <div className="mt-4">
          <AnswerFailure answer={estateAnswer} compact={false} />
        </div>
      )}
      {error && <Failure className="mt-4" what={raw ? "The estate stopped answering" : "The estate could not be read"} message={error} />}

      {lockdownError && <Failure className="mt-4" what={lockdown ? "The lockdown stopped answering" : "The lockdown could not be read"} message={lockdownError} />}
      {data && fleetError && <Failure className="mt-4" what={fleetState ? "The agent holds stopped answering" : "The agent holds could not be read"} message={fleetError} />}
      {data && liveError && <Failure className="mt-4" what="The run ledger could not be read" message={liveError} />}

      {/* ── Lockdown: the banner stays while it is on ── */}
      {locked && (
        <div className="mt-4">
          <LockdownBanner state={lockdown} />
        </div>
      )}

      {/* ── What needs a person, ranked; each row with the one action that clears it. Mounted while the tab is shown, or while
          one of its dialogs was open when the tab was hidden (useShownOrDialogOpen), so a reason being typed is not lost. ── */}
      {attentionMounted && (
      <div className="mt-4" ref={attentionBox}>
        <AttentionPanel
          onAnswer={answerRun}
          onOpenRun={(id) => open({ kind: "run", id })}
          onNotice={notice}
          onLockdown={() => {
            reloadLockdown();
            reloadFleet();
          }}
        />
      </div>
      )}

      {/* Every panel from here to the inbox is cut from the estate read: none is drawn until it has answered. */}
      {data && (<>
      {/* ── KPI band — every tile opens its records ── */}
      <div className="mt-6 grid grid-cols-2 overflow-hidden rounded-md border border-line bg-surface sm:grid-cols-4 xl:grid-cols-8">
        <Kpi off={regOff} label="Deployed agents" value={t ? String(t.deployed) : "…"} sub={t ? `${t.registered} registered` : ""}
          active={drill?.kind === "kpi" && drill.which === "deployed"} onOpen={() => open({ kind: "kpi", which: "deployed" })} />
        <Kpi off={off} label="Active now" value={t ? String(t.active) : "…"} sub={t?.active ? "streaming live" : "nothing in flight"}
          tone={t?.active ? "run" : undefined} active={drill?.kind === "kpi" && drill.which === "active"}
          onOpen={() => open({ kind: "kpi", which: "active" })} />
        <Kpi off={off} label="Gates waiting" value={t ? String(t.pending) : "…"} sub={t?.pending ? "a person is next" : "no gates open"}
          tone={t?.pending ? "warn" : undefined} active={drill?.kind === "kpi" && drill.which === "pending"}
          onOpen={() => open({ kind: "kpi", which: "pending" })} />
        <Kpi off={off} label="Runs" value={cut("runs")?.totals ? String(cut("runs")!.totals.runs7d) : "…"} sub="started in the window"
          win={wf("runs")} onWin={() => tile("runs")} spark={cut("runs")?.days.map((d) => d.runs)} active={drill?.kind === "kpi" && drill.which === "runs"}
          onOpen={() => open({ kind: "kpi", which: "runs" })} />
        <Kpi off={off} label="Spend" value={cut("spend")?.totals ? fmtCost(cut("spend")!.totals.cost7d) : "…"} sub={cut("spend")?.totals ? [`${fmtTokens(cut("spend")!.totals.tokens7d)} tokens`, unpricedLine(cut("spend")!.totals.unpriced7d)].filter(Boolean).join(" · ") : ""}
          win={wf("spend")} onWin={() => tile("spend")} spark={cut("spend")?.days.map((d) => d.cost ?? 0)} active={drill?.kind === "kpi" && drill.which === "spend"}
          onOpen={() => open({ kind: "kpi", which: "spend" })} />
        <Kpi off={off} label="Avg run time" value={cut("time")?.totals ? fmtMs(cut("time")!.totals.avgMs7d) : "…"} sub="ended runs, work time"
          win={wf("time")} onWin={() => tile("time")} spark={cut("time")?.days.map((d) => d.avgMs ?? 0)} active={drill?.kind === "kpi" && drill.which === "time"}
          onOpen={() => open({ kind: "kpi", which: "time" })} />
        <Kpi off={off} label="Guardrail denials" value={cut("denials")?.totals ? String(cut("denials")!.totals.denials7d) : "…"} sub="refused by a rule"
          win={wf("denials")} onWin={() => tile("denials")} tone={cut("denials")?.totals.denials7d ? "err" : undefined} spark={cut("denials")?.days.map((d) => d.denials)}
          active={drill?.kind === "kpi" && drill.which === "denials"} onOpen={() => open({ kind: "kpi", which: "denials" })} />
        <Kpi off={off} label="Kills" value={cut("kills")?.totals ? String(cut("kills")!.totals.kills7d) : "…"} sub="operator decisions"
          win={wf("kills")} onWin={() => tile("kills")} tone={cut("kills")?.totals.kills7d ? "err" : undefined} spark={cut("kills")?.days.map((d) => d.kills)}
          active={drill?.kind === "kpi" && drill.which === "kills"} onOpen={() => open({ kind: "kpi", which: "kills" })} />
      </div>

      {/* ── Lifecycle: the backend's spine per agent, each stage lit only by its own record ── */}
      {deployAsk && (
        <DeployDialog
          agent={deployAsk}
          label={`the latest version of ${data?.agents.find((a) => a.id === deployAsk)?.name ?? deployAsk}`}
          onClose={() => setDeployAsk(null)}
          onDeployed={(d) => {
            notice(`${d.id} version ${d.version ?? "?"} deployed — digest ${d.digest.slice(0, 8)}${d.override ? " (by override)" : ""}`);
            rereadSpines();
            load();
          }}
        />
      )}
      <section className="mt-4 flex flex-col overflow-hidden rounded-md border border-line bg-surface">
        <PanelHead
          title="Agent lifecycle"
          meta="latest version of each agent"
          right={
            <Button size="sm" variant="solid" tone="neutral" onClick={() => setSpinesShown((v) => !v)} aria-expanded={spinesShown} aria-label={spinesShown ? "Hide the agent lifecycle" : "Show the agent lifecycle"}>
              {spinesShown ? "Hide" : "Show"}
            </Button>
          }
        />
        {!spinesShown && <p className="px-4 py-3 text-[11.5px] text-faint">Select Show to see where each agent stands.</p>}
        {spinesShown && (
        <div className="af-list overflow-x-auto">
          <div className="min-w-[720px]">
            <div data-sticky className="grid grid-cols-[minmax(140px,1fr)_repeat(6,minmax(64px,80px))] items-center gap-1 border-b border-line px-4 py-1.5">
              <span className="self-stretch text-[10.5px] font-semibold text-dim max-md:sticky max-md:left-0 max-md:z-[1] max-md:-ml-4 max-md:flex max-md:items-center max-md:bg-surface max-md:pl-4 max-md:shadow-[inset_-1px_0_0_var(--color-line)]">Agent</span>
              {STAGE_NAMES.map((st) => (
                <span key={st} className="flex flex-col items-center gap-0.5 text-center">
                  <Label>{STAGE_LABEL[st]}</Label>
                </span>
              ))}
            </div>
            {(data?.agents ?? []).map((a) => {
              const spine = spines[a.id];
              const spineError = spineErrors[a.id] ?? "";
              const stages = spine ? spineOf(spine) : [];
              const retired = Boolean(spine?.retired);
              return (
                <div
                  key={a.id}
                  className={`grid w-full grid-cols-[minmax(140px,1fr)_repeat(6,minmax(64px,80px))] items-center gap-1 border-b border-line px-4 py-1.5 last:border-b-0 hover:bg-raise/30 ${retired ? "opacity-70" : ""}`}
                >
                  {/* Below 768px the stages scroll sideways under the agent's name, which stays at the left edge. */}
                  <span className="flex min-w-0 self-stretch items-center max-md:sticky max-md:left-0 max-md:z-[1] max-md:-ml-4 max-md:bg-surface max-md:pr-1 max-md:pl-4 max-md:shadow-[inset_-1px_0_0_var(--color-line)]">
                    <Button size="sm" variant="solid" tone="neutral" className="max-w-full" title={a.name} onClick={() => open({ kind: "agent", id: a.id })}>
                      <span className="min-w-0 truncate">{a.name}</span>
                      {retired && <span className="ml-1 text-[10px] text-faint">retired</span>}
                    </Button>
                  </span>
                  {STAGE_NAMES.map((name, i) => {
                    const st = stages.find((x) => x.stage === name);
                    const on = Boolean(st?.lit);
                    const prev = i === 0 || Boolean(stages.find((x) => x.stage === STAGE_NAMES[i - 1])?.lit);
                    const hint = !spine
                      ? spineError
                        ? `${STAGE_LABEL[name]}: the lifecycle could not be read (${spineError})`
                        : `${STAGE_LABEL[name]}: reading the spine…`
                      : on
                        ? `${STAGE_LABEL[name]}: ${[st?.who, st?.note].filter(Boolean).join(" — ")} — click to open`
                        : name === "deployed" && !retired
                          ? `${STAGE_LABEL[name]}: not deployed — click to deploy through the promotion gate`
                          : `${STAGE_LABEL[name]}: waiting on ${st?.needs ?? "its record"} — click to open its lifecycle`;
                    const dot = !spine ? (spineError ? "border-err bg-surface" : "border-line bg-raise") : on ? (st?.tone === "warn" ? "border-warn bg-warn" : st?.tone === "err" ? "border-err bg-err" : "border-ok bg-ok") : "border-line-strong bg-surface";
                    return (
                      <button
                        key={name}
                        type="button"
                        onClick={() => stageAction(a, name, on, retired)}
                        title={`${a.name} · ${STAGE_LABEL[name]}`}
                        aria-label={`${a.name} — ${hint}`}
                        onMouseEnter={() => setStageHint(`${a.name} · ${hint}`)}
                        onMouseLeave={() => setStageHint(null)}
                        onFocus={() => setStageHint(`${a.name} · ${hint}`)}
                        onBlur={() => setStageHint(null)}
                        className="focusable flex cursor-pointer items-center justify-center rounded-sm py-1.5 transition-colors hover:bg-raise/70 max-sm:min-h-8"
                      >
                        <span className={`h-px w-4 ${i === 0 ? "opacity-0" : on && prev ? "bg-ok/60" : "bg-line"}`} />
                        <span className={`size-2.5 shrink-0 rounded-[3px] border transition-transform ${deployAsk === a.id && name === "deployed" ? "animate-pulse border-run bg-run" : dot}`} />
                        <span className={`h-px w-4 ${i === STAGE_NAMES.length - 1 ? "opacity-0" : "bg-line"}`} />
                      </button>
                    );
                  })}
                </div>
              );
            })}
            {!data && !regOff && <p className="px-4 py-4 text-[12px] text-faint">Reading the registry…</p>}
            {regOff && <p className="px-4 py-4 text-[12px] text-faint">Not read.</p>}
            {Object.keys(spineErrors).length > 0 && (
              <div className="px-4 py-2">
                <Failure
                  what={`The lifecycle of ${Object.keys(spineErrors).join(", ")} could not be read`}
                  message={[...new Set(Object.values(spineErrors))].join("; ")}
                />
              </div>
            )}
          </div>
        </div>
        )}
        {!regOff && spinesShown && (
          <p className="truncate border-t border-line px-4 py-1.5 text-[10.5px] text-faint" aria-live="polite">
            {stageHint ?? "Point at a stage for its record; click to open it."}
          </p>
        )}
      </section>
      </>)}

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        {/* ── The fleet controls without the estate read: every agent, its hold, its runs in flight ── */}
        {!data && (
          <FleetPanel
            agents={fleetAgents}
            agentsError={fleetAgentsError}
            fleet={fleetState}
            fleetError={fleetError}
            selected={selected}
            onSelect={setSelected}
            onStop={() => setStopAsk("agents")}
            onDone={(r) => {
              const verb = { pause: "Paused", resume: "Resumed", drain: "Draining", kill: "Stopped the runs of" }[r.action];
              notice(`${verb} ${r.agents.length} agent${r.agents.length === 1 ? "" : "s"}${r.killed.length ? ` · ${r.killed.length} run${r.killed.length === 1 ? "" : "s"} stopped` : ""}${auditLine(r.audit_id)}`);
              setSelected(new Set());
              reloadFleet();
              reloadFleetAgents();
            }}
          />
        )}
        {data && (<>
        {/* ── The estate ── */}
        <section className="flex h-fit flex-col overflow-hidden rounded-md border border-line bg-surface">
          <PanelHead
            title="Estate"
            meta={selected.size ? "pause, resume, drain or kill the agents ticked" : (data?.agents.length ?? 0) > 0 || workloads?.some((w) => w.kind === "agent") ? "click a row; tick rows for a fleet action" : "click a row for its figures"}
            right={
              selected.size > 0 ? (
                <span className="flex max-w-full [&>span]:flex-wrap [&>span]:justify-end [&>span]:gap-y-1.5">
                <FleetBar
                  agents={[...selected]}
                  names={(id) => data?.agents.find((a) => a.id === id)?.name ?? workloads?.find((w) => w.id === id)?.name ?? id}
                  onClear={() => setSelected(new Set())}
                  onStop={() => setStopAsk("agents")}
                  onDone={(r) => {
                    const verb = { pause: "Paused", resume: "Resumed", drain: "Draining", kill: "Stopped the runs of" }[r.action];
                    notice(`${verb} ${r.agents.length} agent${r.agents.length === 1 ? "" : "s"}${r.killed.length ? ` · ${r.killed.length} run${r.killed.length === 1 ? "" : "s"} stopped` : ""}${auditLine(r.audit_id)}`);
                    setSelected(new Set());
                    load();
                    reloadFleet();
                  }}
                />
                </span>
              ) : undefined
            }
          />
          {/* Below 1024px the table scrolls sideways inside this box, with the agent's name held at the left edge. */}
          <div className="max-h-[560px] overflow-auto overscroll-x-contain">
            <div className="min-w-[726px]">
              {(data?.agents.length ?? 0) > 0 && (
              <div className="sticky top-0 z-10 grid grid-cols-[28px_minmax(120px,1.4fr)_84px_96px_128px_56px_72px_48px] items-center gap-2.5 border-b border-line bg-surface px-3 py-2">
                <Checkbox
                  aria-label="Select every agent"
                  checked={Boolean(data?.agents.length) && (data?.agents ?? []).every((a) => selected.has(a.id))}
                  indeterminate={(data?.agents ?? []).some((a) => selected.has(a.id)) && !(data?.agents ?? []).every((a) => selected.has(a.id))}
                  onChange={(on) => setSelected(on ? new Set((data?.agents ?? []).map((a) => a.id)) : new Set())}
                />
                {["Agent", "Status", "Benchmark", "Health · last 14", "Avg time", `Spend · ${win}`, ""].map((h, i) => (
                  <span
                    key={i}
                    className={`text-[11px] font-semibold whitespace-nowrap text-dim ${i === 4 || i === 5 ? "text-right" : ""} ${
                      i === 0 ? "max-lg:sticky max-lg:left-0 max-lg:z-[1] max-lg:-mx-1.5 max-lg:self-stretch max-lg:bg-surface max-lg:px-1.5 max-lg:py-0.5 max-lg:shadow-[inset_-1px_0_0_var(--color-line)]" : ""
                    }`}
                  >
                    {h}
                  </span>
                ))}
              </div>
              )}

              {(data?.agents ?? []).map((a) => (
<RowOf key={a.id} what="This agent" draw={() => (
                <div
                  key={a.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => open({ kind: "agent", id: a.id })}
                  onKeyDown={(e) => e.key === "Enter" && open({ kind: "agent", id: a.id })}
                  className={`group focusable grid cursor-pointer grid-cols-[28px_minmax(120px,1.4fr)_84px_96px_128px_56px_72px_48px] items-center gap-2.5 border-b border-line px-3 py-3 text-left transition-colors last:border-b-0 hover:bg-raise/50 ${
                    drill?.kind === "agent" && drill.id === a.id ? "bg-raise/70" : selected.has(a.id) ? "bg-raise/40" : ""
                  }`}
                >
                  <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                    <Checkbox
                      aria-label={`Select ${a.name}`}
                      checked={selected.has(a.id)}
                      onChange={(on) =>
                        setSelected((s) => {
                          const n = new Set(s);
                          if (on) n.add(a.id);
                          else n.delete(a.id);
                          return n;
                        })
                      }
                    />
                  </span>
                  {/* Held at the left edge while the row scrolls below 1024px; a solid fill of the row's own shade so nothing shows through. */}
                  <span
                    className={`flex min-w-0 flex-col gap-0.5 max-lg:sticky max-lg:left-0 max-lg:z-[1] max-lg:-mx-1.5 max-lg:self-stretch max-lg:justify-center max-lg:px-1.5 max-lg:shadow-[inset_-1px_0_0_var(--color-line)] ${
                      drill?.kind === "agent" && drill.id === a.id
                        ? "max-lg:bg-[color-mix(in_srgb,var(--color-raise)_70%,var(--color-surface))]"
                        : selected.has(a.id)
                          ? "max-lg:bg-[color-mix(in_srgb,var(--color-raise)_40%,var(--color-surface))]"
                          : "max-lg:bg-surface max-lg:group-hover:bg-[color-mix(in_srgb,var(--color-raise)_50%,var(--color-surface))]"
                    }`}
                    title={`${a.name} · ${a.id}`}
                  >
                    {/* The name wraps whole (the hash at its end tells same-named agents apart); the id line stays one line, id first. */}
                    <span className="text-[13px] leading-snug font-semibold break-words text-fg">{a.name}</span>
                    <span className="truncate font-mono text-[10px] text-faint">
                      {a.id} · {a.nodes} node{a.nodes === 1 ? "" : "s"} · {a.runs7d} run{a.runs7d === 1 ? "" : "s"} · {win}
                    </span>
                  </span>

                  <span className="flex flex-col gap-1">
                    {spines[a.id]?.retired ? (
                      <span title={`${spines[a.id].retired!.reason}${spines[a.id].retired!.replacement ? ` · replaced by ${spines[a.id].retired!.replacement}` : ""}`}>
                        <Status tone="neutral">Retired</Status>
                      </span>
                    ) : a.retired ? (
                      <Status tone="neutral">Retired</Status>
                    ) : a.active > 0 ? (
                      <Status tone="run">{a.active} live</Status>
                    ) : a.deployed_at ? (
                      <Status tone="ok">Deployed</Status>
                    ) : (
                      <Status tone="queue">Saved</Status>
                    )}
                    {a.pending > 0 && <Status tone="warn">{a.pending} waiting</Status>}
                    {fleetState?.paused[a.id] && (
                      <span title={`${fleetState.paused[a.id].reason}${fleetState.paused[a.id].by ? ` · ${fleetState.paused[a.id].by}` : ""}`}>
                        <Status tone="warn">{fleetState.paused[a.id].mode === "drain" ? "Draining" : "Paused"}</Status>
                      </span>
                    )}
                  </span>

                  <span className="flex flex-col gap-1">
                    {a.evals === null ? (
                      // No benchmark in the answer: the platform's own reason, never one written here.
                      <span className="text-[11px] text-faint">
                        {data.not_built.evals ? "Not built" : "Not in the answer"}
                      </span>
                    ) : a.evals.length ? (
                      <>
                        <span className="flex items-baseline gap-1">
                          <span className={`tnum text-[13px] font-semibold ${a.evals[0].incomplete ? "text-warn" : a.evals[0].passed === a.evals[0].total ? "text-ok" : "text-warn"}`}>
                            {a.evals[0].passed}/{a.evals[0].total}
                          </span>
                          <span className="text-[10px] text-faint">{ago(a.evals[0].at)}</span>
                        </span>
                        {benchmarkCaveat(a.evals[0]) && <span className="text-[10px] leading-[1.35] text-warn">{benchmarkCaveat(a.evals[0])}</span>}
                        <span className="h-1 w-full overflow-hidden rounded-full bg-raise">
                          <span
                            className={`block h-full rounded-full ${a.evals[0].passed === a.evals[0].total ? "bg-ok" : "bg-warn"}`}
                            style={{ width: `${(a.evals[0].passed / Math.max(1, a.evals[0].total)) * 100}%` }}
                          />
                        </span>
                      </>
                    ) : (
                      <span className="text-[11px] text-faint">no benchmark yet</span>
                    )}
                  </span>

                  {/* Health ticks — each one is a real run */}
                  <span className="flex items-center gap-[3px]">
                    {a.ticks.length === 0 && <span className="text-[10.5px] text-ghost">no runs</span>}
                    {a.ticks.map((tk) => (
                      <button
                        key={tk.id}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          open({ kind: "run", id: tk.id });
                        }}
                        title="Open run"
                        aria-label={`Run ${tk.state} ${ago(tk.at)}`}
                        onMouseEnter={() => setTickHint(`${a.name} · run ${tk.state} · ${ago(tk.at)}`)}
                        onMouseLeave={() => setTickHint(null)}
                        onFocus={() => setTickHint(`${a.name} · run ${tk.state} · ${ago(tk.at)}`)}
                        onBlur={() => setTickHint(null)}
                        className="group/tick focusable flex h-3.5 w-[6px] cursor-pointer items-center max-sm:h-8"
                      >
                        {/* The tick is drawn 14px high; on a phone the button around it is a 32px touch target. */}
                        <span className={`block h-3.5 w-full rounded-[1.5px] transition-transform group-hover/tick:scale-y-125 ${DOT_BG[tk.state] ?? "bg-line-strong"}`} />
                      </button>
                    ))}
                  </span>

                  <span className="tnum text-right text-[12.5px] text-mist">{fmtMs(a.avgMs7d)}</span>
                  <span className={`tnum text-right text-[12.5px] ${a.unpriced7d ? "text-warn" : "text-mist"}`} title={a.unpriced7d ? unpricedLine(a.unpriced7d) + ", not in the sum" : undefined}>{partialCost(a.cost7d, a.unpriced7d)}</span>

                  <span className="flex justify-end" onClick={(e) => e.stopPropagation()}>
                    <Button size="sm" variant="solid" tone="neutral" href={`/runs?agent=${encodeURIComponent(a.id)}`}>
                      Run
                    </Button>
                  </span>
                </div>
              )} />
))}

              {workloads && workloads.length > 0 && (
                <WorkloadRows
                  workloads={workloads}
                  win={win}
                  selected={selected}
                  onSelect={(id, on) => setSelected((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; })}
                  held={fleetState?.paused}
                  onOpen={(w, figure) => modal.open(<WorkloadFiguresBody w={w} win={win} />, workloadDrillOptions(w, figure, win))}
                />
              )}

              {regOff && <p className="px-4 py-6 text-[12.5px] text-faint">Not read.</p>}
              {data && !regOff && data.agents.length === 0 && (workloads?.length ?? 0) === 0 && (
                <p className="px-4 py-6 text-[12.5px] text-faint">Nothing in the registry.</p>
              )}
              {!data && !regOff && <p className="px-4 py-6 text-[12.5px] text-faint">Reading the registry…</p>}
            </div>
          </div>
          {!regOff && (data?.agents.length ?? 0) > 0 && (
            <p className="truncate border-t border-line px-4 py-1.5 text-[10.5px] text-faint" aria-live="polite">
              {tickHint ?? "Health: one tick per run; hover or click one."}
            </p>
          )}

          {/* Recent runs fill the column — the estate's pulse, row by row. */}
          <div className="border-t border-line">
            <div className="flex h-8 items-center gap-2 border-b border-line bg-raise/40 px-4">
              <span className="text-[11px] font-semibold text-dim">Recent runs</span>
              {(data?.shadowTotal ?? 0) > 0 && (
                <span className="text-[10.5px] text-faint" title="A canary's shadow runs: the candidate version on production runs' input. Marked in the list, counted in no figure on this page.">
                  · {data!.shadowTotal} shadow run{data!.shadowTotal === 1 ? "" : "s"} on record
                </span>
              )}
              <span className="grow" />
              <Button size="sm" variant="quiet" href="/runs">
                All runs →
              </Button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2">
              {(data?.runs ?? []).slice(0, 10).map((r, i) => (
<RowOf key={r.id} what="This run" draw={() => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => open({ kind: "run", id: r.id })}
                  className={`focusable flex cursor-pointer items-center gap-2.5 border-b border-line px-4 py-2 text-left transition-colors hover:bg-raise/50 ${
                    i % 2 === 0 ? "sm:border-r" : ""
                  }`}
                >
                  <span className={`size-1.5 shrink-0 rounded-[2px] ${DOT_BG[r.state] ?? "bg-line-strong"}`} />
                  <span className="flex min-w-0 grow flex-col">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-[11.5px] font-medium text-fg"><Named id={r.system} /></span>
                      <RunSourceTag run={r} />
                      <ShadowMark run={r} />
                    </span>
                    <span className="truncate font-mono text-[9.5px] text-faint">
                      {r.state} · {fmtMs(r.ms)} · {runCost(r)}
                      {r.denials > 0 ? ` · ${r.denials} denied` : ""}
                    </span>
                  </span>
                  <span className="shrink-0 text-[9.5px] whitespace-nowrap text-ghost">{ago(r.at)}</span>
                </button>
              )} />
))}
            </div>
          </div>
        </section>
        </>)}

        {/* ── Right rail: what needs a person, and what is running. Two columns between 768 and 1280, one beside the estate above. ── */}
        <div className="grid grid-cols-1 content-start gap-4 md:grid-cols-2 xl:grid-cols-1">
          {data && (<>
          {/* Live now */}
          <section className="flex flex-col overflow-hidden rounded-md border border-line bg-surface">
            <PanelHead
              title="Live now"
              meta="runs in flight"
              pulse={Boolean(data?.live.length)}
            />
            {(data?.live ?? []).map((r) => (
<RowOf key={r.id} what="This run" draw={() => (
              <div key={r.id} className="flex items-center gap-3 border-b border-line px-3 py-2.5 last:border-b-0">
                <button
                  type="button"
                  onClick={() => open({ kind: "run", id: r.id })}
                  className="focusable flex min-w-0 grow cursor-pointer flex-col text-left"
                >
                  <span className="flex items-center gap-2">
                    <span className="truncate text-[12.5px] font-medium text-fg"><Named id={r.system} /></span>
                    <RunSourceTag run={r} />
                    {r.kill && <StoppingBadge kill={r.kill} />}
                    {r.stuck && <Status tone="warn">stuck</Status>}
                  </span>
                  <span className={`truncate font-mono text-[10px] ${r.stuck ? "text-warn" : "text-faint"}`}>
                    {r.id} · {ago(r.startedAt)}
                    {r.state === "suspended" ? " · at a gate, waiting on a person" : r.waitingOn ? ` · waiting on ${saidPlainly(r.waitingOn)}` : ""}
                  </span>
                </button>
                <KillButton id={r.id} busy={killing === r.id || killing === "*"} onKill={askKill} stopping={r.kill} mayStop={r.may_stop} />
              </div>
            )} />
))}
            {!data && !off && <p className="px-3 py-4 text-[12px] text-faint">Reading the process table…</p>}
            {off && <p className="px-3 py-4 text-[12px] text-faint">Not read.</p>}
            {data && !off && data.live.length === 0 && <p className="px-3 py-4 text-[12px] text-faint">Nothing in flight.</p>}
          </section>
          </>)}

          {/* The inbox: every gate waiting, as the approvals door lays it out.
              The attention queue above ranks what needs a person; this is
              where the gates themselves are answered, one at a time or several
              of one agent and shape together. */}
          <section className="flex flex-col overflow-hidden rounded-md border border-line bg-surface">
            <PanelHead
              title="Inbox"
              meta={picked.size ? (batchCheck.ok ? `${picked.size} ticked · answer them together${batchOverride.length ? ` · as a platform-admin override on ${batchOverride.length}` : ""}` : batchCheck.reason) : "run gates waiting for a person"}
              right={
                picked.size > 0 ? (
                  <BatchOpener count={picked.size} check={batchCheck} override={batchOverride} onOpen={() => setAnswering(pickedGates)} onClear={() => setPicked(new Set())} />
                ) : (gates?.length ?? 0) > 0 ? (
                  <Status tone="warn">{gates!.length} waiting</Status>
                ) : undefined
              }
            />
            <div className="max-h-[420px] overflow-y-auto">
              {(gates ?? []).map((g) => (
                <div key={g.run} className={`flex items-center gap-2.5 border-b border-line px-3 py-2.5 last:border-b-0 ${picked.has(g.run) ? "bg-raise/40" : ""}`}>
                  <Checkbox
                    aria-label={`Tick ${g.agent} · ${g.node}`}
                    checked={picked.has(g.run)}
                    onChange={(on) =>
                      setPicked((s) => {
                        const n = new Set(s);
                        if (on) n.add(g.run);
                        else n.delete(g.run);
                        return n;
                      })
                    }
                  />
                  <button
                    type="button"
                    onClick={() => open({ kind: "run", id: g.run })}
                    className="focusable flex min-w-0 grow cursor-pointer flex-col text-left"
                  >
                    <span className="flex items-center gap-2">
                      <span className="truncate text-[12.5px] font-medium text-fg"><Named id={g.agent} /></span>
                      <ShapeTag shape={g.shape} />
                      {/* A report gate (L8, second round): what the run wrote waits for this review. */}
                      {(g.control === "report" || g.deliverables.length > 0) && (
                        <Tag tone="warn">
                          report · {g.deliverables.length} deliverable{g.deliverables.length === 1 ? "" : "s"}
                        </Tag>
                      )}
                    </span>
                    <span className="truncate font-mono text-[10px] text-warn">
                      {g.asks ? g.asks.slice(0, 60) : `paused at ${g.node}`} · {ago(g.waiting_since)}
                    </span>
                    <span className="flex flex-wrap items-center gap-x-2 text-[10px] text-faint">
                      <span>{g.approvers.length ? g.approvers.join(", ") : "anyone"}</span>
                      <Deadline deadline={g.deadline} now={clock} />
                      {g.escalations > 0 && <span>escalated ×{g.escalations}</span>}
                    </span>
                    {/* Where it has been: first approvers, each role it walked to, and the latest step's when and why. */}
                    {g.escalations > 0 && (
                      <span className="truncate text-[10px] text-faint" title={[`first: ${historyOf(g).first.join(", ") || "not recorded"}`, ...g.escalation_history.map(stepLine)].join("\n")}>
                        {escalationPath(g)}
                        {lastMoved(g)}
                      </span>
                    )}
                  </button>
                  {/* Answering happens here. It used to link to the run page,
                      which is where a run is *started* — the one place a person
                      with a gate to answer should never be sent. */}
                  <Button permission="approve" size="sm" variant="solid" tone="warn" onClick={() => setAnswering([g])}>
                    {g.unreadable ? "Open" : "Answer"}
                  </Button>
                </div>
              ))}
              {gatesFailed && (
                <div className="px-3 py-3">
                  <Failure what="The inbox could not be read" message={gatesFailed} />
                </div>
              )}
              {gates && gates.length === 0 && !gatesFailed && <p className="px-3 py-4 text-[12px] text-faint">No gates open.</p>}
              {gates === null && <p className="px-3 py-4 text-[12px] text-faint">Reading the inbox…</p>}
            </div>
          </section>

          {data && (<>
          {/* Guardrails — the record of "no" */}
          <section className="flex flex-col overflow-hidden rounded-md border border-line bg-surface">
            <PanelHead title="Guardrails" meta={`policy in action, ${win}`} />
            <div className={off ? "hidden" : "grid grid-cols-3 divide-x divide-line"}>
              {[
                { label: "Denials", value: t?.denials7d ?? 0, tone: t?.denials7d ? "text-err" : "text-fg", drill: "denials" as const },
                { label: "Kills", value: t?.kills7d ?? 0, tone: t?.kills7d ? "text-err" : "text-fg", drill: "kills" as const },
                { label: "Gates answered", value: t?.gatesAnswered ?? 0, tone: "text-fg", drill: "gates" as const },
              ].map((g) => (
                <button
                  key={g.label}
                  type="button"
                  onClick={() =>
                    g.drill === "gates"
                      ? modal.open(<GateAnswers window={win} />, { title: `Gates answered · ${win}`, href: `/explore?${GATE_ANSWERS}&window=${win}`, size: "md" })
                      : open({ kind: "kpi", which: g.drill })
                  }
                  className="focusable flex cursor-pointer flex-col items-center gap-0.5 px-2 py-3 transition-colors hover:bg-raise/50"
                >
                  <span className={`tnum text-[18px] leading-none font-semibold ${g.tone}`}>{g.value}</span>
                  <span className="text-[10px] text-faint">{g.label}</span>
                </button>
              ))}
            </div>
          </section>

          {/* FinOps — the gateway's own balance, and the budget beside the burn */}
          <FinOpsPanel finops={data?.finops ?? null} window={win} onSaved={load} off={off} billingNotBuilt={Boolean(data?.not_built.billing)} />
          </>)}
        </div>
      </div>

      {data && (<>
      {/* ── The lower boards: one masonry flow. Columns pack panels by their
          real height — no panel is ever stretched to a neighbour's, so there
          is no void to stretch into. ── */}
      <div className="mt-4 gap-4 md:columns-2 xl:columns-3">
        <section className="mb-4 flex break-inside-avoid flex-col overflow-hidden rounded-md border border-line bg-surface">
          <PanelHead title="Activity" meta={`${cut("activity")?.days.length ?? 14} days — click a day`} right={
            <span className="flex items-center gap-2">
              <span className="tnum text-[10.5px] text-faint">{off ? "" : cut("activity")?.totals ? `${partialCost(cut("activity")!.totals.cost7d, cut("activity")!.totals.unpriced7d)} · ${wf("activity")}` : ""}</span>
              <WindowPick value={wf("activity")} onChange={(w) => tile("activity", w)} inherited={!cardWin.activity} />
            </span>
          } />
          {off ? (
            <p className="px-3 py-4 text-[12px] text-faint">Not read.</p>
          ) : (
            <ActivityChart days={cut("activity")?.days ?? []} selected={drill?.kind === "day" ? drill.day : null} onPick={(day) => open({ kind: "day", day })} />
          )}
        </section>

        <section className="mb-4 flex break-inside-avoid flex-col overflow-hidden rounded-md border border-line bg-surface">
          <PanelHead title="Model mix" meta={`${wf("mix")} — click a model`} right={<WindowPick value={wf("mix")} onChange={(w) => tile("mix", w)} inherited={!cardWin.mix} />} />
          <ModelMix off={off} models={cut("mix")?.models ?? []} colours={modelColour} onPick={(id) => open({ kind: "model", id })} selected={drill?.kind === "model" ? drill.id : null} />
        </section>

        {/* The intake: what external systems have posted, and who is draining it */}
        <section className="mb-4 flex break-inside-avoid flex-col overflow-hidden rounded-md border border-line bg-surface">
          <PanelHead
            title="Trigger queue"
            meta="external posts, by agent"
            pulse={Boolean(queue && Object.values(queue.agents).some((a) => (a.running ?? 0) > 0))}
            right={
              <span className="flex items-center gap-2">
                <span className="tnum text-[10.5px] text-faint">{queue && queueShown ? `${queue.workers.length} worker${queue.workers.length === 1 ? "" : "s"} live` : ""}</span>
                <Button size="sm" variant="solid" tone="neutral" onClick={toggleQueue} aria-expanded={queueShown} disabled={Boolean(queueUnserved) && !queueShown} title={queueUnserved ? `Not built on this service: ${queueUnserved}` : undefined}>
                  {queueShown ? "Hide" : "Show"}
                </Button>
              </span>
            }
          />
          {queueShown ? <QueuePanel queue={queue} error={queueError} unserved={queueUnserved} now={now} /> : <p className="px-4 py-3 text-[11.5px] text-faint">Select Show to see the queued posts.</p>}
          {/* The jobs themselves (L8, second round): a cancelled one with its reason, a dead letter, a shadow job, a canary's arm. */}
          {queue && queueShown && <ShownOnly><JobsList agents={Object.keys(queue.agents)} /></ShownOnly>}
        </section>

        {/* The optimizing triangle: cost, accuracy, time. Every model sits
            where its own evidence pulls it. */}
        <section className="mb-4 flex break-inside-avoid flex-col overflow-hidden rounded-md border border-line bg-surface">
          <TradeoffTriangle
            off={off}
            evalsWhy={data?.not_built.evals ?? ""}
            models={data?.models ?? []}
            runs={data?.runs ?? []}
            agents={data?.agents ?? []}
            colours={modelColour}
            selected={drill?.kind === "model" ? drill.id : null}
            onPick={(id) => open({ kind: "model", id })}
          />
        </section>

        {/* What the estate actually produced — files, not vibes */}
        <section className="mb-4 flex break-inside-avoid flex-col overflow-hidden rounded-md border border-line bg-surface">
          <PanelHead title="Artifacts" meta="what the runs wrote" />
          <div className="max-h-[260px] overflow-y-auto">
            {(data?.runs ?? [])
              .flatMap((r) => r.artifactNames.map((name) => ({ name, run: r })))
              .slice(0, 10)
              .map(({ name, run: r }, i) => (
                <div key={`${name}-${i}`} className="flex items-center gap-2.5 border-b border-line px-3 py-2 last:border-b-0">
                  <span className="grid size-6 shrink-0 place-items-center rounded-sm bg-raise text-dim">
                    <Icon name={name.endsWith(".json") ? "json" : "file"} size={12} />
                  </span>
                  {/* The file itself is downloaded from its run's page, where each file links to its deliverable. */}
                  <button
                    type="button"
                    onClick={() => open({ kind: "run", id: r.id })}
                    className="focusable flex min-w-0 grow cursor-pointer flex-col text-left"
                  >
                    <span className="truncate text-[11.5px] font-medium text-fg">{name}</span>
                    <span className="truncate font-mono text-[9.5px] text-faint">
                      <Named id={r.system} /> · {ago(r.at)}
                    </span>
                  </button>
                </div>
              ))}
            {off && (
              <p className="px-3 py-4 text-[12px] text-faint">
                {estateAnswer?.state === "pending" ? "Not built" : "Not read."}
              </p>
            )}
            {data && !off && !data.runs.some((r) => r.artifactNames.length) && <p className="px-3 py-4 text-[12px] text-faint">Nothing written yet.</p>}
          </div>
        </section>

        {/* Partner agents — A2A peers, as the peer registry holds them */}
        <section className="mb-4 flex break-inside-avoid flex-col overflow-hidden rounded-md border border-line bg-surface">
          <PanelHead title="Partner agents" meta="A2A peers, from the registry" />
          {/* No peer list in the answer: the platform's own reason when it names one, else that the list is missing. */}
          {data && data.peers === null && (
            <p className="px-3 py-4 text-[12px] leading-[1.55] text-faint">
              {data.not_built.peers ? "Not built" : "Not in the answer; see Tools, Sources and peers."}
            </p>
          )}
          {(data?.peers ?? []).map((p) => {
            const st = partnerStatus(p);
            return (
              <DrillLink
                key={`${p.name}@${p.url}`}
                href={`/configuration#peer-${encodeURIComponent(p.name)}`}
                title={p.title}
                subtitle={`Peer ${p.name}${p.agent ? ` · used by ${p.agent}` : ""}`}
                size="lg"
                modal={() => <ShownOnly><PeerDrill id={p.name} /></ShownOnly>}
                className="focusable flex items-center gap-2.5 border-b border-line px-3 py-2.5 transition-colors last:border-b-0 hover:bg-raise/50"
              >
                <span className={`size-2 shrink-0 rounded-full ${st.tone === "ok" ? "bg-ok" : st.tone === "warn" ? "bg-warn" : st.tone === "err" ? "bg-err" : "bg-line-strong"}`} aria-hidden />
                <span className="flex min-w-0 grow flex-col">
                  <span className="truncate text-[12px] font-medium text-fg">{p.title}</span>
                  <span className="truncate font-mono text-[9.5px] text-faint">
                    {p.name} · {p.url || "no URL"}
                    {p.agent ? ` · used by ${p.agent}` : ""}
                  </span>
                </span>
                <span className={`shrink-0 text-[10px] ${st.tone === "err" ? "text-err" : st.tone === "warn" ? "text-warn" : "text-ghost"}`}>{st.text}</span>
              </DrillLink>
            );
          })}
          {data && !regOff && data.peers !== null && data.peers.length === 0 && (
            <p className="px-3 py-4 text-[12px] leading-[1.55] text-faint">No peers yet; register one on Tools, Sources and peers.</p>
          )}
        </section>

        {/* Least-privilege posture */}
        <section className="mb-4 flex break-inside-avoid flex-col overflow-hidden rounded-md border border-line bg-surface">
          <PanelHead title="Least privilege" meta="what agents may do, and what is gated" />
          {regOff && <p className="px-3 py-4 text-[12px] leading-[1.55] text-faint">Not read.</p>}
          {data && !regOff && (
            <>
              <PostureBody posture={data.posture} onAgent={(id) => open({ kind: "agent", id })} />
            </>
          )}
        </section>

        {/* The ledger */}
        <section className="mb-4 flex break-inside-avoid flex-col overflow-hidden rounded-md border border-line bg-surface">
          <span title={data?.store || undefined}>
            <PanelHead title="Execution ledger" meta="append-only, exportable" />
          </span>
          <div className={off ? "hidden" : "grid grid-cols-3 divide-x divide-line border-b border-line"}>
            {[
              { label: "Entries", value: data ? String(data.ledger.entries) : "…" },
              { label: "Runs", value: data ? String(data.ledger.runs) : "…" },
              { label: "Last write", value: data ? ago(data.ledger.lastWrite) : "…" },
            ].map((x) => (
              <div key={x.label} className="flex flex-col items-center gap-0.5 px-1 py-2.5">
                <span className="tnum text-[16px] leading-none font-semibold text-fg">{x.value}</span>
                <span className="text-[9.5px] text-faint">{x.label}</span>
              </div>
            ))}
          </div>
          <p className="px-3 py-2.5 text-[11px] leading-[1.55] text-dim">One entry per model call, tool call, refusal, gate and kill.</p>
          <div className="border-t border-line px-3 py-2.5">
            <DownloadLink href="/api/logs">Download the ledger</DownloadLink>
          </div>
        </section>

      </div>
      </>)}


      {/* Stage-action feedback — the honest answer, or the receipt. */}
      {stageNotice && (
        <div className="fixed bottom-5 left-1/2 z-[80] -translate-x-1/2 rounded-md border border-line bg-surface px-4 py-2 text-[12px] text-fg elev-3 af-pop">
          {stageNotice}
        </div>
      )}

      {/* ── The drill-downs: primary records behind whatever was clicked, one modal per level ── */}
      {drill && data && (
        <Drawer
          stack={stack}
          level={0}
          data={data}
          colours={modelColour}
          onCloseFrom={closeFrom}
          onOpen={open}
          onKill={askKill}
          killing={killing}
          onAnswer={(runId) => {
            // The inbox dialog (components/approve.tsx) is drawn beneath the drill-down layer: the drill-downs close as it opens.
            if (answerRun(runId)) setStack([]);
          }}
        />
      )}
      {modal.element}

      {killAsk?.id && (
        <KillDialog
          title="Kill this run?"
          what={`${(data?.live ?? []).find((l) => l.id === killAsk.id)?.system ?? "run"} · ${killAsk.id}. It stops before its next step, with every run it started.`}
          confirm="Kill run"
          busy={killing !== null}
          onClose={() => setKillAsk(null)}
          onConfirm={(reason) => killAsk.id && kill(reason, killAsk.id)}
        />
      )}

      {/* Every run, the ticked agents' runs, or the lockdown: one form that shows the impact before it sends. */}
      {stopAsk && (
        <StopForm
          initial={stopAsk}
          agents={[...selected]}
          names={(id) => data?.agents.find((a) => a.id === id)?.name ?? fleetAgents?.find((a) => a.id === id)?.name ?? id}
          lockdown={lockdown}
          onClose={() => setStopAsk(null)}
          onDone={(o) => {
            if (o.scope === "lockdown") setLockdownState(o.state);
            if (o.scope === "agents") setSelected(new Set());
            reloadFleet();
            notice(stopNotice(o));
            load();
          }}
        />
      )}

      {answering && (
        <ApproveDialog
          gates={answering}
          readings={answering.length > 1 && batchServed.state === "ok" ? batchServed.readings : undefined}
          onClose={() => setAnswering(null)}
          onAnswered={() => {
            setPicked(new Set());
            reloadGates();
            load();
          }}
        />
      )}
    </div>
  );
}

/* ═══════════════════ pieces ═══════════════════ */

/** FinOps: what the model calls recorded as spent over the window, and a budget to burn
    against. Spend is the recorded cost of each priced call; a call on a model with no price
    set is counted apart, never as $0. Reading a cloud bill is not built. */
function FinOpsPanel({
  finops,
  window,
  onSaved,
  billingNotBuilt,
  off = false,
}: {
  finops: ControlData["finops"] | null;
  window: Win;
  onSaved: () => void;
  /** The platform names reading a cloud bill as not built (`not_built.billing`). */
  billingNotBuilt: boolean;
  /** The estate was not read: no figure is shown for a spend that was not read. */
  off?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [period, setPeriod] = useState<"day" | "week" | "month">("month");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  /* The amount field takes focus once the dialog is up, a tick after the dialog focuses its own panel. */
  const budgetInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!editing) return;
    const t = setTimeout(() => {
      budgetInput.current?.focus();
      budgetInput.current?.select();
    }, 0);
    return () => clearTimeout(t);
  }, [editing]);
  const spend = finops?.spend7d ?? null;
  // The budget is a rate (so much per period). The window's spend is compared
  // to the budget scaled to the window: $5 a day is $150 over 30 days, and
  // an "all time" window is scaled to however many days it actually spans.
  const state = finops?.budgetState ?? null;
  const per = finops?.budget != null && finops.period ? finops.period : null;
  // One clock reading per mount: the window's span must not move between renders.
  const [now] = useState(() => Date.now());
  const windowDays = window === "all" ? Math.max(1, (now - new Date(state?.since ?? now).getTime()) / 86_400_000) : winMs(window) / 86_400_000;
  const windowBudget = per && finops?.budget != null ? (finops.budget * windowDays) / PERIOD_DAYS[per] : null;
  const burnPct = windowBudget && spend !== null ? Math.min(100, (spend / Math.max(0.01, windowBudget)) * 100) : null;
  const usedPct = state?.used != null ? Math.round(state.used * 100) : null;

  return (
    <section className="flex flex-col overflow-hidden rounded-md border border-line bg-surface">
      <PanelHead title="Costs" meta="recorded spend vs budget" />
      {off && <p className="border-b border-line px-3 py-3 text-[12px] text-faint">Not read.</p>}
      <div className={off ? "hidden" : "grid grid-cols-2 divide-x divide-line border-b border-line"}>
        {[
          { label: [`Recorded · ${window}`, unpricedLine(finops?.unpriced7d ?? 0)].filter(Boolean).join(" · "), value: fmtCost(spend), tone: "text-fg" },
          { label: per ? `Budget · per ${PERIOD_LABEL[per]}` : "Budget", value: finops?.budget != null ? `$${finops.budget.toFixed(2)}` : "Not set", tone: state?.exceeded ? "text-err" : "text-fg" },
        ].map((x) => (
          <div key={x.label} className="flex flex-col items-center gap-0.5 px-1 py-2.5">
            <span className={`tnum text-[15px] leading-none font-semibold ${x.tone}`}>{x.value}</span>
            <span className="text-[9.5px] text-faint">{x.label}</span>
          </div>
        ))}
      </div>
      {state && per && finops?.budget != null && (
        <div className={`flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b border-line px-3 py-2 text-[10.5px] ${state.exceeded ? "text-err" : "text-faint"}`}>
          <span className="font-medium">{state.exceeded === true ? "Budget exhausted · new runs are refused" : state.exceeded === null ? `This ${PERIOD_LABEL[per]} so far: whether it is spent is unknown` : `This ${PERIOD_LABEL[per]} so far`}</span>
          <span className="tnum" title={state.unknown_why ?? undefined}>{state.spent === null ? "spent: unknown" : `${state.exceeded === null ? "at least " : ""}${fmtCost(state.spent)}`} of ${finops.budget.toFixed(2)}{usedPct !== null ? ` · ${usedPct}%` : ""}</span>
          {state.remaining !== null && state.exceeded === false && <span className="tnum">{fmtCost(Math.max(0, state.remaining))} left</span>}
          {state.unpriced > 0 && <span className={state.unknown_why ? "text-warn" : undefined}>{unpricedLine(state.unpriced)}</span>}
        </div>
      )}
      {burnPct !== null && windowBudget !== null && (
        <div className="flex flex-col gap-1 px-3 pt-2.5">
          <span className="flex justify-between text-[10px] text-faint">
            <span>{window} spend vs {fmtCost(windowBudget)} ({`$${finops!.budget!.toFixed(2)} per ${PERIOD_LABEL[per!]}`} scaled to {window})</span>
            <span className="tnum">{burnPct.toFixed(0)}%</span>
          </span>
          <span className="h-1.5 w-full overflow-hidden rounded-full bg-raise">
            <span
              className={`block h-full rounded-full ${burnPct >= 90 ? "bg-err" : burnPct >= 60 ? "bg-warn" : "bg-ok"}`}
              style={{ width: `${burnPct}%` }}
            />
          </span>
        </div>
      )}
      <div className="flex items-center gap-2 px-3 py-2.5">
        <Button
          size="sm"
          variant="solid"
          tone="neutral"
          permission="configure"
          onClick={() => {
            setValue(finops?.budget != null ? String(finops.budget) : "");
            setPeriod(finops?.period ?? "month");
            setSaveError("");
            setEditing(true);
          }}
        >
          {finops?.budget != null ? "Change budget" : "Set a budget"}
        </Button>
        <span className="grow" />
        <span className="truncate text-[10px] text-faint" title={billingNotBuilt ? "Reading the cloud bill is not built yet: the figures above are what the model calls recorded." : undefined}>
          Cloud bill: {billingNotBuilt ? "not read yet" : "—"}
        </span>
      </div>
      {/* The budget is set in a dialog over the panel; a refusal is shown in it and it stays open: nothing is closed as if it were saved. */}
      {editing && (
        <DrillModal title={finops?.budget != null ? "Change budget" : "Set a budget"} size="md" onClose={() => !saving && setEditing(false)}>
          <div className="flex flex-col gap-3 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={budgetInput}
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder="budget, USD"
                inputMode="decimal"
                aria-label="Budget, USD"
                className="focusable h-8 w-36 rounded-sm border border-line bg-canvas px-2 text-[12px] text-fg placeholder:text-ghost"
              />
              <span className="text-[11.5px] text-faint">per</span>
              <div className="w-28">
                <Pick value={period} onChange={setPeriod} options={[{ value: "day", label: "day" }, { value: "week", label: "week" }, { value: "month", label: "month" }]} aria-label="Budget period" />
              </div>
            </div>
            {saveError && <Failure inline message={saveError} />}
            <div className="flex flex-wrap justify-end gap-2">
              <Button size="sm" variant="solid" tone="neutral" disabled={saving} onClick={() => setEditing(false)}>
                Cancel
              </Button>
              <Button
                size="sm"
                variant="solid"
                tone="ink"
                permission="configure"
                loading={saving}
                onClick={async () => {
                  const n = Number(value);
                  if (!Number.isFinite(n) || n < 0) return;
                  setSaving(true);
                  setSaveError("");
                  try {
                    // A refusal is shown and the editor stays open: nothing is closed as if it were saved.
                    waits(await sendJson("POST", "/api/control", { budget_usd: n, period }));
                    setEditing(false);
                    onSaved();
                  } catch (e) {
                    // Shell's ApiError carries the service's sentence, or the status and the address; no answer at all says so.
                    setSaveError((e as Error).message);
                  } finally {
                    setSaving(false);
                  }
                }}
              >
                Set
              </Button>
            </div>
          </div>
        </DrillModal>
      )}
    </section>
  );
}

/** Log export: every run's journal as one download. The audit trail is also forwarded as
    it is written when the deployment names a destination; nothing here configures that. */
function LogExport() {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const ref = useDismiss<HTMLDivElement>(open, close);

  return (
    <div ref={ref} className="relative">
      <Button size="sm" variant="solid" tone="neutral" onClick={() => setOpen((v) => !v)}>
        Export logs
      </Button>
      {open && (
        <div className="absolute top-full right-0 z-40 mt-1.5 flex w-72 max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-md border border-line bg-surface elev-3 af-pop max-sm:right-auto max-sm:left-0">
          <a
            href="/api/logs"
            download
            onClick={() => setOpen(false)}
            className="focusable flex items-center gap-2.5 border-b border-line px-3 py-2.5 transition-colors hover:bg-raise/60"
          >
            <span className="grid size-7 shrink-0 place-items-center rounded-md bg-raise text-fg">
              <Icon name="file" size={13} />
            </span>
            <span className="flex min-w-0 flex-col">
              <span className="text-[12.5px] font-semibold text-fg">Download the ledger</span>
              <span className="text-[10.5px] text-faint">Every run&rsquo;s entries, one per line (NDJSON)</span>
            </span>
          </a>
          <p className="px-3 py-2 text-[10px] leading-[1.5] text-faint">Forwarded live when log forwarding is set up for this deployment.</p>
        </div>
      )}
    </div>
  );
}

/** A kill switch that names its consequence before it fires: the click opens
    the kill dialog, which asks for the reason the journal will carry. */
export function KillButton({
  id,
  label = "Kill",
  busy,
  onKill,
  stopping = null,
  mayStop,
}: {
  id: string;
  label?: string;
  busy: boolean;
  onKill: (id: string) => void;
  /** A stop asked for the run and not yet carried out: the button is off, saying why on hover (a disabled button takes no hover itself). */
  stopping?: KillInfo | null;
  /** The service's word on whether this person may stop this run. */
  mayStop?: boolean;
}) {
  const { session, loaded } = useSession();
  if (loaded && !mayStopRun(session, mayStop)) return null;
  if (stopping) {
    return (
      <span title={ALREADY_STOPPING} className="inline-flex">
        <Button size="sm" variant="solid" tone="err" disabled title={ALREADY_STOPPING}>
          {label}
        </Button>
      </span>
    );
  }
  return (
    <Button size="sm" variant="solid" tone="err" loading={busy} disabled={!loaded} onClick={() => onKill(id)}>
      {label}
    </Button>
  );
}

/** A run in flight with a stop asked and not yet carried out: amber "Stopping", who asked on hover. */
function StoppingBadge({ kill }: { kill: KillInfo }) {
  return (
    <span title={stoppingTitle(kill)} className="inline-flex">
      <Status tone="warn">Stopping</Status>
    </span>
  );
}

function PanelHead({ title, meta, right, pulse }: { title: string; meta?: string; right?: React.ReactNode; pulse?: boolean }) {
  return (
    <div data-hue={hueFor(title)} className="flex min-h-9 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-line bg-raise/55 px-3 py-1">
      <span className="flex min-w-0 flex-[1_1_8rem] items-center gap-2">
        <span className="shrink-0 text-[12px] font-semibold whitespace-nowrap">{title}</span>
        {pulse && (
          <span className="relative flex size-2 shrink-0">
            <span className="absolute inline-flex size-2 animate-ping rounded-full bg-run opacity-60" />
            <span className="relative inline-flex size-2 rounded-full bg-run" />
          </span>
        )}
        {meta && <span className="min-w-0 truncate text-[11px] text-faint" title={meta}>{meta}</span>}
      </span>
      {right && <span className="ml-auto flex max-w-full shrink-0 flex-wrap items-center justify-end gap-2 whitespace-nowrap">{right}</span>}
    </div>
  );
}

function Kpi({
  label,
  value,
  sub,
  tone,
  spark,
  active,
  onOpen,
  win,
  onWin,
  off = false,
}: {
  /** The figure was not read: the tile says so, shows no figure and opens nothing. */
  off?: boolean;
  label: string;
  value: string;
  sub: string;
  tone?: "run" | "warn" | "err";
  spark?: number[];
  active: boolean;
  onOpen: () => void;
  /** The tile's own window; clicking the chip cycles it without opening the drill. */
  win?: Win;
  onWin?: () => void;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={off ? undefined : onOpen}
      onKeyDown={(e) => {
        if (off) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen();
        }
      }}
      aria-pressed={active}
      aria-disabled={off || undefined}
      className={`focusable -mr-px -mb-px flex flex-col gap-1 border-r border-b border-line px-3 py-2.5 text-left transition-colors ${
        off ? "" : active ? "cursor-pointer bg-raise/80" : "cursor-pointer hover:bg-raise/50"
      }`}
    >
      <span className="flex items-center gap-1.5">
        <span className="truncate text-[10.5px] text-faint">{label}</span>
        {win && (
          <button
            type="button"
            title="Click to change this tile's window"
            onClick={(e) => {
              e.stopPropagation();
              onWin?.();
            }}
            className="focusable relative rounded-[3px] border border-line bg-canvas px-1 font-mono text-[9px] leading-[14px] text-dim before:absolute before:-inset-x-1.5 before:-inset-y-2.5 before:content-[''] hover:border-line-strong hover:text-fg sm:before:hidden"
          >
            {win}
          </button>
        )}
      </span>
      <span className="flex items-end justify-between gap-2">
        {off ? (
          <span className="flex h-[22px] items-center text-[12px] text-faint">Not connected</span>
        ) : (
          <span
            className="tnum text-[22px] leading-none font-semibold tracking-[-0.02em]"
            style={tone ? { color: `var(--color-${tone})` } : undefined}
          >
            {value}
          </span>
        )}
        {!off && spark && spark.some((v) => v > 0) && (
          <Sparkline points={spark} tone={tone ?? "run"} width={52} height={16} area={false} />
        )}
      </span>
      <span className="truncate text-[10px] text-ghost" title={off ? undefined : sub}>{off ? "\u00a0" : sub}</span>
    </div>
  );
}

function ActivityChart({
  days,
  selected,
  onPick,
}: {
  days: DayRow[];
  selected: string | null;
  onPick: (day: string) => void;
}) {
  const maxRuns = Math.max(1, ...days.map((d) => d.runs));
  const knownCosts = days.filter((d) => d.cost !== null).map((d) => d.cost as number);
  const maxCost = Math.max(0.01, ...knownCosts);
  // The day under the pointer, else the picked day: its figures sit in the
  // footer rather than in a tooltip, so they are on the page for everyone.
  const [hover, setHover] = useState<string | null>(null);
  const shown = days.find((d) => d.day === (hover ?? selected)) ?? null;
  const readout = (d: DayRow) =>
    `${d.day} · ${d.runs} run${d.runs === 1 ? "" : "s"}${d.cost !== null || d.unpricedCalls ? ` · ${partialCost(d.cost, d.unpricedCalls)}` : ""}${d.kills ? ` · ${d.kills} killed` : ""}`;
  return (
    <div className="flex flex-col">
      <div className="relative px-3 pt-4">
        <div className="flex items-end gap-[3px]" style={{ height: 92 }}>
          {days.map((d) => (
            <button
              key={d.day}
              type="button"
              onClick={() => onPick(d.day)}
              aria-pressed={selected === d.day}
              aria-label={readout(d)}
              onMouseEnter={() => setHover(d.day)}
              onMouseLeave={() => setHover(null)}
              onFocus={() => setHover(d.day)}
              onBlur={() => setHover(null)}
              className="group focusable flex h-full grow cursor-pointer items-end"
            >
              <span
                className={`w-full rounded-t-[2px] transition-colors ${
                  selected === d.day ? "bg-run" : "bg-run/60 group-hover:bg-run/90"
                }`}
                style={{ height: `${Math.max(d.runs ? 6 : 1.5, (d.runs / maxRuns) * 100)}%` }}
              />
            </button>
          ))}
        </div>
        {/* Cost overlay — drawn only over days whose cost is actually known. */}
        <svg className="pointer-events-none absolute inset-x-3 top-4" style={{ height: 92 }} preserveAspectRatio="none" viewBox={`0 0 ${days.length * 10} 92`} aria-hidden>
          <polyline
            fill="none"
            stroke="var(--color-warn)"
            strokeWidth="1.5"
            strokeLinejoin="round"
            points={days
              .map((d, i) => (d.cost === null ? null : `${i * 10 + 5},${92 - (d.cost / maxCost) * 80 - 4}`))
              .filter(Boolean)
              .join(" ")}
          />
        </svg>
      </div>
      <div className="flex justify-between px-3 pt-1 pb-2">
        <span className="font-mono text-[9.5px] text-ghost">{days[0]?.day.slice(5)}</span>
        <span className="flex items-center gap-1.5 text-[9.5px] text-ghost">
          <span className="inline-block h-px w-3 bg-warn" /> cost
        </span>
        <span className="font-mono text-[9.5px] text-ghost">today</span>
      </div>
      <p className="tnum truncate border-t border-line px-3 py-1.5 text-[10.5px] text-faint" aria-live="polite">
        {shown ? readout(shown) : "Point at a day for its runs and cost; click to open them."}
      </p>
    </div>
  );
}

function ModelMix({
  models,
  colours,
  selected,
  onPick,
  off = false,
}: {
  /** The estate was not read: the panel says what it holds, and shows no figure. */
  off?: boolean;
  models: ModelRow[];
  /** Each model's one colour on the page (`modelColours`), shared with the triangles. */
  colours: Map<string, string>;
  selected: string | null;
  onPick: (id: string) => void;
}) {
  const total = Math.max(1, models.reduce((s, m) => s + m.tokens, 0));
  const unpriced = models.reduce((s, m) => s + m.unpricedCalls, 0);
  if (off) return <p className="px-3 py-4 text-[12px] text-faint">Not read.</p>;
  if (!models.length) return <p className="px-3 py-4 text-[12px] text-faint">No model calls in this window.</p>;
  return (
    <div className="flex flex-col gap-2.5 p-3">
      <div className="flex h-2 w-full gap-px overflow-hidden rounded-full">
        {models.map((m) => (
          <span
            key={m.model}
            title={`${m.model} · ${fmtTokens(m.tokens)} tokens`}
            style={{ width: `${Math.max(1.5, (m.tokens / total) * 100)}%`, background: colours.get(m.model) ?? "var(--t-fg-4)" }}
          />
        ))}
      </div>
      <p className="text-[10.5px] text-faint">
        Tokens and recorded spend per model{unpriced ? `; ${unpricedLine(unpriced)}` : ""}.
      </p>
      <div className="flex flex-col">
        {models.map((m) => (
          <button
            key={m.model}
            type="button"
            onClick={() => onPick(m.model)}
            aria-pressed={selected === m.model}
            className={`focusable -mx-1 flex cursor-pointer items-center gap-2 rounded-sm px-1 py-1.5 text-left transition-colors ${
              selected === m.model ? "bg-raise/80" : "hover:bg-raise/50"
            }`}
          >
            <span className="size-2 shrink-0 rounded-[2px]" style={{ background: colours.get(m.model) ?? "var(--t-fg-4)" }} />
            <span className="min-w-0 grow truncate font-mono text-[11px] text-fg">{m.model}</span>
            <span className="tnum shrink-0 text-[10.5px] text-dim">{fmtTokens(m.tokens)}</span>
            <span className={`tnum min-w-14 shrink-0 text-right text-[10.5px] ${m.unpricedCalls ? "text-warn" : "text-mist"}`}>{partialCost(m.cost, m.unpricedCalls)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/* ═══════════════════ the drill-downs ═══════════════════ */

/** The page a drill-down's thing has, for its modal's Go to page: a run opens its theater, an agent its configuration. */
function drillHref(drill: Drill, data: ControlData, agentRecord: (id: string) => string | undefined): string | undefined {
  if (drill.kind === "agent" || drill.kind === "versions") return agentRecord(drill.id);
  if (drill.kind === "run") return `/runs?id=${encodeURIComponent(drill.id)}`;
  if (drill.kind === "span") return `/runs?id=${encodeURIComponent(drill.run)}`;
  if (drill.kind === "kpi" && drill.which === "denials") return `/explore?kind=refusal&window=${data.window}`;
  // Every other figure's records have a page of their own (the drill-down convention: the modal first, Go to page second).
  if (drill.kind === "kpi") return KPI_PAGE[drill.which];
  return undefined;
}

const KPI_PAGE: Record<string, string> = {
  deployed: "/workloads", active: "/runs", pending: "/approvals", runs: "/runs", spend: "/finops", time: "/runs", kills: "/runs",
};

/**
 * One level of the drill-down stack, as a modal over the room, with the level above it drawn inside: each
 * level is its own modal, so Escape, a click on the backdrop or Close shuts the top one and leaves the one
 * beneath (components/drill.tsx).
 */
function Drawer({
  stack,
  level,
  data,
  colours,
  onCloseFrom,
  onOpen,
  onKill,
  killing,
  onAnswer,
}: {
  stack: Drill[];
  level: number;
  data: ControlData;
  /** Each model's one colour on the page (`modelColours`). */
  colours: Map<string, string>;
  /** Shut this level and every level above it. */
  onCloseFrom: (level: number) => void;
  onOpen: (d: Drill) => void;
  onKill: (id: string) => void;
  killing: string | null;
  onAnswer: (runId: string) => void;
}) {
  const drill = stack[level];
  const agentLink = useAgentLinks();
  // The trace loads beside the drill rather than inside it: renderDrill is a
  // pure function of what is already known, and a waterfall needs a fetch.
  const runInView = drill.kind === "run" ? drill.id : drill.kind === "span" ? drill.run : null;
  const { trace, state: traceState, failure: traceAnswer } = useTrace(runInView);
  // Why the trace was not read, in the platform's words: a failed read is never "no journal".
  const traceFailure = !traceAnswer ? "" : traceAnswer.state === "pending" ? `not built: ${traceAnswer.door.method} ${traceAnswer.door.path}` : traceAnswer.state === "error" ? traceAnswer.message : "";
  const names = useNames();
  const refusals = useRefusals(drill.kind === "kpi" && drill.which === "denials", data.window);
  const { title, body } = renderDrill(drill, data, onOpen, onKill, killing, trace, traceState, refusals, onAnswer, traceFailure, colours, names);
  return (
    <DrillModal title={title} href={drillHref(drill, data, (id) => agentLink(id).href ?? undefined)} size="md" onClose={() => onCloseFrom(level)}>
      {body}
      {level + 1 < stack.length && (
        <Drawer
          key={level + 1}
          stack={stack}
          level={level + 1}
          data={data}
          colours={colours}
          onCloseFrom={onCloseFrom}
          onOpen={onOpen}
          onKill={onKill}
          killing={killing}
          onAnswer={onAnswer}
        />
      )}
    </DrillModal>
  );
}

const STAGE_TONE: Record<string, "ok" | "warn" | "err" | "neutral"> = { ok: "ok", warn: "warn", err: "err" };

/** One lifecycle stage of an agent, from its spine as the page read it (`GET /api/agents/{id}/lifecycle`): reached or not, by whom and when, and what its record says. */
function StageDetail({ stage, spine, error }: { stage: StageName; spine: Lifecycle | undefined; error: string }) {
  if (!spine) {
    return error ? <Failure className="m-4" what="The lifecycle could not be read" message={error} /> : <p className="px-4 py-3 text-[11.5px] text-faint">Reading the spine…</p>;
  }
  const st = spineOf(spine).find((x) => x.stage === stage);
  if (!st) return <p className="px-4 py-3 text-[12px] text-faint">The spine has no {STAGE_LABEL[stage]} stage.</p>;
  return (
    <div className="flex flex-col">
      <Fact k="Stage" v={<Status tone={STAGE_TONE[st.tone] ?? "neutral"}>{st.lit ? (st.tone === "past" ? "reached, no longer holds" : "reached") : "not reached"}</Status>} />
      {st.lit && <Fact k="Recorded" v={st.who || "—"} />}
      {st.note && <Fact k="Record" v={<span className="font-normal">{st.note}</span>} />}
      {!st.lit && <Fact k="Waiting on" v={<span className="font-normal">{st.needs || "—"}</span>} />}
      {st.now && <Fact k="Now" v="the digest stands here" />}
      <Fact k="Version" v={spine.version === null ? "—" : String(spine.version)} />
      <Fact k="Digest" v={spine.digest ? <Mono className="text-[10.5px]">{spine.digest.slice(0, 12)}</Mono> : "—"} />
      {spine.retired && <Fact k="Retired" v={<span className="font-normal">{spine.retired.reason}{spine.retired.replacement ? ` · replaced by ${spine.retired.replacement}` : ""}</span>} />}
    </div>
  );
}

/** Explore's filter for the gates a person answered: the figure behind the Gates answered tile. */
const GATE_ANSWERS = "kind=gate&outcome=approved,refused,answered";

/** A gate entry as Explore answers it, as far as the gates-answered drill reads it. */
interface GateEntry {
  id: string;
  run: string | null;
  agent: string;
  node: string;
  outcome: string;
  actor: string;
  title: string;
  detail: string;
  at: string;
}

/** The gates answered in the window (`GET /api/explore?kind=gate&outcome=approved,refused,answered`), newest first. */
function GateAnswers({ window }: { window: Win }) {
  const [read, setRead] = useState<{ rows: GateEntry[]; total: number; error: string } | null>(null);
  useEffect(() => {
    let stop = false;
    getJson<{ entries?: GateEntry[]; total?: number; error?: string } | null>(`/api/explore?${GATE_ANSWERS}&window=${window}&limit=200`)
      .then((body) => {
        if (!body || !Array.isArray(body.entries)) throw new Error("GET /api/explore answered without the entries.");
        if (!stop) setRead({ rows: body.entries, total: body.total ?? body.entries.length, error: "" });
      })
      .catch((e: Error) => !stop && setRead({ rows: [], total: 0, error: e.message }));
    return () => {
      stop = true;
    };
  }, [window]);
  if (read === null) return <p className="px-4 py-3 text-[11.5px] text-faint">Reading the journals…</p>;
  if (read.error) return <Failure className="m-4" what="The gate answers could not be read" message={read.error} />;
  if (!read.rows.length) return <p className="px-4 py-4 text-[12px] text-faint">No gate was answered in this window.</p>;
  return (
    <div className="flex flex-col">
      {read.total > read.rows.length && <p className="border-b border-line px-4 py-2 text-[10.5px] text-faint">The newest {read.rows.length} of {read.total}.</p>}
      {read.rows.map((x, i) => (
        <div key={`${x.id}-${i}`} className="flex flex-col gap-1 border-b border-line px-4 py-2.5 last:border-0">
          <span className="flex flex-wrap items-center gap-2">
            <Status tone={x.outcome === "refused" ? "err" : x.outcome ? "ok" : "neutral"}>{x.outcome || "—"}</Status>
            <span className="min-w-0 grow truncate text-[12px] text-fg">{x.title || "—"}</span>
          </span>
          {x.detail && <span className="text-[11.5px] leading-[1.5] text-mist">{x.detail}</span>}
          <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[10.5px] text-faint">
            <span>{x.agent ? <Named id={x.agent} /> : "—"}</span>
            {x.node && <Mono className="text-[10px]">{x.node}</Mono>}
            {x.actor && <span>by {x.actor}</span>}
            {x.run && (
              <DrillLink href={`/runs?id=${encodeURIComponent(x.run)}`} className="focusable rounded-sm font-mono text-dim hover:underline">
                {x.run}
              </DrillLink>
            )}
            <span className="grow" />
            <span>{ago(x.at)}</span>
          </span>
        </div>
      ))}
    </div>
  );
}

function RunList({
  runs,
  onOpen,
  empty,
}: {
  runs: RunRow[];
  onOpen: (d: Drill) => void;
  empty: string;
}) {
  if (!runs.length) return <p className="px-4 py-5 text-[12px] text-faint">{empty}</p>;
  return (
    <div className="flex flex-col">
      {runs.map((r) => (
        <button
          key={r.id}
          type="button"
          onClick={() => onOpen({ kind: "run", id: r.id })}
          className="focusable flex cursor-pointer items-center gap-2.5 border-b border-line px-4 py-2.5 text-left transition-colors last:border-b-0 hover:bg-raise/50"
        >
          <span className={`size-1.5 shrink-0 rounded-[2px] ${DOT_BG[r.state] ?? "bg-line-strong"}`} />
          <span className="flex min-w-0 grow flex-col">
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="truncate text-[12px] font-medium text-fg"><Named id={r.system} /></span>
              <RunSourceTag run={r} />
                      <ShadowMark run={r} />
            </span>
            <span className="truncate font-mono text-[9.5px] text-faint">
              {r.state} · {fmtMs(r.ms)} · {runCost(r)}
              {r.denials > 0 ? ` · ${r.denials} denied` : ""}
            </span>
          </span>
          <span className="shrink-0 text-[10px] whitespace-nowrap text-ghost">{ago(r.at)}</span>
        </button>
      ))}
    </div>
  );
}

/** Said above a drill list when the estate read carried only the newest runs (the figures still count every run). */
function TruncatedNote({ data }: { data: ControlData }) {
  const prod = productionRuns(data.runs).length;
  if (prod >= data.runsTotal) return null;
  return (
    <p className="border-b border-line px-4 py-2 text-[10.5px] text-faint">
      Newest {prod} of {data.runsTotal} runs.
    </p>
  );
}

function Fact({ k, v, tone }: { k: string; v: React.ReactNode; tone?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-line px-4 py-2">
      <span className="text-[11.5px] text-faint">{k}</span>
      <span className={`tnum text-[12.5px] font-medium ${tone ?? "text-fg"}`}>{v}</span>
    </div>
  );
}

function renderDrill(
  drill: Drill,
  data: ControlData,
  onOpen: (d: Drill) => void,
  onKill: (id: string) => void,
  killing: string | null,
  trace: import("./waterfall").Trace | null,
  traceState: "idle" | "loading" | "failed",
  refusals: { rows: Refusal[]; total: number; error: string } | null,
  onAnswer: (runId: string) => void,
  traceFailure = "",
  colours: Map<string, string> = new Map(),
  names: ReturnType<typeof useNames> = new Map(),
): { title: string; body: React.ReactNode } {
  const dot = (model: string) => <span className="size-2 shrink-0 rounded-[2px]" style={{ background: colours.get(model) ?? "var(--t-fg-4)" }} />;
  // The drills stand behind production's figures: a canary's shadow runs are in none of them.
  const runs = productionRuns(data.runs);

  if (drill.kind === "span") {
    return { title: drill.span.name, body: <SpanDetail span={drill.span} /> };
  }

  if (drill.kind === "run") {
    // One run opened by id: a shadow run listed (and marked) under Recent runs opens too; only the lists behind figures leave shadows out.
    const r = data.runs.find((x) => x.id === drill.id);
    const isLive = data.live.some((l) => l.id === drill.id);
    if (!r && isLive) {
      const l = data.live.find((x) => x.id === drill.id)!;
      return {
        title: `Run · ${displayIn(names, l.system)}`,
        body: (
          <div className="flex flex-col">
            <Fact
              k="State"
              v={
                <span className="flex items-center gap-2">
                  {l.kill ? <StoppingBadge kill={l.kill} /> : l.state === "suspended" ? <Status tone="warn">at a gate</Status> : <Status tone="run">running</Status>}
                  <RunSourceTag run={l} />
                </span>
              }
            />
            {l.stuck && (
              <Fact
                k="Stuck"
                v={`${l.step || "this step"} has run ${fmtMs(l.stepMs ?? null)}, past its p95 of ${fmtMs(l.stepP95Ms ?? null)}${l.waitingOn ? ` · waiting on ${saidPlainly(l.waitingOn)}` : ""}`}
                tone="text-warn"
              />
            )}
            {!l.stuck && l.waitingOn && <Fact k="Waiting on" v={saidPlainly(l.waitingOn)} />}
            <Fact k="Started" v={ago(l.startedAt)} />
            <Fact k="Run file" v={<Mono className="text-[10px]">{l.id}</Mono>} />
            {l.source === "sdk" && <RunAgents runId={l.id} live className="border-b border-line px-4 py-2.5" />}
            <div className="flex gap-2 px-4 py-3">
              {/* The run itself, followed live with its kill switch and steering, is behind "Go to page". */}
              <KillButton id={l.id} label="Kill this run" busy={killing === l.id || killing === "*"} onKill={onKill} stopping={l.kill} mayStop={l.may_stop} />
            </div>
            <p className="px-4 pb-4 text-[11px] leading-[1.5] text-faint">Still running; the full record lands when it settles.</p>
          </div>
        ),
      };
    }
    if (!r) return { title: "Run", body: <p className="px-4 py-5 text-[12px] text-faint">This run has no record yet.</p> };
    return {
      title: `Run · ${displayIn(names, r.system)}`,
      body: (
        <div className="flex flex-col">
          <Fact
            k="State"
            v={(() => {
              // Still in flight with a stop asked and not yet carried out (from the live read): "Stopping".
              const stopping = data.live.find((x) => x.id === r.id)?.kill;
              return stopping ? <StoppingBadge kill={stopping} /> : <Status tone={STATE_TONE[r.state] ?? "queue"}>{r.state}</Status>;
            })()}
          />
          {r.state === "killed" && <Fact k="Control" v={<ControlRef control={KILL_CONTROL} size="md" />} />}
          {r.denials > 0 && (
            <Fact
              k="Refused by"
              v={
                <span className="flex flex-wrap gap-1">
                  {[...new Set((trace?.spans ?? []).filter((sp) => sp.control && sp.level === "ERROR").map((sp) => String(sp.control)))].map((c) => (
                    <ControlRef key={c} control={c} size="md" />
                  ))}
                </span>
              }
            />
          )}
          {r.suspendedAt && <Fact k="Waiting at" v={stamp(r.suspendedAt) || r.suspendedAt} tone="text-warn" />}
          <Fact k="When" v={ago(r.at)} />
          <Fact k="Duration" v={fmtMs(r.ms)} />
          <Fact k="Cost" v={r.cost !== null ? fmtCost(r.cost) : `${fmtCost(r.priced)} priced · ${unpricedLine(r.unpricedCalls)}`} tone={r.cost === null ? "text-warn" : undefined} />
          <Fact k="Tokens" v={`${fmtTokens(r.tokens.in)} in · ${fmtTokens(r.tokens.out)} out`} />
          <Fact k="Calls" v={`${r.modelCalls} model · ${r.toolCalls} tool`} />
          {r.artifacts > 0 && <Fact k="Artifacts" v={String(r.artifacts)} />}
          {r.denials > 0 && <Fact k="Guardrail denials" v={String(r.denials)} tone="text-err" />}
          {r.source === "sdk" && <RunAgents runId={r.id} live={data.live.some((x) => x.id === r.id)} className="border-b border-line px-4 py-2.5" />}
          {r.byModel.length > 0 && (
            <div className="border-b border-line px-4 py-2.5">
              <span className="text-[11px] font-semibold text-dim">By model</span>
              {r.byModel.map((b) => (
                <div key={b.model} className="mt-1.5 flex items-center gap-2">
                  {dot(b.model)}
                  <span className="min-w-0 grow truncate font-mono text-[10.5px] text-mist">{b.model}</span>
                  <span className="tnum text-[10.5px] text-dim">{fmtTokens(b.in + b.out)}</span>
                  <span className={`tnum min-w-14 text-right text-[10.5px] ${b.unpricedCalls ? "text-warn" : "text-mist"}`}>{partialCost(b.cost, b.unpricedCalls)}</span>
                </div>
              ))}
            </div>
          )}
          {/* The trace, where the run already is. Every bar opens the span. */}
          <div className="border-b border-line">
            <div className="flex items-center gap-2 px-4 pt-2.5 pb-1">
              <span className="text-[11px] font-semibold text-dim">Trace</span>
              <span className="text-[10.5px] text-faint">
                {traceState === "loading"
                  ? "reading the journal…"
                  : traceState === "failed"
                    ? traceUnread(traceFailure)
                    : "click a span"}
              </span>
            </div>
            {trace && <Waterfall trace={trace} onPick={(sp) => onOpen({ kind: "span", run: r.id, span: sp })} />}
          </div>
          <div className="flex flex-wrap gap-2 px-4 py-3">
            <TraceExport run={r.id} />
            {r.state === "suspended" && (
              <Button size="sm" variant="solid" tone="warn" onClick={() => onAnswer(r.id)}>
                Answer the gate
              </Button>
            )}
          </div>
        </div>
      ),
    };
  }

  if (drill.kind === "versions") {
    const a = data.agents.find((x) => x.id === drill.id);
    return { title: `Versions · ${a?.name ?? drill.id}`, body: <VersionHistory agent={drill.id} /> };
  }

  if (drill.kind === "agent") {
    const a = data.agents.find((x) => x.id === drill.id);
    if (!a) {
      // An attached agent or an application: its figures from the same estate answer (its Go to page is /workloads/<id>).
      const w = (roomWorkloadsOf(data) ?? []).find((x) => x.id === drill.id);
      return w ? { title: w.name, body: <WorkloadFiguresBody w={w} win={data.window} /> } : { title: "Agent", body: null };
    }
    const mine = runs.filter((r) => r.system === a.id);
    const costByModel = new Map<string, { tokens: number; cost: number | null; unpriced: number }>();
    for (const r of mine) {
      for (const b of r.byModel) {
        const agg = costByModel.get(b.model) ?? { tokens: 0, cost: 0, unpriced: 0 };
        agg.tokens += b.in + b.out;
        agg.cost = agg.cost === null || b.cost === null ? null : agg.cost + b.cost;
        agg.unpriced += b.unpricedCalls;
        costByModel.set(b.model, agg);
      }
    }
    return {
      title: a.name,
      body: (
        <div className="flex flex-col">
          {a.description && (
            <p className="border-b border-line px-4 py-3 text-[12px] leading-[1.55] text-dim">{a.description}</p>
          )}
          <Fact
            k="Status"
            v={
              a.active > 0 ? <Status tone="run">{a.active} live</Status> : a.deployed_at ? <Status tone="ok">Deployed {ago(a.deployed_at)}</Status> : <Status tone="neutral">Saved, not deployed</Status>
            }
          />
          <Fact
            k="Versions"
            v={
              <Button size="sm" variant="solid" tone="neutral" onClick={() => onOpen({ kind: "versions", id: a.id })}>
                History and diff
              </Button>
            }
          />
          <Fact k="Runs" v={`${a.runs7d} in ${data.window} · ${a.runsTotal} total`} />
          {a.unpriced7d > 0 && <Fact k={`Calls with no price · ${data.window}`} v={String(a.unpriced7d)} tone="text-warn" />}
          <Fact k={`Avg time · ${data.window}`} v={fmtMs(a.avgMs7d)} />
          <Fact k={`Spend · ${data.window}`} v={partialCost(a.cost7d, a.unpriced7d)} tone={a.unpriced7d ? "text-warn" : undefined} />
          {a.pending > 0 && <Fact k="Awaiting approval" v={String(a.pending)} tone="text-warn" />}

          {a.evals === null && <Fact k="Benchmark" v={data.not_built.evals ? "Not built" : "not in the answer"} />}
          {a.evals !== null && a.evals.length === 0 && <Fact k="Benchmark" v="none yet: no finished evaluation" />}
          {a.evals !== null && a.evals.length > 0 && (
            <div className="border-b border-line px-4 py-2.5">
              <span className="text-[11px] font-semibold text-dim">Benchmark history</span>
              {a.evals.map((e, i) => (
                <div key={i} className="mt-1.5 flex items-center gap-2 text-[11px]">
                  <span className={`tnum font-semibold ${e.passed === e.total ? "text-ok" : "text-warn"}`}>
                    {e.passed}/{e.total}
                  </span>
                  <Mono className="min-w-0 truncate text-[9.5px] text-faint">{e.model}</Mono>
                  <Mono className="text-[9.5px] text-ghost">spec {e.digest.slice(0, 8)}</Mono>
                  {benchmarkCaveat(e) && <span className="min-w-0 truncate text-[9.5px] text-warn" title={benchmarkCaveat(e)}>{benchmarkCaveat(e)}</span>}
                  <span className="ml-auto shrink-0 text-[9.5px] text-ghost">{ago(e.at)}</span>
                </div>
              ))}
            </div>
          )}

          {costByModel.size > 0 && (
            <div className="border-b border-line px-4 py-2.5">
              <span className="text-[11px] font-semibold text-dim">Models this agent used</span>
              {[...costByModel.entries()].map(([m, agg]) => (
                <div key={m} className="mt-1.5 flex items-center gap-2">
                  {dot(m)}
                  <span className="min-w-0 grow truncate font-mono text-[10.5px] text-mist">{m}</span>
                  <span className="tnum text-[10.5px] text-dim">{fmtTokens(agg.tokens)}</span>
                  <span className={`tnum min-w-14 text-right text-[10.5px] ${agg.unpriced ? "text-warn" : "text-mist"}`}>{partialCost(agg.cost, agg.unpriced)}</span>
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-wrap gap-2 px-4 py-3">
            <Button size="sm" variant="solid" tone="ink" href={`/runs?agent=${encodeURIComponent(a.id)}`}>
              Run
            </Button>
            <DrillButton href={`/evals?agent=${encodeURIComponent(a.id)}`} modal={(close) => <NewBenchmarkModal agent={a.id} onClose={close} />}>
              Benchmark
            </DrillButton>
            <Button size="sm" variant="solid" tone="neutral" href={`/drift?agent=${encodeURIComponent(a.id)}`}>
              Drift
            </Button>
            <Button size="sm" variant="solid" tone="neutral" href={`/dependencies?node=${encodeURIComponent(`agent:${a.id}`)}`}>
              Dependencies
            </Button>
          </div>

          <div className="border-t border-line">
            <p className="px-4 pt-3 pb-1 text-[11px] font-semibold text-dim">Recent runs</p>
            <RunList runs={mine.slice(0, 12)} onOpen={onOpen} empty="No recorded runs yet." />
          </div>
        </div>
      ),
    };
  }

  if (drill.kind === "day") {
    const d = data.days.find((x) => x.day === drill.day);
    const dayRuns = runs.filter((r) => r.at.slice(0, 10) === drill.day);
    return {
      title: `Activity · ${drill.day}`,
      body: (
        <div className="flex flex-col">
          <Fact k="Runs" v={String(d?.runs ?? 0)} />
          <Fact k="Cost" v={d ? partialCost(d.cost, d.unpricedCalls) : "—"} tone={d?.unpricedCalls ? "text-warn" : undefined} />
          {(d?.denials ?? 0) > 0 && <Fact k="Denials" v={String(d!.denials)} tone="text-err" />}
          {(d?.kills ?? 0) > 0 && <Fact k="Kills" v={String(d!.kills)} tone="text-err" />}
          <Fact k="Avg time" v={fmtMs(d?.avgMs ?? null)} />
          <RunList runs={dayRuns} onOpen={onOpen} empty="A quiet day — no runs recorded." />
        </div>
      ),
    };
  }

  if (drill.kind === "model") {
    const m = data.models.find((x) => x.model === drill.id);
    const modelRuns = runs.filter((r) => r.models.includes(drill.id));
    return {
      title: drill.id,
      body: (
        <div className="flex flex-col">
          <Fact k={`Tokens · ${data.window}`} v={m ? `${fmtTokens(m.in)} in · ${fmtTokens(m.out)} out` : "—"} />
          <Fact k={`Cost · ${data.window}`} v={m ? partialCost(m.cost, m.unpricedCalls) : "—"} tone={m?.unpricedCalls ? "text-warn" : undefined} />
          {(m?.unpricedCalls ?? 0) > 0 && <Fact k="Calls with no price" v={String(m!.unpricedCalls)} tone="text-warn" />}
          <Fact k="Runs that used it" v={String(m?.runs ?? modelRuns.length)} />
          <p className="px-4 pt-3 pb-1 text-[11px] font-semibold text-dim">Runs</p>
          <RunList runs={modelRuns.slice(0, 15)} onOpen={onOpen} empty="No recent runs used this model." />
        </div>
      ),
    };
  }

  // KPI drills — the records behind the tile.
  const since = data.now - winMs(data.window);
  const recent = runs.filter((r) => new Date(r.at).getTime() >= since);
  switch (drill.which) {
    case "deployed":
      return {
        title: "Agents",
        body: (
          <div className="flex flex-col">
            {data.agents.map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={() => onOpen({ kind: "agent", id: a.id })}
                className="focusable flex cursor-pointer items-center gap-2.5 border-b border-line px-4 py-2.5 text-left transition-colors last:border-b-0 hover:bg-raise/50"
              >
                <span className={`size-1.5 shrink-0 rounded-[2px] ${a.deployed_at ? "bg-ok" : "bg-line-strong"}`} />
                <span className="flex min-w-0 grow flex-col">
                  <span className="truncate text-[12px] font-medium text-fg">{a.name}</span>
                  <span className="truncate font-mono text-[9.5px] text-faint">
                    {a.deployed_at ? `deployed ${ago(a.deployed_at)}` : "saved, not deployed"}
                  </span>
                </span>
                <span className="text-[10px] text-ghost">{a.runs7d} runs · {data.window}</span>
              </button>
            ))}
            {/* The attached agents and applications beside the native agents (W3-security-ui-02): the figure counts them too. */}
            {(roomWorkloadsOf(data) ?? []).map((w) => (
              <button
                key={w.id}
                type="button"
                onClick={() => onOpen({ kind: "agent", id: w.id })}
                className="focusable flex cursor-pointer items-center gap-2.5 border-b border-line px-4 py-2.5 text-left transition-colors last:border-b-0 hover:bg-raise/50"
              >
                <span className={`size-1.5 shrink-0 rounded-[2px] ${w.deployed ? "bg-ok" : "bg-line-strong"}`} />
                <span className="flex min-w-0 grow flex-col">
                  <span className="truncate text-[12px] font-medium text-fg">{w.name}</span>
                  <span className="truncate font-mono text-[9.5px] text-faint">
                    {w.kind === "application" ? "application" : "attached agent"} · {w.deployed ? "approved" : w.state || "state not stated"}
                  </span>
                </span>
                <span className="text-[10px] text-ghost">
                  {w.byWindow[data.window] ? `${w.byWindow[data.window]!.runs ?? "unknown"} runs · ${data.window}` : ""}
                </span>
              </button>
            ))}
          </div>
        ),
      };
    case "active":
      return {
        title: "Active runs",
        body: data.live.length ? (
          <div className="flex flex-col">
            {data.live.map((l) => (
              <div key={l.id} className="flex items-center gap-3 border-b border-line px-4 py-2.5 last:border-b-0">
                <button type="button" onClick={() => onOpen({ kind: "run", id: l.id })} className="focusable flex min-w-0 grow cursor-pointer flex-col text-left">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-[12px] font-medium text-fg"><Named id={l.system} /></span>
                    <RunSourceTag run={l} />
                    {l.kill && <StoppingBadge kill={l.kill} />}
                  </span>
                  <span className="truncate font-mono text-[9.5px] text-faint">
                    {ago(l.startedAt)}
                    {l.state === "suspended" ? " · at a gate" : ""}
                  </span>
                </button>
                <KillButton id={l.id} busy={killing === l.id || killing === "*"} onKill={onKill} stopping={l.kill} mayStop={l.may_stop} />
              </div>
            ))}
          </div>
        ) : (
          <p className="px-4 py-5 text-[12px] text-faint">Nothing in flight right now.</p>
        ),
      };
    case "pending":
      return {
        title: "Awaiting approval",
        body: (
          <RunList
            runs={runs.filter((r) => r.state === "suspended")}
            onOpen={onOpen}
            empty="No gates are open."
          />
        ),
      };
    case "runs":
      return { title: `Runs · ${data.window}`, body: <><TruncatedNote data={data} /><RunList runs={recent} onOpen={onOpen} empty="No runs in this window." /></> };
    case "spend": {
      const priciest = [...recent].filter((r) => (r.priced ?? 0) > 0).sort((a, b) => (b.priced ?? 0) - (a.priced ?? 0));
      return {
        title: `Spend · ${data.window}`,
        body: (
          <div className="flex flex-col">
            <div className="border-b border-line px-4 py-2.5">
              <span className="text-[11px] font-semibold text-dim">By model</span>
              {data.models.map((m) => (
                <div key={m.model} className="mt-1.5 flex items-center gap-2">
                  {dot(m.model)}
                  <span className="min-w-0 grow truncate font-mono text-[10.5px] text-mist">{m.model}</span>
                  {m.unpricedCalls > 0 && <span className="text-[10px] text-warn">{unpricedLine(m.unpricedCalls)}</span>}
                  <span className="tnum w-14 text-right text-[10.5px] text-mist">{m.cost === null && m.unpricedCalls ? "no price set" : fmtCost(m.cost)}</span>
                </div>
              ))}
            </div>
            <p className="px-4 pt-3 pb-1 text-[11px] font-semibold text-dim">Costliest runs, by their priced calls</p>
            <TruncatedNote data={data} />
            <RunList runs={priciest.slice(0, 10)} onOpen={onOpen} empty="No run in this window has a priced model call." />
          </div>
        ),
      };
    }
    case "time": {
      const slowest = [...recent].filter((r) => r.state === "done" || r.state === "failed" || r.state === "killed").sort((a, b) => b.ms - a.ms);
      // An average hides the tail, and the tail is what a person waits through. The percentiles are the platform's, over the window's ended runs.
      const lat = data.latency;
      return {
        title: `Run time · ${data.window}`,
        body: (
          <div className="flex flex-col">
            <Fact k="Ended runs measured" v={String(lat?.runs ?? 0)} />
            <Fact k="Median" v={fmtMs(lat?.p50 ?? null)} />
            <Fact k="95th percentile" v={fmtMs(lat?.p95 ?? null)} />
            <Fact k="99th percentile" v={fmtMs(lat?.p99 ?? null)} />
            <Fact k="Slowest" v={fmtMs(lat?.max ?? null)} />
            <div className="px-4 pt-2.5 pb-1">
              <span className="text-[11px] font-semibold text-dim">Slowest runs</span>
            </div>
            <RunList runs={slowest.slice(0, 12)} onOpen={onOpen} empty="No run in this window has ended." />
          </div>
        ),
      };
    }
    case "denials": {
      const hard = refusals?.rows ?? [];
      return {
        title: `Guardrail denials · ${data.window}`,
        body: (
          <div className="flex flex-col">
            {refusals === null && (
              <p className="px-4 py-3 text-[11.5px] text-faint">Reading the journals…</p>
            )}
            {refusals?.error && (
              <div className="px-4 py-3">
                <Failure what="The refusals could not be read" message={refusals.error} />
              </div>
            )}
            {refusals !== null && !refusals.error && hard.length === 0 && (
              <p className="px-4 py-4 text-[12px] leading-[1.55] text-faint">No call was refused in this window.</p>
            )}
            {refusals !== null && refusals.total > hard.length && (
              <p className="border-b border-line px-4 py-2 text-[10.5px] text-faint">
                The newest {hard.length} of {refusals.total}.{" "}
                <Link href={`/explore?kind=refusal&window=${data.window}`} className="underline">
                  All of them in Explore
                </Link>
              </p>
            )}
            {hard.map((x, i) => {
              const why = explainControl(x.control);
              return (
                <button
                  key={`${x.id}-${i}`}
                  type="button"
                  onClick={() => x.run && onOpen({ kind: "run", id: x.run })}
                  className="focusable flex flex-col gap-1 border-b border-line px-4 py-2.5 text-left last:border-0 hover:bg-raise/40"
                >
                  <span className="flex flex-wrap items-center gap-2">
                    <Status tone="err">{why.name}</Status>
                    <ControlRef control={x.control} />
                    <span className="min-w-0 grow truncate text-[12px] text-fg">{x.title}</span>
                  </span>
                  {/* The rule itself, in full. A denial you have to go and look
                      up is a denial nobody reviews. */}
                  {x.detail && <span className="text-[11.5px] leading-[1.5] text-mist">{x.detail}</span>}
                  <span className="flex items-baseline gap-2 text-[10.5px] text-faint">
                    <span><Named id={x.agent} /></span>
                    {x.node && <Mono className="text-[10px]">{x.node}</Mono>}
                    <span className="grow" />
                    <span>{ago(x.at)}</span>
                  </span>
                </button>
              );
            })}
          </div>
        ),
      };
    }
    case "kills":
      return {
        title: `Killed runs · ${data.window}`,
        body: (
          <div className="flex flex-col">
            <div className="flex flex-col gap-1.5 border-b border-line px-4 py-3">
              <span className="flex flex-wrap items-center gap-2">
                <Status tone="err">kill switch</Status>
                <ControlRef control={KILL_CONTROL} size="md" />
              </span>
            </div>
            <RunList runs={recent.filter((r) => r.state === "killed")} onOpen={onOpen} empty="No run was killed in this window." />
          </div>
        ),
      };
  }
}

/* ═══════════════════ the optimizing triangle ═══════════════════ */

interface Corner {
  model: string;
  /** null when no call was priced, or when any was not: a sum that leaves calls out is no cost per run, and never "cheapest". */
  costPerRun: number | null;
  /** Calls on this model with no price set in the window. */
  unpricedCalls: number;
  avgMs: number | null;
  passRate: number | null;
  evalCases: number;
  runs: number;
  /** 0..1 per axis, relative to the estate in view; null when there is no evidence. */
  score: { cost: number | null; accuracy: number | null; time: number | null };
  overall: number;
  known: number;
}

/**
 * Cost, accuracy and time are the three things every model choice trades
 * between, and they cannot all be maximised at once. Each model gets its own
 * triangle: a reference outline is the ideal, and the filled shape inside it
 * is the model's actual profile, one vertex per axis. A full triangle is a
 * model good at everything; a shape leaning to one corner is a trade-off you
 * can read at a glance, and two models side by side compare as shapes before
 * anyone reads a number.
 *
 * Scores are relative to the estate in view (cheapest = 1, slowest = 0,
 * accuracy = eval pass rate on that model), so the panel answers "which of my
 * models" rather than making an absolute claim.
 */
function cornersOf(models: ModelRow[], runs: RunRow[], agents: AgentRow[]): Corner[] {
  const raw = models.map((m) => {
    // Production's runs only (a shadow run is in no figure), and only benchmarks that measured every case.
    const used = runs.filter((r) => !r.shadow && r.models.includes(m.model) && r.ms > 0);
    const evals = agents.flatMap((a) => (a.evals ?? []).filter((e) => e.model === m.model && !e.incomplete));
    const total = evals.reduce((s, e) => s + e.total, 0);
    return {
      model: m.model,
      runs: m.runs,
      costPerRun: m.cost === null || m.unpricedCalls > 0 ? null : m.cost / Math.max(1, m.runs),
      unpricedCalls: m.unpricedCalls,
      avgMs: used.length ? used.reduce((s, r) => s + r.ms, 0) / used.length : null,
      passRate: total ? evals.reduce((s, e) => s + e.passed, 0) / total : null,
      evalCases: total,
    };
  });
  // Log scale against the best in view, two decades wide: the cheapest or
  // fastest model scores 1, ten times worse scores 0.5, a hundred times worse
  // scores 0. Halving a bar always means the same thing, and the worst model
  // still has a shape instead of collapsing to a point.
  const bestCost = bestOf(raw.map((r) => r.costPerRun));
  const bestMs = bestOf(raw.map((r) => r.avgMs));
  return raw.map((r) => {
    const score = {
      cost: logScore(r.costPerRun, bestCost),
      accuracy: r.passRate,
      time: logScore(r.avgMs, bestMs),
    };
    const known = [score.cost, score.accuracy, score.time].filter((v): v is number => v !== null);
    return {
      ...r,
      score,
      known: known.length,
      overall: known.length ? known.reduce((a, b) => a + b, 0) / known.length : 0,
    };
  });
}

function TradeoffTriangle({
  models,
  runs,
  agents,
  colours,
  selected,
  onPick,
  off = false,
  evalsWhy = "",
}: {
  /** The estate was not read: the key stays, and nothing is said about model calls that were not read. */
  off?: boolean;
  /** Why no agent has a benchmark, in the platform's words (`not_built.evals`); "" when it names none. */
  evalsWhy?: string;
  /** Each model's one colour on the page (`modelColours`), shared with the model mix. */
  colours: Map<string, string>;
  models: ModelRow[];
  runs: RunRow[];
  agents: AgentRow[];
  selected: string | null;
  onPick: (id: string) => void;
}) {
  const [view, setView] = useState<"profiles" | "table">("profiles");
  const corners = cornersOf(models, runs, agents);
  // Accuracy needs a benchmark: with none in the answer for any agent, the platform's own reason is said (`evalsWhy`), never one written here.
  const evalsBuilt = agents.some((a) => a.evals !== null);
  const noEvals = evalsBuilt ? "no evals" : evalsWhy ? "not built" : "not in the answer";
  const colorOf = colours;
  const ranked = [...corners].sort((a, b) => b.overall - a.overall || b.known - a.known);
  const short = (id: string) => id.split("/").pop() ?? id;

  // Superlatives: computed over models that have evidence on that axis.
  const best = (pick: (c: Corner) => number | null, dir: 1 | -1) => {
    const have = corners.filter((c) => pick(c) !== null);
    if (have.length < 2) return null;
    return have.reduce((b, c) => ((pick(c)! - pick(b)!) * dir > 0 ? c : b)).model;
  };
  const cheapest = best((c) => c.costPerRun, -1);
  const mostAccurate = best((c) => c.passRate, 1);
  const fastest = best((c) => c.avgMs, -1);
  const balanced = ranked.find((c) => c.known >= 2)?.model ?? null;

  const axes = [
    { key: "accuracy", label: "Accuracy", sub: "eval pass rate" },
    { key: "cost", label: "Cost", sub: "cheaper per run" },
    { key: "time", label: "Time", sub: "faster wall clock" },
  ] as const;

  return (
    <>
      <PanelHead
        title="Cost · accuracy · time"
        meta="per model, this window"
        right={
          <Button size="sm" variant="quiet" onClick={() => setView(view === "profiles" ? "table" : "profiles")}>
            {view === "profiles" ? "Table" : "Profiles"}
          </Button>
        }
      />
      {view === "table" ? (
        <div className="overflow-x-auto">
          <table className="tnum w-full text-[11px]">
            <thead>
              <tr className="text-left text-[10px] text-faint">
                <th className="px-3 py-1.5 font-medium">model</th>
                <th className="px-2 py-1.5 text-right font-medium">cost / run</th>
                <th className="px-2 py-1.5 text-right font-medium">eval pass</th>
                <th className="px-2 py-1.5 text-right font-medium">avg time</th>
                <th className="px-3 py-1.5 text-right font-medium">runs</th>
              </tr>
            </thead>
            <tbody>
              {ranked.map((c) => (
                <tr key={c.model} className="border-t border-line text-dim">
                  <td className="px-3 py-1.5 font-mono text-[10.5px] text-fg">{c.model}</td>
                  <td className={`px-2 py-1.5 text-right ${c.unpricedCalls ? "text-warn" : ""}`}>{c.unpricedCalls ? `not known: ${c.unpricedCalls} unpriced` : fmtCost(c.costPerRun)}</td>
                  <td className="px-2 py-1.5 text-right">
                    {c.passRate === null ? noEvals : `${Math.round(c.passRate * 100)}% · ${c.evalCases}`}
                  </td>
                  <td className="px-2 py-1.5 text-right">{fmtMs(c.avgMs)}</td>
                  <td className="px-3 py-1.5 text-right">{c.runs}</td>
                </tr>
              ))}
              {!corners.length && !off && (
                <tr><td colSpan={5} className="px-3 py-3 text-faint">No model calls in this window.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="flex flex-col">
          {/* the key: the three corners, stated once */}
          <div className="grid grid-cols-[auto_1fr] items-center gap-x-3 border-b border-line px-3 py-2.5">
            <TriangleGlyph score={{ cost: 1, accuracy: 1, time: 1 }} color="var(--t-fg-4)" size={54} />
            <div className="flex flex-wrap gap-x-4 gap-y-0.5">
              {axes.map((a) => (
                <span key={a.key} className="flex items-baseline gap-1.5 text-[10.5px]">
                  <span className="font-semibold text-fg">{a.label}</span>
                  <span className="text-faint">{a.sub}</span>
                </span>
              ))}
              <span className="basis-full text-[10px] leading-[1.5] text-faint">Outline: ideal · shape: the model · dashed corner: no evidence yet</span>
            </div>
          </div>

          {!ranked.length && !off && (
            <p className="px-3 py-4 text-[12px] text-faint">No model calls in this window.</p>
          )}

          <div className="flex flex-col">
            {ranked.map((c, i) => {
              const color = colorOf.get(c.model) ?? "var(--t-fg-4)";
              const badges = [
                c.model === balanced && corners.length > 1 ? { t: "best balance", tone: "ok" as const } : null,
                c.model === cheapest ? { t: "cheapest", tone: "neutral" as const } : null,
                c.model === mostAccurate ? { t: "most accurate", tone: "neutral" as const } : null,
                c.model === fastest ? { t: "fastest", tone: "neutral" as const } : null,
              ].filter((b): b is { t: string; tone: "ok" | "neutral" } => b !== null);
              const isSel = selected === c.model;
              const rows = [
                { k: "Accuracy", v: c.passRate === null ? noEvals : `${Math.round(c.passRate * 100)}%`, s: c.score.accuracy, sub: c.passRate === null ? "" : `${c.evalCases} cases` },
                { k: "Cost", v: c.unpricedCalls ? "not known" : fmtCost(c.costPerRun), s: c.score.cost, sub: c.unpricedCalls ? `${c.unpricedCalls} calls with no price` : "per run" },
                { k: "Time", v: fmtMs(c.avgMs), s: c.score.time, sub: c.avgMs === null ? "" : "avg run" },
              ];
              return (
                <button
                  key={c.model}
                  type="button"
                  onClick={() => onPick(c.model)}
                  aria-pressed={isSel}
                  className={`focusable grid cursor-pointer grid-cols-[96px_minmax(0,1fr)] items-center gap-x-3 border-b border-line px-3 py-2.5 text-left transition-colors ${
                    isSel ? "bg-raise/80" : "hover:bg-raise/50"
                  }`}
                >
                  <TriangleGlyph score={c.score} color={color} size={96} />

                  <span className="flex min-w-0 flex-col gap-1.5">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="tnum shrink-0 font-mono text-[10px] text-ghost">#{i + 1}</span>
                      <span className="min-w-0 font-mono text-[11.5px] font-medium break-all text-fg" title={c.model}>
                        {short(c.model)}
                      </span>
                      <span className="grow" />
                      {badges.map((b) => (
                        <span key={b.t} className="shrink-0 whitespace-nowrap">
                          <Tag tone={b.tone}>{b.t}</Tag>
                        </span>
                      ))}
                    </span>

                    {rows.map((row) => (
                      <span key={row.k} className="grid grid-cols-[52px_minmax(0,1fr)_auto] items-center gap-x-2">
                        <span className="text-[10px] text-faint">{row.k}</span>
                        <span className="h-1.5 overflow-hidden rounded-full bg-raise">
                          <span
                            className="block h-full rounded-full transition-[width] duration-[260ms] ease-[var(--ease-out)]"
                            style={{ width: `${Math.round((row.s ?? 0) * 100)}%`, background: row.s === null ? "transparent" : color }}
                          />
                        </span>
                        <span className="flex items-baseline gap-1 whitespace-nowrap">
                          <span className={`tnum w-14 text-right text-[11.5px] font-semibold ${row.s === null ? "text-ghost" : "text-fg"}`}>{row.v}</span>
                          <span className="w-12 truncate text-[9.5px] text-ghost">{row.sub}</span>
                        </span>
                      </span>
                    ))}
                  </span>
                </button>
              );
            })}
          </div>

          <p className="px-3 py-2 text-[10.5px] leading-[1.5] text-faint">Bars are log-scaled against the best model; click one for its runs.</p>
        </div>
      )}
    </>
  );
}

/* ═══════════════════ the trigger queue ═══════════════════ */

/** The intake as `GET /api/queue` answers it (lib/api/l2.ts queueOf). */
type QueueData = QueueSummary;

export type TriggerQueueRead = { state: "ok"; queue: QueueData } | { state: "unavailable"; door: string } | { state: "error"; message: string } | { state: "skipped" };

/**
 * The sentence lib/api/l2.ts `doorError` keeps for an address the service does not serve, other than a 501 (shell's
 * `servesNothing` rule, RW-78, read back from that sentence because doorError keeps no status): 404 "this service has no
 * address", 405 "does not take GET", or the router's bare 404/405 body, which carries no `error` sentence. A 404 that names
 * a missing record ("no queue q1") is a real failure.
 */
const UNSERVED_SAID: { re: RegExp; status: number }[] = [
  { re: /^this service has no address /, status: 404 },
  { re: / does not take GET \(405\b/, status: 405 },
  { re: /^the backend did not answer\b[^(]*\((404|405)\b/, status: 0 },
];

/** The status a not-served sentence names, or null when the sentence is any other failure. */
export function unservedStatusOf(said: string): number | null {
  for (const { re, status } of UNSERVED_SAID) {
    const m = re.exec(said);
    if (m) return status || Number(m[1]);
  }
  return null;
}

/**
 * The trigger queue's reader for one page: `GET /api/queue` through lib/api/l2.ts readQueue. Once the service says it does
 * not serve the address (501; 404 "this service has no address"; 405 "does not take"; the router's bare 404/405), every
 * later call answers "skipped" without asking, so the page's 4 s refresh never polls an unserved door.
 */
export function triggerQueueReader(): () => Promise<TriggerQueueRead> {
  let unserved = false;
  return async () => {
    if (unserved) return { state: "skipped" };
    try {
      // Through lib/api/l2.ts readQueue (the typed client), so this page names no address of its own (QS-19, W3-security-ui-A-04).
      return { state: "ok", queue: await readQueueSummary() };
    } catch (e) {
      // The platform's own "not built" sentence (501): the panel's control turns off with that reason and is not asked again.
      const said = (e as Error)?.message ?? "";
      const door = notBuiltDoorOf(said);
      if (door || said.startsWith(notBuiltText(undefined, "").split(" to ")[0])) {
        unserved = true;
        return { state: "unavailable", door: "GET /api/queue answers 501" };
      }
      const status = unservedStatusOf(said);
      if (status !== null) {
        unserved = true;
        return { state: "unavailable", door: `GET /api/queue answers ${status}` };
      }
      if ((e as Error)?.name === "AbortError") return { state: "skipped" };
      return { state: "error", message: (e as Error)?.message || "the trigger queue did not answer" };
    }
  };
}

/**
 * The intake, as numbers. Depth is the honest measure of "always on": a
 * queue that grows is a provider or a worker pool that cannot keep up, and
 * the oldest queued age says how far behind the estate is right now.
 */
export function QueuePanel({ queue, error, unserved = null, now }: { queue: QueueData | null; error: string; unserved?: string | null; now: number }) {
  // Where outside systems post: the platform's own address (the session's machineOrigin), never the console's.
  const machine = useMachineOrigin();
  if (!queue && unserved)
    return (
      <p className="px-3 py-4 text-[12px] text-faint" data-unavailable="queue">
        The trigger queue: not available on this service yet <Mono className="text-[10.5px] text-ghost">{unserved}</Mono>
      </p>
    );
  if (!queue)
    return (
      <p className="px-3 py-4 text-[12px] text-faint" title={error ? `The trigger queue could not be read: ${error}` : undefined}>
        {error ? (/^not built/i.test(error.trim()) ? "Not built." : `Not read: ${shortReason(error)}.`) : "Reading the trigger queue…"}
      </p>
    );
  const rows = Object.entries(queue.agents);
  const age = (iso: string | null | undefined) => {
    if (!iso) return "";
    const s = (now - new Date(iso).getTime()) / 1000;
    return s < 60 ? `${Math.round(s)}s` : s < 3600 ? `${Math.round(s / 60)}m` : `${(s / 3600).toFixed(1)}h`;
  };
  return (
    <div className="flex flex-col">
      <div className="grid grid-cols-3 divide-x divide-line border-b border-line">
        {[
          ["finished · 1h", String(queue.last_hour.finished)],
          ["failed · 1h", String(queue.last_hour.failed)],
          ["avg run", fmtMs(queue.last_hour.avg_ms)],
        ].map(([k, v]) => (
          <div key={k} className="flex flex-col gap-0.5 px-3 py-2">
            <span className="text-[10px] text-faint">{k}</span>
            <span className="tnum text-[16px] leading-none font-semibold">{v}</span>
          </div>
        ))}
      </div>
      {rows.length === 0 ? (
        <p className="px-3 py-3 text-[11.5px] text-faint">
          Nothing posted in the last hour
          {machine ? ` · trigger address: ${machine}/api/trigger/<agent>` : machine === null ? " · no machine address set (PUBLIC_API_URL)" : ""}.
        </p>
      ) : (
        <div className="flex flex-col">
          <div className="grid grid-cols-[minmax(0,1fr)_repeat(5,52px)] items-center gap-1 border-b border-line px-3 py-1.5 text-[10px] text-faint">
            <span>agent</span>
            <span className="text-right">queued</span>
            <span className="text-right">running</span>
            <span className="text-right">done</span>
            <span className="text-right">failed</span>
            <span className="text-right" title={JOB_STATUS_META.cancelled.means}>
              cancelled
            </span>
          </div>
          {rows.map(([agent, a]) => (
            <div key={agent} className="grid grid-cols-[minmax(0,1fr)_repeat(5,52px)] items-center gap-1 border-b border-line px-3 py-2 text-[11.5px] last:border-b-0">
              <span className="flex min-w-0 items-baseline gap-2">
                <span className="truncate font-mono text-[11px] text-fg">{agent}</span>
                {a.oldest_queued && <span className="shrink-0 text-[10px] text-warn">oldest {age(a.oldest_queued)}</span>}
              </span>
              <span className={`tnum text-right ${(a.queued ?? 0) > 0 ? "font-semibold text-warn" : "text-dim"}`}>{a.queued ?? 0}</span>
              <span className={`tnum text-right ${(a.running ?? 0) > 0 ? "font-semibold text-run" : "text-dim"}`}>{a.running ?? 0}</span>
              <span className="tnum text-right text-dim">{a.done ?? 0}</span>
              <span className={`tnum text-right ${(a.failed ?? 0) > 0 ? "font-semibold text-err" : "text-dim"}`}>{a.failed ?? 0}</span>
              <span className="tnum text-right text-dim" title={JOB_STATUS_META.cancelled.means}>
                {countOf(a, "cancelled")}
              </span>
            </div>
          ))}
        </div>
      )}
      {queue.dead_letters.length > 0 && (
        <div className="flex flex-col border-t border-line">
          <span className="px-3 pt-2 text-[10px] text-faint" title={JOB_STATUS_META.dead.means}>
            dead letters
          </span>
          {queue.dead_letters.slice(0, 6).map((j) => (
            <span key={j.job} className="flex min-w-0 items-baseline gap-2 px-3 py-1 text-[10.5px]">
              <span className="shrink-0 font-mono text-fg"><Named id={j.agent} /></span>
              {j.run_id ? (
                <DrillLink href={`/runs?id=${encodeURIComponent(j.run_id)}`} className="focusable shrink-0 rounded-sm font-mono text-dim hover:underline">
                  {j.job.slice(0, 8)}
                </DrillLink>
              ) : (
                <span className="shrink-0 font-mono text-ghost">{j.job.slice(0, 8)}</span>
              )}
              <span className={`min-w-0 truncate ${j.taint ? "text-warn" : "text-faint"}`} title={jobLine(j)}>
                {jobLine(j)}
              </span>
            </span>
          ))}
        </div>
      )}
      {queue.workers.length > 0 && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-line px-3 py-2">
          {queue.workers.map((w) => (
            <span key={w.name} className="flex items-center gap-1.5 text-[10.5px] text-dim">
              <span className="size-1.5 rounded-[2px] bg-run" />
              <span className="font-mono">{w.name}</span>
              <span className="text-faint">{w.running} in flight</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
