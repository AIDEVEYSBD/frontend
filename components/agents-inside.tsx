"use client";

import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Button, TableScroll, Tag } from "./ui";
import { DrillModal } from "./drill";
import { whenText } from "@/lib/lifecycle";
import { RunDepth } from "./run-depth";
import { OwnOnlyLine } from "./own-only";
import { getSubagents, subagentCostText, type SubagentFigures, type SubagentRow, type SubagentsAnswer } from "@/lib/api/subagents";

/**
 * "Agents inside": the agents within one workload's agent, in a modal over
 * the page (a drill-down never navigates). An attached agent such as SAST
 * labels each call with the agent inside it that made it; a platform-built
 * agent lists the nodes of its definition. The door is
 * `GET /api/subagents` (lib/api/subagents.ts); every figure here is the
 * door's, the totals row included.
 *
 * The labelled agents of an attached agent share its runs, so there is no
 * kill per label: a run is stopped whole, from the Runs page.
 */

type Of = { workload: string } | { agent: string };

const n = (v: number) => v.toLocaleString("en-US");

function FiguresCells({ f }: { f: SubagentFigures }) {
  const td = "px-3 py-2 align-top";
  return (
    <>
      <td className={`${td} tnum text-right`}>{n(f.runs)}</td>
      <td className={`${td} tnum text-right`}>{n(f.model_calls)}</td>
      <td className={td}>
        {f.models.length ? (
          f.models.map((m) => (
            <span key={m} className="block font-mono text-[10.5px] leading-[1.6] whitespace-nowrap text-dim">
              {m}
            </span>
          ))
        ) : (
          <span className="text-faint">—</span>
        )}
      </td>
      <td className={`${td} tnum text-right whitespace-nowrap`}>
        {/* One span, so the spaces around the slash survive when the row stacks on a phone. */}
        <span>
          {n(f.tokens_in)} <span className="text-faint">/</span> {n(f.tokens_out)}
        </span>
      </td>
      <td className={`${td} tnum text-right whitespace-nowrap ${f.cost_usd === null && f.unpriced_calls ? "text-warn" : ""}`}>{subagentCostText(f)}</td>
      <td className={td}>
        <span className="tnum">{n(f.tool_calls)}</span>
        {f.tools.map((t) => (
          <span key={t.name} className="block font-mono text-[10.5px] leading-[1.6] whitespace-nowrap text-dim">
            {t.name} <span className="tnum text-faint">×{t.calls}</span>
          </span>
        ))}
      </td>
      <td className={`${td} tnum text-right ${f.refusals ? "text-err" : ""}`}>{n(f.refusals)}</td>
      <td className={`${td} tnum text-right`}>{n(f.findings)}</td>
      <td className={`${td} min-w-[92px] text-dim`}>{f.last_seen ? whenText(f.last_seen) : "—"}</td>
    </>
  );
}

/** Who starts it, and whose word that is. */
export function parentsWords(r: Pick<SubagentRow, "parents">): string {
  if (!r.parents.length) return "Parent not reported";
  return `Under ${r.parents.map((p) => `${p.name === "." ? "the run" : p.name}${p.basis === "declared" ? " (declared)" : ""}`).join(", ")}`;
}

function NameCell({ r }: { r: SubagentRow }) {
  return (
    // Stacked on a phone, the name heads its card rather than taking a label.
    <td data-label="" className="min-w-[168px] px-4 py-2 align-top">
      <span className="flex flex-wrap items-center gap-1.5">
        {r.name === null ? <span className="text-dim italic">Not labelled</span> : <span title={r.name} className={r.title ? "text-[11.5px] font-medium break-words text-fg" : "font-mono text-[11.5px] font-medium break-words text-fg"}>{r.title || r.name}</span>}
        {r.name !== null && r.source === "reported" && r.declared === undefined && (
          <span title="The agent named this itself, in the X-Agentfactory-Subagent header of its calls.">
            <Tag tone="queue">reported by the agent</Tag>
          </span>
        )}
        {r.name !== null && r.declared !== undefined && (
          <span title={r.declared ? "In the agent's approved policy." : "Its calls name it, and the agent's approved policy does not declare it."}>
            <Tag tone={r.declared ? "ok" : "neutral"}>{r.declared ? "Declared" : "Undeclared"}</Tag>
          </span>
        )}
      </span>
      {r.title && <span className="block font-mono text-[10.5px] text-faint">{r.name}</span>}
      {r.purpose && <span className="block max-w-[260px] text-[11px] leading-[1.45] text-dim">{r.purpose}</span>}
      {r.name !== null && r.source === "reported" && r.declared !== undefined && <span className="block text-[10.5px] text-faint">{parentsWords(r)}</span>}
    </td>
  );
}

function AgentsTable({ answer }: { answer: SubagentsAnswer }) {
  const th = "px-3 py-2 font-medium whitespace-nowrap";
  return (
    // Below 640 each agent is a card of label: value lines; wider, the table scrolls inside the modal with the names held in view.
    <TableScroll stack stickyFirst>
      <table className="w-full min-w-[880px] border-collapse text-[11.5px]">
        <thead className="sticky top-0 z-10 bg-surface">
          <tr className="border-b border-line text-left text-[10.5px] text-faint">
            <th className={`${th} pl-4`}>Agent</th>
            <th className={`${th} text-right`}>Runs</th>
            <th className={`${th} text-right`}>Model calls</th>
            <th className={th}>Models</th>
            <th className={`${th} text-right`}>Tokens in / out</th>
            <th className={`${th} text-right`}>Cost</th>
            <th className={th}>Tool calls</th>
            <th className={`${th} text-right`}>Refusals</th>
            <th className={`${th} text-right`}>Findings</th>
            <th className={th}>Last seen</th>
          </tr>
        </thead>
        <tbody>
          {answer.agents.map((r) => (
            <tr key={`${r.source}:${r.name ?? "\u0000"}`} className="border-b border-line">
              <NameCell r={r} />
              <FiguresCells f={r} />
            </tr>
          ))}
        </tbody>
        {/* The totals row is a body of its own (not a tfoot), so it stacks with the rows on a phone. */}
        <tbody>
          <tr className="bg-raise/50 font-medium">
            {/* Solid inline, so the sticky first cell keeps the totals row's tint. */}
            <td data-label="" className="px-4 py-2 align-top text-dim" style={{ background: "color-mix(in srgb, var(--color-raise) 50%, var(--color-surface))" }}>
              Total
            </td>
            <FiguresCells f={answer.totals} />
          </tr>
        </tbody>
      </table>
    </TableScroll>
  );
}

/** What the modal shows: the failure, the read in flight, the service's reason for no agent or no calls, or the table. Pure. */
export function insideView(answer: SubagentsAnswer | null, error: string): { kind: "error" | "reading" | "none" | "own" | "empty" | "table"; text: string } {
  if (error) return { kind: "error", text: `Could not read the agents inside: ${error}` };
  if (!answer) return { kind: "reading", text: "Reading…" };
  if (!answer.agent) return { kind: "none", text: answer.reason || "No agent is connected to this workload." };
  // Zeros for runs the reader may not see would say that nothing ran.
  if (answer.ownOnly && !answer.totals.runs) return { kind: "own", text: "" };
  if (!answer.agents.length) return { kind: "empty", text: answer.reason || "No calls are recorded for it yet." };
  return { kind: "table", text: "" };
}

function useAgentsInside(of: Of) {
  const [answer, setAnswer] = useState<SubagentsAnswer | null>(null);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  const key = "workload" in of ? `w:${of.workload}` : `a:${of.agent}`;

  useEffect(() => {
    let live = true;
    getSubagents(of)
      .then((a) => {
        if (!live) return;
        setAnswer(a);
        setError("");
      })
      .catch((e: Error) => {
        if (!live) return;
        setError(e.message || "the request failed");
      });
    return () => {
      live = false;
    };
    // `of` is read through its key, so a new object for the same workload does not read again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tick]);

  return { answer, error, again: () => setTick((t) => t + 1) };
}

/** The agents and how deep their sub-runs are expected to go, with no frame: the modal's body, and a section of an agent's or a use case's record. */
export function AgentsInsidePanel({ of, answer, error, again }: { of: Of } & ReturnType<typeof useAgentsInside>) {
  const view = insideView(answer, error);
  return (
    <div className="flex min-w-0 flex-col">
      {answer?.agent?.kind === "attached" && <RunDepth workload={"workload" in of ? of.workload : of.agent} />}
      {view.kind === "error" ? (
        <div className="flex flex-wrap items-center gap-3 px-4 py-4">
          <p className="min-w-0 grow text-[12px] leading-[1.5] text-err" role="alert">
            {view.text}
          </p>
          <Button size="sm" variant="solid" tone="neutral" onClick={again}>
            Try again
          </Button>
        </div>
      ) : view.kind === "reading" ? (
        <p className="px-4 py-4 text-[12px] text-faint">{view.text}</p>
      ) : view.kind === "own" && answer?.ownOnly ? (
        <OwnOnlyLine own={answer.ownOnly} none className="px-4 py-4" />
      ) : view.kind !== "table" || !answer ? (
        <p className="px-4 py-4 text-[12px] text-dim">{view.text}</p>
      ) : (
        <>
          {answer.ownOnly && <OwnOnlyLine own={answer.ownOnly} className="border-b border-line px-4 py-2" />}
          <AgentsTable answer={answer} />
        </>
      )}
    </div>
  );
}

/** The same as a section of a record: `<AgentsInsideSection of={{ workload: id }} />`. */
export function AgentsInsideSection({ of }: { of: Of }) {
  const got = useAgentsInside(of);
  return (
    <section aria-label="Agents inside" className="overflow-hidden rounded-md border border-line bg-surface">
      <h3 className="border-b border-line px-4 py-2 text-[12px] font-semibold text-fg">Agents inside{got.answer?.agents.length ? ` · ${got.answer.agents.filter((a) => a.name !== null).length}` : ""}</h3>
      <AgentsInsidePanel of={of} {...got} />
    </section>
  );
}

const KINDS = { attached: "attached agent", saved: "platform-built agent", application: "application" } as const;

export function AgentsInsideModal({ of, onClose }: { of: Of; onClose: () => void }) {
  const got = useAgentsInside(of);
  const { answer } = got;
  const who = answer?.agent ? `${answer.agent.id} · ${KINDS[answer.agent.kind]}` : "workload" in of ? `Workload ${of.workload}` : `Agent ${of.agent}`;

  return createPortal(
    <DrillModal
      title="Agents inside"
      count={answer?.agent ? answer.agents.length : undefined}
      subtitle={
        <>
          <span className="font-mono">{who}</span>
          {answer?.agent && <span className="block">Stopping a run stops all its agents.</span>}
        </>
      }
      onClose={onClose}
    >
      <AgentsInsidePanel of={of} {...got} />
    </DrillModal>,
    document.body,
  );
}

/** The solid button that opens the modal; for a workload's card or an attached agent's page. */
export function AgentsInsideButton({ of, size = "sm" }: { of: Of; size?: "sm" | "md" }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return (
    <>
      <Button size={size} variant="solid" tone="neutral" onClick={() => setOpen(true)}>
        Agents inside
      </Button>
      {open && <AgentsInsideModal of={of} onClose={close} />}
    </>
  );
}
