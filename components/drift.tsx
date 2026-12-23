"use client";
import { RUNS_HIDDEN } from "@/lib/runs-hidden";
import { Failure } from "./pending";
import { Named } from "./named";
import { displayIn, useNames } from "@/lib/names";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { DrillLink, DrillModal } from "./drill";
import { DriftBaseline } from "./drift-baseline";
import { NewBenchmarkLink } from "./evals";
import { DependencyNodeLink } from "./dependencies";
import { Button, Status, TableScroll, Tag } from "./ui";
import { Checkbox } from "./forms";
import { GroupHeader } from "./page-tabs";
import { hueFor } from "@/lib/hue";
import { getJson } from "@/lib/api/http";
import { dispositionField, driftVerdict, measureLabel, windowsLine } from "@/lib/drift";
import { fmtUsd } from "@/lib/run-tree";
import { stamp } from "@/lib/when";

/**
 * Drift per agent (`GET /api/drift`): the last day of an agent's ended runs
 * against the thirty days before it, on six measures read from the records:
 * the refusal rate, how runs ended, the cost per run, the working time per
 * run, the model mix and the findings' severities. Each measure carries its
 * statistic, its distance or z, its threshold and both windows side by side;
 * a measure with too little data in either window says so and carries no
 * number. A baseline a person approved is in its own modal (drift-baseline.tsx). The answer is read here as the backend writes it
 * (its measures are not the ones lib/api/l7.ts names).
 */

type Kind = "mix" | "mean" | "rate";
type Statistic = "jensen_shannon" | "welch_z" | "proportion_z";

interface Measure {
  name: string;
  kind: Kind;
  statistic: Statistic;
  /** The Jensen–Shannon distance of a mix, |z| of a mean or a rate; null when there is not enough to compute it. */
  distance: number | null;
  z: number | null;
  threshold: number;
  drifted: boolean;
  enough: boolean;
  says: string;
  recent: Record<string, unknown>;
  baseline: Record<string, unknown>;
  field: string | null;
}

interface Window {
  since: string;
  until: string;
  runs: number;
}

interface AgentDrift {
  agent: string;
  /** The field a `disposition_mix` measure read (the spec's outcome field), when the answer names one; null otherwise. */
  outcome_field: string | null;
  recent: Window;
  baseline: Window;
  enough: boolean;
  drifted: boolean;
  says: string;
  measures: Measure[];
  /** The reader can't see its runs, so nothing of them is compared here. */
  hidden?: boolean;
}

interface Report {
  agents: AgentDrift[];
  count: number;
  now: string;
  thresholds: { mix_js?: number; mean_z?: number };
  min_runs: { recent?: number; baseline?: number };
  windows: { recent_h?: number; baseline_d?: number };
}


const STATISTIC_LABEL: Record<Statistic, string> = { jensen_shannon: "Jensen–Shannon distance", welch_z: "Welch's z", proportion_z: "two-proportion z" };

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

function measureOf(v: unknown): Measure {
  const o = obj(v);
  const kind = o.kind === "mean" || o.kind === "rate" ? o.kind : "mix";
  const statistic = o.statistic === "welch_z" || o.statistic === "proportion_z" ? o.statistic : "jensen_shannon";
  return { name: str(o.name), kind, statistic, distance: num(o.distance), z: num(o.z), threshold: num(o.threshold) ?? 0, drifted: o.drifted === true,
           enough: o.enough === true, says: str(o.says), recent: obj(o.recent), baseline: obj(o.baseline), field: str(o.field) || null };
}

function windowOf(v: unknown): Window {
  const o = obj(v);
  return { since: str(o.since), until: str(o.until), runs: num(o.runs) ?? 0 };
}

function reportOf(v: unknown): Report {
  const o = obj(v);
  const agents = (Array.isArray(o.agents) ? o.agents : []).map((x): AgentDrift => {
    const a = obj(x);
    return { agent: str(a.agent), outcome_field: str(a.outcome_field) || null, recent: windowOf(a.recent), baseline: windowOf(a.baseline), enough: a.enough === true, drifted: a.drifted === true,
             says: str(a.says), measures: (Array.isArray(a.measures) ? a.measures : []).map(measureOf), hidden: a.runs_hidden === true };
  });
  return { agents, count: num(o.count) ?? agents.length, now: str(o.now), thresholds: obj(o.thresholds), min_runs: obj(o.min_runs), windows: obj(o.windows) };
}

/** The drift report through the shell's read; a refusal throws the service's sentence (ApiError). */
function readDrift(agent: string): Promise<Report> {
  return getJson(agent ? `/api/drift?agent=${encodeURIComponent(agent)}` : "/api/drift", { read: reportOf });
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

/** A window's figures with their closing count, "(n 12)" or "(3 of 40)", kept on one line when it is short. */
function Side({ text }: { text: string }) {
  const at = text.lastIndexOf(" (");
  if (at < 0 || text.length - at > 14) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)} <span className="whitespace-nowrap">{text.slice(at + 1)}</span>
    </>
  );
}

function statText(m: Measure): string {
  if (m.kind === "mix") return m.distance === null ? "—" : m.distance.toFixed(3);
  return m.z === null ? "—" : `z ${m.z < 0 ? "−" : "+"}${Math.abs(m.z).toFixed(2)}`;
}

function sideText(m: Measure, side: Record<string, unknown>): string {
  const n = num(side.n) ?? 0;
  if (m.kind === "mix") {
    const shares = Object.entries(obj(side.shares)).filter((e): e is [string, number] => typeof e[1] === "number").sort((a, b) => b[1] - a[1]);
    if (!shares.length) return `none (n ${n})`;
    const shown = shares.slice(0, 3).map(([k, v]) => `${k} ${pct(v)}`);
    return `${shown.join(" · ")}${shares.length > 3 ? ` · +${shares.length - 3} more` : ""} (n ${n})`;
  }
  if (m.kind === "mean") {
    const mean = num(side.mean);
    const sd = num(side.sd) ?? 0;
    const left = num(side.left_out);
    const unit = (x: number) => (m.name === "cost_per_run" ? fmtUsd(x) : `${Math.round(x)} ms`);
    return `${mean === null ? "none" : `${unit(mean)} ± ${unit(sd)}`} (n ${n}${left ? `, ${left} left out unpriced` : ""})`;
  }
  const rate = num(side.rate);
  return rate === null ? `none (n ${n})` : `${pct(rate)} of runs (${num(side.runs_with) ?? 0} of ${n})`;
}

export function Drift() {
  return (
    <Suspense>
      <DriftInner />
    </Suspense>
  );
}

function DriftInner() {
  const params = useSearchParams();
  const router = useRouter();
  const agent = params.get("agent") ?? "";
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [onlyDrifted, setOnlyDrifted] = useState(false);
  const [baseline, setBaseline] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    readDrift(agent)
      .then((r) => {
        setReport(r);
        setError("");
      })
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  }, [agent]);
  useEffect(() => {
    const id = setTimeout(load, 0);
    return () => clearTimeout(id);
  }, [load]);

  const agents = (report?.agents ?? []).filter((a) => !a.hidden);
  const hidden = (report?.agents ?? []).filter((a) => a.hidden);
  const shown = onlyDrifted ? agents.filter((a) => a.drifted) : agents;
  const drifted = agents.filter((a) => a.drifted).length;
  const compared = agents.filter((a) => a.enough && !a.drifted).length;
  const thin = agents.filter((a) => !a.enough).length;
  const quietDown = Boolean(error) && !report;

  return (
    <div className="mx-auto w-full max-w-[1520px] px-5 py-7" data-hue="amber">
      <GroupHeader
        group="quality"
        tab="drift"
        actions={
          <>
            {agent ? (
              <Button size="sm" variant="solid" tone="neutral" onClick={() => router.replace("/drift", { scroll: false })}>
                All agents
              </Button>
            ) : (
              <Checkbox label="Only drifted" checked={onlyDrifted} onChange={setOnlyDrifted} />
            )}
            <Button size="sm" variant="solid" tone="neutral" onClick={() => setBaseline(true)}>
              Approved baseline
            </Button>
            <Button size="sm" variant="solid" tone="neutral" loading={loading} onClick={load}>
              Read again
            </Button>
          </>
        }
      >
        {agent ? (
          <>
            <span className="font-mono text-[11.5px] text-fg">{agent}</span>:
          </>
        ) : (
          "Each agent's"
        )}{" "}
        last {report?.windows.recent_h ?? 24} hours of ended runs against the {report?.windows.baseline_d ?? 30} days before.
      </GroupHeader>

      {baseline && <DriftBaseline initial={agent} onApproved={load} onClose={() => setBaseline(false)} />}
      <section className="mt-5 grid grid-cols-2 gap-px overflow-hidden rounded-md border border-line bg-line sm:grid-cols-4">
        {[
          { k: "Drifted", v: report ? String(drifted) : "…", dot: drifted > 0 },
          { k: "Within thresholds", v: report ? String(compared) : "…", dot: false },
          { k: "Not enough runs", v: report ? String(thin) : "…", dot: false },
          { k: "Thresholds", v: report ? `JS ${report.thresholds.mix_js} · z ±${report.thresholds.mean_z}` : "…", dot: false },
        ].map((x) => (
          <div key={x.k} className="flex flex-col gap-0.5 bg-surface px-3 py-2.5">
            {quietDown ? <span className="flex h-[17px] items-center text-[12px] text-faint">Not read</span> : <span className="tnum text-[17px] leading-none font-semibold text-fg">{x.v}</span>}
            <span className="flex items-center gap-1.5 text-[10.5px] text-faint">
              {x.dot && <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-err" />}
              {x.k}
            </span>
          </div>
        ))}
      </section>
      {report && (
        <p className="mt-2 text-[11px] text-faint">Read {report.now ? stamp(report.now) || report.now : "now"}.</p>
      )}

      {error && <Failure className="mt-4" what="The drift report could not be read" message={error} />}
      {hidden.length > 0 && !error && (
        <p className="mt-4 text-[12.5px] text-dim" data-runs-hidden>
          {agent ? `${RUNS_HIDDEN}, so its drift is not shown.` : `${hidden.length} agent${hidden.length === 1 ? " is" : "s are"} left out: you can't see ${hidden.length === 1 ? "its" : "their"} runs.`}
        </p>
      )}
      {report && shown.length === 0 && !hidden.length && !error && (
        <p className="mt-6 text-[12.5px] text-faint">{onlyDrifted ? "No agent drifted." : "There are no agents, and no runs in these windows."}</p>
      )}

      <div className="mt-4 flex flex-col gap-4">
        {/* An agent with a verdict keeps its card; the ones with too few runs to compare sit in one list, each opening its card in a modal. */}
        {(agent ? shown : shown.filter((a) => !isThin(a))).map((a) => (
          <AgentCard key={a.agent} drift={a} single={Boolean(agent)} windows={report?.windows ?? {}} />
        ))}
        {!agent && <ThinList agents={shown.filter(isThin)} windows={report?.windows ?? {}} />}
      </div>
    </div>
  );
}

/** A link with the looks of a small solid neutral Button: for a drill-down that keeps its href (open in a new tab). */
const LINK_BUTTON =
  "focusable inline-flex h-7 max-sm:h-8 cursor-pointer items-center justify-center gap-1.5 rounded-sm border border-transparent bg-raise px-2.5 text-[12px] font-medium whitespace-nowrap text-fg transition-[filter] duration-100 select-none hover:brightness-[1.08] active:brightness-95";


/** No measure had enough runs on both sides: the card would hold only "not enough data" rows. */
const isThin = (a: AgentDrift) => !a.drifted && !a.measures.some((m) => m.enough);

/** The agents with too few runs to compare, one line each: the name opens the agent's drift card in a modal. */
function ThinList({ agents, windows }: { agents: AgentDrift[]; windows: Report["windows"] }) {
  if (!agents.length) return null;
  return (
    <section className="flex flex-col overflow-hidden rounded-md border border-line bg-surface">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b border-line bg-raise/55 px-4 py-2.5">
        <span className="text-[13px] font-semibold text-fg">Not enough runs to compare</span>
        <span className="tnum text-[11px] text-faint">{agents.length}</span>
      </div>
      <ul className="af-list af-list-tall flex flex-col">
        {agents.map((a) => (
          <li key={a.agent} className="border-b border-line last:border-0">
            <DrillLink
              href={`/drift?agent=${encodeURIComponent(a.agent)}`}
              title={<>Drift · <Named id={a.agent} /></>}
              subtitle={windowsLine(a, windows)}
              size="xl"
              modal={() => <AgentDriftBody drift={a} />}
              className="focusable flex min-h-9 items-center gap-3 px-4 py-1.5 text-left hover:bg-raise/50"
            >
              <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-faint" />
              <span className="min-w-0 grow truncate text-[12px] font-medium text-fg" title={a.agent}><Named id={a.agent} /></span>
              <span className="tnum shrink-0 text-right text-[11px] whitespace-nowrap text-faint">
                {a.recent.runs} in {windows.recent_h ?? 24} h · {a.baseline.runs} in {windows.baseline_d ?? 30} d before
              </span>
            </DrillLink>
          </li>
        ))}
      </ul>
    </section>
  );
}


/** The agent's two drill-downs: its node on the dependency map, and a new benchmark for it, each a modal over the page. */
function AgentActions({ agent }: { agent: string }) {
  return (
    <>
      <DependencyNodeLink node={`agent:${agent}`} className={LINK_BUTTON}>
        Dependencies
      </DependencyNodeLink>
      <NewBenchmarkLink agent={agent} className={LINK_BUTTON}>
        Benchmark
      </NewBenchmarkLink>
    </>
  );
}

/** Each measure side by side, both windows. */
function MeasuresTable({ a }: { a: AgentDrift }) {
  return (
    <table className="w-full border-collapse text-[11.5px]">
      <thead>
        <tr className="border-b border-line bg-raise/40 text-left text-[10.5px] text-faint">
          <th className="px-4 py-1.5 font-medium">Measure</th>
          <th className="px-3 py-1.5 font-medium">Statistic</th>
          <th className="px-3 py-1.5 text-right font-medium">Value</th>
          <th className="px-3 py-1.5 font-medium">Threshold</th>
          <th className="px-3 py-1.5 font-medium">Last day</th>
          <th className="px-3 py-1.5 font-medium">Thirty days before</th>
          <th className="px-4 py-1.5 font-medium">Verdict</th>
        </tr>
      </thead>
      <tbody>
        {a.measures.map((m) => (
          <tr key={m.name} className={`border-b border-line align-top last:border-0 ${m.drifted ? "bg-err-bg/30" : ""}`}>
            <td data-label="" className="px-4 py-2">
              <span className={`font-medium ${m.drifted ? "text-err" : "text-fg"}`}>{measureLabel(m.name)}</span>
              {m.name === "disposition_mix" && <span className="block text-[10.5px] text-faint">{dispositionField(a)}</span>}
            </td>
            <td className="px-3 py-2 whitespace-nowrap text-dim">{STATISTIC_LABEL[m.statistic]}</td>
            <td className="px-3 py-2 text-right whitespace-nowrap">
              <span className={`tnum font-mono ${m.drifted ? "font-semibold text-err" : "text-fg"}`}>{statText(m)}</span>
            </td>
            <td className="px-3 py-2 whitespace-nowrap text-faint">{m.kind === "mix" ? `past ${m.threshold}` : `past ±${m.threshold}`}</td>
            <td className="max-w-[260px] px-3 py-2 break-words max-sm:max-w-none">
              <span className="font-mono text-[10.5px] leading-[1.5] text-dim"><Side text={sideText(m, m.recent)} /></span>
            </td>
            <td className="max-w-[260px] px-3 py-2 break-words max-sm:max-w-none">
              <span className="font-mono text-[10.5px] leading-[1.5] text-dim"><Side text={sideText(m, m.baseline)} /></span>
            </td>
            <td className="px-4 py-2">
              <span className="flex flex-col items-start gap-0.5">
                {!m.enough ? <Tag>not enough data</Tag> : m.drifted ? <Tag tone="err" solid>drifted</Tag> : <Tag tone="ok">within</Tag>}
              </span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** One agent's drift as a modal's body: the verdict, its two drill-downs, and the measures. */
function AgentDriftBody({ drift: a, line }: { drift: AgentDrift; line?: string }) {
  const verdict = driftVerdict(a);
  return (
    <div className="flex flex-col gap-3 p-4">
      {line && <span className="text-[11px] text-faint">{line}</span>}
      <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Status tone={verdict.tone}>{verdict.label}</Status>
        {a.drifted ? <span className="min-w-0 text-[11.5px] text-dim">{verdict.detail}</span> : verdict.detail && <span className="min-w-0 text-[11.5px] text-faint">{verdict.detail}</span>}
        <span className="grow" />
        <span className="flex shrink-0 flex-wrap items-center gap-1.5">
          <AgentActions agent={a.agent} />
        </span>
      </span>
      {a.measures.length ? (
        <TableScroll stack stickyFirst className="rounded-md border border-line">
          <MeasuresTable a={a} />
        </TableScroll>
      ) : (
        <p className="text-[12px] text-faint">The answer holds no measure for this agent.</p>
      )}
    </div>
  );
}

/**
 * One agent's drift, read on its own (`GET /api/drift?agent=`), as the body of a modal opened from another page:
 * both windows, the verdict, the agent's drill-downs and the measures.
 */
export function DriftBody({ agent }: { agent: string }) {
  const names = useNames();
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let stop = false;
    readDrift(agent)
      .then((r) => {
        if (stop) return;
        setReport(r);
        setError("");
      })
      .catch((e) => {
        if (!stop) setError((e as Error).message);
      });
    return () => {
      stop = true;
    };
  }, [agent]);
  const a = report?.agents.find((x) => x.agent === agent) ?? null;
  if (error) {
    return (
      <div className="p-4">
        <Failure what={`The drift of ${displayIn(names, agent)} could not be read`} message={error} />
      </div>
    );
  }
  if (!report) return <p className="p-4 text-[12px] text-faint">Reading the drift report…</p>;
  if (!a) return <p className="p-4 text-[12px] text-faint">The drift report holds no runs of <Named id={agent} /> in these windows.</p>;
  if (a.hidden) return <p className="p-4 text-[12px] text-dim">{RUNS_HIDDEN}, so its drift is not shown.</p>;
  return <AgentDriftBody drift={a} line={windowsLine(a, report.windows)} />;
}

/** One agent's drift in a modal over the page the person is on; "Go to page" opens the drift page for that agent. */
export function DriftModal({ agent, onClose }: { agent: string; onClose: () => void }) {
  return (
    <DrillModal title={<>Drift · <Named id={agent} /></>} href={`/drift?agent=${encodeURIComponent(agent)}`} size="xl" onClose={onClose}>
      <DriftBody agent={agent} />
    </DrillModal>
  );
}

/** One agent's drift: its verdict, both windows, and each measure side by side. The agent's name opens it in a modal. */
export function AgentCard({ drift: a, single, windows }: { drift: AgentDrift; single: boolean; windows: Report["windows"] }) {
  const verdict = driftVerdict(a);
  return (
    <section className="flex flex-col overflow-hidden rounded-md border border-line bg-surface">
      <div data-hue={hueFor(a.drifted ? "refusal" : "agent")} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-raise/55 px-4 py-2.5">
        <span className="flex min-w-0 grow basis-[22rem] flex-col gap-1">
          <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            {single ? (
              <span className="text-[13px] font-semibold text-fg"><Named id={a.agent} /></span>
            ) : (
              <DrillLink
                href={`/drift?agent=${encodeURIComponent(a.agent)}`}
                title={<>Drift · <Named id={a.agent} /></>}
                subtitle={windowsLine(a, windows)}
                size="xl"
                modal={() => <AgentDriftBody drift={a} />}
                className="focusable rounded-sm text-[13px] font-semibold text-fg hover:underline"
              >
                <Named id={a.agent} />
              </DrillLink>
            )}
            <Status tone={verdict.tone}>{verdict.label}</Status>
            {verdict.detail && <span className={`min-w-0 text-[11.5px] ${a.drifted ? "text-dim" : "text-faint"}`}>{verdict.detail}</span>}
          </span>
          <span className="text-[11px] text-faint">{windowsLine(a, windows)}</span>
        </span>
        <span className="flex shrink-0 flex-wrap items-center gap-1.5">
          <AgentActions agent={a.agent} />
        </span>
      </div>
      <TableScroll stack stickyFirst>
        <MeasuresTable a={a} />
      </TableScroll>
    </section>
  );
}
