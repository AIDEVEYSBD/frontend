"use client";

import { useMemo, useState, type ReactNode } from "react";
import { fmtUsd } from "@/lib/run-tree";
import { clock } from "@/lib/run-fold";
import { TILES_MOST, agentKey, agentLabel, flowOf, insideRunOf, parentWords, stateWords, type InsideAgent, type InsideRun } from "@/lib/subagent-flow";
import { Button, Mono, Status, Tag } from "./ui";
import { DrillLink, DrillModal } from "./drill";
import { Skeleton } from "./loaders";
import { useResource } from "./shell/resource";
import { useRunTree } from "./run-tree";
import type { LimitEntry } from "./run-limits";

/**
 * An external agent's run as its agents: one tile per agent inside it, left to right in time, side by side where their work
 * overlapped, with its calls, cost, screening and findings, and the sub-runs below. A line joins an agent to the one that
 * started it: solid as reported, dashed when only declared, none when neither. Every figure is the service's.
 */

const n = (x: number) => x.toLocaleString("en-GB");
const count = (x: number, one: string, many = `${one}s`) => `${n(x)} ${x === 1 ? one : many}`;

export const costWords = (a: Pick<InsideAgent, "costUsd" | "unpricedCalls">) => (a.costUsd === null ? `cost unknown (${count(a.unpricedCalls, "call")} with no price)` : fmtUsd(a.costUsd));

/** Its model calls' screening, each part only when there is one. */
export function screeningWords(a: InsideAgent): string {
  const s = a.screening;
  if (!s.checked && !s.notScreened) return "";
  return [s.checked ? `${n(s.checked)} screened` : "", s.flagged ? `${n(s.flagged)} flagged` : "", s.withheld ? `${n(s.withheld)} withheld` : "", s.blocked ? `${n(s.blocked)} blocked` : "", s.notScreened ? `${n(s.notScreened)} not screened` : ""].filter(Boolean).join(" · ");
}

const spanWords = (a: InsideAgent) => (a.spans.length ? `${clock(a.spans[0][0])} to ${clock(a.spans[a.spans.length - 1][1])}${a.spansTruncated ? " or later" : ""}` : "");
const backWords = (a: InsideAgent) => (a.visits > 1 ? `came back ${a.visits === 2 ? "once" : `${n(a.visits - 1)} times`}` : "");

const W = 236;
const H = 160;
const GX = 52;
const GY = 14;

function Tile({ a, run, onOpen }: { a: InsideAgent; run: InsideRun; onOpen: () => void }) {
  const state = stateWords(a, Boolean(run.ended));
  const screened = screeningWords(a);
  return (
    <button type="button" onClick={onOpen} data-agent={a.name ?? ""} className="focusable flex h-full w-full cursor-pointer flex-col gap-1 overflow-hidden rounded-md border border-line bg-surface px-3 py-2 text-left transition-colors hover:border-line-strong">
      <span className="flex w-full items-center gap-1.5">
        <span className={`min-w-0 truncate text-[12.5px] font-semibold ${a.name === null ? "text-dim italic" : "text-fg"}`} title={a.name ?? undefined}>{agentLabel(a)}</span>
        <span className="grow" />
        {a.name !== null && !a.declared && <Tag>Undeclared</Tag>}
      </span>
      <Status tone={state.tone === "neutral" ? "queue" : state.tone}>{state.text}</Status>
      <span className="text-[11px] text-dim">
        {[a.modelCalls ? count(a.modelCalls, "model call") : "", a.toolCalls ? count(a.toolCalls, "tool call") : ""].filter(Boolean).join(" · ") || "no call"} · {costWords(a)}
      </span>
      <span className="truncate text-[10.5px] text-faint" title={screened}>{screened}</span>
      <span className="truncate text-[10.5px]">
        {a.refusals > 0 && <span className="text-err">{n(a.refusals)} refused </span>}
        {a.failures > 0 && <span className="text-err">{n(a.failures)} failed </span>}
        {a.findings > 0 && <span className="text-fg">{count(a.findings, "finding")}</span>}
      </span>
      <span className="mt-auto truncate text-[10.5px] text-faint">{[spanWords(a), backWords(a)].filter(Boolean).join(" · ")}</span>
      <span className="truncate text-[10.5px] text-faint" title={parentWords(a, run.unknownParents)}>{parentWords(a, run.unknownParents)}</span>
    </button>
  );
}

/** The tiles and their lines, at fixed places, so a line always meets its tiles. Presentational. */
export function SubagentFlow({ run, onOpen }: { run: InsideRun; onOpen: (a: InsideAgent) => void }) {
  const { tiles, lines, columns } = useMemo(() => flowOf(run), [run]);
  const rows = Math.max(1, ...tiles.map((t) => t.row + 1));
  const at = new Map(tiles.map((t) => [t.key, { x: t.column * (W + GX), y: t.row * (H + GY) }]));
  const [width, height] = [columns * (W + GX) - GX, rows * (H + GY) - GY];
  return (
    <div className="relative" style={{ width, height }} data-tiles={tiles.length}>
      <svg className="pointer-events-none absolute inset-0 overflow-visible text-line-strong" width={width} height={height} aria-hidden>
        {lines.map((l) => {
          const [a, b] = [at.get(l.from)!, at.get(l.to)!];
          const same = a.x === b.x;
          // Between columns the line leaves the side that faces the child; within one it runs down the left edge.
          const right = b.x > a.x;
          const [x1, y1, x2, y2] = same ? [a.x, a.y + H / 2, b.x, b.y + H / 2] : [right ? a.x + W : a.x, a.y + H / 2, right ? b.x : b.x + W, b.y + H / 2];
          const bend = same ? `C ${x1 - 26} ${y1}, ${x2 - 26} ${y2},` : `C ${(x1 + x2) / 2} ${y1}, ${(x1 + x2) / 2} ${y2},`;
          return <path key={`${l.from}>${l.to}`} d={`M ${x1} ${y1} ${bend} ${x2} ${y2}`} fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray={l.dashed ? "5 4" : undefined} data-line={l.dashed ? "declared" : "reported"} />;
        })}
      </svg>
      {tiles.map((t) => (
        <div key={t.key} className="absolute" style={{ left: at.get(t.key)!.x, top: at.get(t.key)!.y, width: W, height: H }}>
          <Tile a={t.agent} run={run} onOpen={() => onOpen(t.agent)} />
        </div>
      ))}
    </div>
  );
}

const TH = "px-3 py-1.5 text-left text-[10.5px] font-medium text-faint";
const TD = "px-3 py-1.5 align-top text-[11.5px] text-dim";

/** The same agents as rows. Presentational. */
export function SubagentTable({ run, onOpen }: { run: InsideRun; onOpen: (a: InsideAgent) => void }) {
  return (
    <div className="af-stack overflow-x-auto rounded-md border border-line bg-surface">
      <table className="w-full min-w-[720px] border-collapse">
        <thead>
          <tr className="border-b border-line">
            {["Agent", "State", "Parent", "Model calls", "Tool calls", "Cost", "Refused", "Findings", "When"].map((h) => (
              <th key={h} className={TH}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {run.agents.map((a) => (
            <tr key={agentKey(a)} className="border-b border-line/70 last:border-b-0">
              <td className={TD} data-label="">
                <button type="button" onClick={() => onOpen(a)} className="focusable cursor-pointer rounded-sm text-left font-medium text-fg hover:underline">{agentLabel(a)}</button>
                {a.name !== null && !a.declared && <span className="ml-1.5"><Tag>Undeclared</Tag></span>}
              </td>
              <td className={TD} data-label="State">{stateWords(a, Boolean(run.ended)).text}</td>
              <td className={TD} data-label="Parent">{parentWords(a, run.unknownParents) || "—"}</td>
              <td className={`${TD} tnum`} data-label="Model calls">{n(a.modelCalls)}</td>
              <td className={`${TD} tnum`} data-label="Tool calls">{n(a.toolCalls)}</td>
              <td className={`${TD} tnum`} data-label="Cost">{costWords(a)}</td>
              <td className={`${TD} tnum ${a.refusals ? "text-err" : ""}`} data-label="Refused">{n(a.refusals)}</td>
              <td className={`${TD} tnum`} data-label="Findings">{n(a.findings)}</td>
              <td className={TD} data-label="When">{[spanWords(a), backWords(a)].filter(Boolean).join(" · ")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const CALLS_SHOWN = 100;

/** One agent over the run: what it is for, its figures, and its entries, each opening in the transcript. */
function AgentModal({ a, run, entries, onEntry, onClose }: { a: InsideAgent; run: InsideRun; entries: LimitEntry[]; onEntry?: (id: string) => void; onClose: () => void }) {
  const mine = entries.filter((e) => {
    if (e.kind === "node.enter" || e.kind === "run.start" || e.kind === "run.end") return false;
    const label = typeof e.data?.subagent === "string" ? e.data.subagent : null;
    const parent = typeof e.data?.subagent_parent === "string" ? e.data.subagent_parent : null;
    return label === a.name && (a.name === null || parent === (a.parentBasis === "reported" ? a.parent : null));
  });
  const state = stateWords(a, Boolean(run.ended));
  const facts: [string, string][] = [
    ["State", `${state.text}${a.state ? ", as reported" : ""}`],
    ["Parent", parentWords(a, run.unknownParents) || "—"],
    ["At work", [spanWords(a), backWords(a)].filter(Boolean).join(" · ") || "—"],
    ["Calls", `${count(a.modelCalls, "model call")} · ${count(a.toolCalls, "tool call")} · ${n(a.tokens)} tokens`],
    ["Cost", costWords(a)],
    ["Screening", screeningWords(a) || "no model call"],
    ["Refused, failed", `${n(a.refusals)}, ${n(a.failures)}`],
    ["Findings", n(a.findings)],
  ];
  return (
    <DrillModal title={agentLabel(a)} subtitle={a.name === null ? "Calls that named no agent" : a.declared ? a.purpose || a.name : `${a.name} · reported by the app, not declared in the policy`} size="md" onClose={onClose}>
      <dl className="grid grid-cols-[120px_minmax(0,1fr)] gap-x-3 gap-y-1.5 px-4 py-3 text-[12px]">
        {facts.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-faint">{k}</dt>
            <dd className="text-fg [overflow-wrap:anywhere]">{v}</dd>
          </div>
        ))}
      </dl>
      <h3 className="border-y border-line bg-raise/40 px-4 py-1.5 text-[11px] font-semibold text-dim">Entries · {n(mine.length)}</h3>
      {mine.length === 0 && <p className="px-4 py-2 text-[11.5px] text-faint">None you can read here.</p>}
      <ul>
        {mine.slice(0, CALLS_SHOWN).map((e) => (
          <li key={e.id} className="flex items-baseline gap-3 border-b border-line/70 px-4 py-1.5 text-[11.5px] last:border-b-0">
            <Mono className="w-10 shrink-0 text-[10.5px] text-ghost">{clock(e.t)}</Mono>
            <span className="shrink-0 text-faint">{e.kind}</span>
            <span className="min-w-0 grow truncate text-fg">{e.title}</span>
            {onEntry && <Button size="sm" variant="quiet" onClick={() => onEntry(e.id)}>Open</Button>}
          </li>
        ))}
      </ul>
      {mine.length > CALLS_SHOWN && <p className="px-4 py-2 text-[11px] text-faint">The first {CALLS_SHOWN} of {n(mine.length)}. The transcript holds them all.</p>}
    </DrillModal>
  );
}

/** The sub-runs directly below this run, each opening over the page. */
function SubRuns({ runId, live }: { runId: string; live: boolean }) {
  const { tree } = useRunTree(runId, live);
  const below = tree?.nodes.filter((x) => x.parent === runId) ?? [];
  if (!below.length) return null;
  return (
    <section aria-label="Sub-runs" className="flex flex-col gap-1.5">
      <h3 className="text-[11.5px] font-semibold text-dim">Sub-runs · {below.length}</h3>
      <div className="flex flex-wrap gap-2">
        {below.map((x) => (
          <DrillLink key={x.run} href={`/runs?id=${encodeURIComponent(x.run)}`} className="focusable flex max-w-full flex-col gap-0.5 rounded-md border border-line bg-surface px-3 py-2 hover:border-line-strong">
            <span className="text-[12px] font-medium text-fg">{x.agent}</span>
            <Mono className="text-[10.5px] text-faint [overflow-wrap:anywhere]">{x.run}</Mono>
            <span className="text-[11px] text-dim">{x.state} · {x.cost === null ? "cost unknown" : fmtUsd(x.cost)}</span>
          </DrillLink>
        ))}
      </div>
    </section>
  );
}

export function useInside(runId: string, live: boolean) {
  return useResource<InsideRun>(runId ? `/api/runs/${encodeURIComponent(runId)}/subagents` : null, insideRunOf, live ? { pollMs: 10_000 } : {});
}

/** The run page's Agents view for an external agent's run. */
export function RunSubagents({ runId, live, entries, onEntry }: { runId: string; live: boolean; entries: LimitEntry[]; onEntry?: (id: string) => void }) {
  const got = useInside(runId, live);
  if (got.error && !got.data) return <p className="p-5 text-[12.5px] text-err" role="alert">The agents could not be read: {got.error.text}</p>;
  if (!got.data) return <div className="p-5"><Skeleton lines={4} /></div>;
  return <InsideView run={got.data} entries={entries} onEntry={onEntry} below={<SubRuns runId={runId} live={live} />} />;
}

/** The agents of a run already read. */
export function InsideView({ run, entries, onEntry, below }: { run: InsideRun; entries: LimitEntry[]; onEntry?: (id: string) => void; below?: ReactNode }) {
  const [as, setAs] = useState<"flow" | "table" | null>(null);
  const [open, setOpen] = useState<InsideAgent | null>(null);
  const view = as ?? (run.agents.length > TILES_MOST ? "table" : "flow");
  const named = run.agents.filter((a) => a.name !== null).length;
  return (
    <div className="flex min-h-0 grow flex-col gap-4 overflow-auto p-5" data-run-subagents={run.agents.length}>
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-[13px] font-semibold text-fg">{named ? count(named, "agent") : "No agent named"} in this run</h2>
        <span className="text-[11.5px] text-dim">
          {count(run.totals.modelCalls, "model call")} · {count(run.totals.toolCalls, "tool call")} · {run.totals.costUsd === null ? "cost unknown" : fmtUsd(run.totals.costUsd)}
        </span>
        <span className="grow" />
        {run.agents.length > 0 && (
          <span role="radiogroup" aria-label="Agents as" className="inline-flex items-center gap-px rounded-md border border-line bg-raise p-px">
            {(["flow", "table"] as const).map((v) => (
              <button key={v} type="button" role="radio" aria-checked={view === v} onClick={() => setAs(v)} className={`focusable cursor-pointer rounded-sm px-2 py-0.5 text-[11px] max-sm:min-h-8 ${view === v ? "bg-surface font-semibold text-fg" : "font-medium text-faint hover:text-dim"}`}>
                {v === "flow" ? "Flow" : "Table"}
              </button>
            ))}
          </span>
        )}
      </div>
      {!named && <p className="text-[12px] text-faint">The app did not say which of its agents made each call.</p>}
      {run.loops.length > 0 && <p className="text-[11.5px] text-warn">Parent loop reported: {run.loops.join(", ")}.</p>}
      {run.agents.length > 0 && (view === "flow" ? <div className="shrink-0 overflow-x-auto py-1 pl-7"><SubagentFlow run={run} onOpen={setOpen} /></div> : <SubagentTable run={run} onOpen={setOpen} />)}
      {run.idle.length > 0 && <p className="text-[11.5px] text-faint">Declared, not seen in this run: {run.idle.map((i) => i.title || i.name).join(", ")}.</p>}
      {below}
      {open && <AgentModal a={open} run={run} entries={entries} onClose={() => setOpen(null)} onEntry={onEntry && ((id) => { setOpen(null); onEntry(id); })} />}
    </div>
  );
}

/** The agents of one run in a line each, for a row of the runs list. Read when it is opened. */
export function SubagentLines({ runId }: { runId: string }) {
  const got = useInside(runId, false);
  if (got.error) return <p className="px-4 py-2 text-[11.5px] text-err" role="alert">The agents could not be read: {got.error.text}</p>;
  if (!got.data) return <p className="px-4 py-2 text-[11.5px] text-faint" role="status">Reading its agents…</p>;
  const run = got.data;
  return (
    <ul className="flex flex-col gap-1 px-4 pt-1 pb-3 pl-8" data-subagent-lines={run.agents.length}>
      {run.agents.map((a) => (
        <li key={agentKey(a)} className="flex flex-wrap items-baseline gap-x-3 text-[11.5px] text-dim">
          <span className={`min-w-[140px] font-medium ${a.name === null ? "text-dim italic" : "text-fg"}`}>{agentLabel(a)}</span>
          <span>{count(a.modelCalls, "model call")} · {count(a.toolCalls, "tool call")} · {costWords(a)}</span>
          {a.findings > 0 && <span>{count(a.findings, "finding")}</span>}
          {a.refusals > 0 && <span className="text-err">{n(a.refusals)} refused</span>}
          <span className="text-faint">{stateWords(a, Boolean(run.ended)).text}</span>
          {a.name !== null && !a.declared && <Tag>Undeclared</Tag>}
        </li>
      ))}
    </ul>
  );
}

/** The rail beside an external run's transcript: its agents in the order they first worked, each with its state by report. */
export function SubagentRail({ runId, live, onOpen }: { runId: string; live: boolean; onOpen: () => void }) {
  const got = useInside(runId, live);
  if (got.error && !got.data) return <span className="px-1 text-[11.5px] leading-[1.5] text-err" role="alert">The agents could not be read.</span>;
  if (!got.data) return <span className="px-1 text-[11.5px] text-faint">Reading its agents…</span>;
  const run = got.data;
  if (!run.agents.some((a) => a.name !== null)) return <span className="px-1 text-[11.5px] leading-[1.5] text-faint">The app did not say which of its agents made each call.</span>;
  return (
    <>
      {run.agents.map((a) => (
        <button key={agentKey(a)} type="button" onClick={onOpen} className="focusable flex shrink-0 cursor-pointer flex-col items-start gap-0.5 rounded-sm px-1 py-1 text-left hover:bg-raise md:shrink">
          <span className={`max-w-full truncate text-[12px] ${a.name === null ? "text-dim italic" : "font-medium text-fg"}`} title={a.name ?? undefined}>{agentLabel(a)}</span>
          <span className="text-[10.5px] text-faint">{count(a.modelCalls + a.toolCalls, "call")} · {stateWords(a, Boolean(run.ended)).text}</span>
        </button>
      ))}
    </>
  );
}
