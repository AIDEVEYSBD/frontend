"use client";

import { fmtUsd } from "@/lib/run-tree";
import { NO_SUBAGENTS, agentKey, agentLabel, agentsNamed, insideRunOf, nested, parentWords, runAgentsHref, stateWords, type InsideAgent, type InsideRun } from "@/lib/subagent-flow";
import { Button, Tag } from "./ui";
import { useResource } from "./shell/resource";

/**
 * The agents inside an external agent's run, a line each: in the run's pop-up wherever one opens, and in the runs list. Read from
 * `GET /api/runs/{id}/subagents`, the answer the run's Agents view draws, so no figure is counted a second time here.
 */

const n = (x: number) => x.toLocaleString("en-GB");
export const count = (x: number, one: string, many = `${one}s`) => `${n(x)} ${x === 1 ? one : many}`;
export const costWords = (a: Pick<InsideAgent, "costUsd" | "unpricedCalls">) => (a.costUsd === null ? `cost unknown (${count(a.unpricedCalls, "call")} with no price)` : fmtUsd(a.costUsd));

export function useInside(runId: string, live: boolean) {
  return useResource<InsideRun>(runId ? `/api/runs/${encodeURIComponent(runId)}/subagents` : null, insideRunOf, live ? { pollMs: 10_000 } : {});
}

/** A mark for an agent the app named and its list of subagents does not hold; what that means is on hover. */
export function Undeclared({ a }: { a: Pick<InsideAgent, "name" | "declared"> }) {
  if (a.name === null || a.declared) return null;
  return <span className="inline-flex" title="The app named this agent in its calls. It is not in the app's list of subagents. Its calls work as usual."><Tag>Undeclared</Tag></span>;
}

/** Each agent in a line, under the one that started it; the calls that named none keep a line of their own. Presentational. */
export function AgentRows({ run }: { run: InsideRun }) {
  if (!agentsNamed(run)) return <p className="text-[12px] text-dim">{NO_SUBAGENTS}</p>;
  return (
    <ul className="flex min-w-0 flex-col" data-subagent-lines={run.agents.length}>
      {nested(run).map(({ agent: a, depth }) => (
        <li key={agentKey(a)} className="flex flex-col gap-0.5 border-t border-line/70 py-1.5 first:border-t-0" style={{ paddingLeft: Math.min(depth, 4) * 16 }}>
          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className={`text-[12px] [overflow-wrap:anywhere] ${a.name === null ? "text-dim italic" : "font-medium text-fg"}`}>{agentLabel(a)}</span>
            <Undeclared a={a} />
            <span className="text-[11px] text-faint">{[parentWords(a, run.unknownParents), stateWords(a, Boolean(run.ended)).text].filter(Boolean).join(" · ")}</span>
          </span>
          <span className="tnum text-[11.5px] text-dim">
            {count(a.modelCalls, "model call")} · {count(a.toolCalls, "tool call")} · {costWords(a)} · {count(a.findings, "finding")}
            {a.refusals > 0 && <span className="text-err"> · {n(a.refusals)} refused</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Reading({ runId, live }: { runId: string; live: boolean }) {
  const got = useInside(runId, live);
  if (got.error && !got.data) return <p className="text-[12px] text-err" role="alert">The agents could not be read: {got.error.text}</p>;
  if (!got.data) return <p className="text-[12px] text-faint" role="status">Reading its agents…</p>;
  const named = agentsNamed(got.data);
  return (
    <>
      {named > 0 && (
        <div className="mb-1 flex flex-wrap items-center gap-2">
          <span className="grow text-[12px] font-semibold text-fg">{count(named, "agent")}</span>
          <Button size="sm" href={runAgentsHref(runId)}>Open Agents view</Button>
        </div>
      )}
      <AgentRows run={got.data} />
    </>
  );
}

/** The agents in a run's pop-up, for a run an external agent opened. */
export function RunAgents({ runId, live, className = "" }: { runId: string; live: boolean; className?: string }) {
  return (
    <section aria-label="Agents in this run" data-run-agents className={`min-w-0 ${className}`}>
      <Reading key={runId} runId={runId} live={live} />
    </section>
  );
}
