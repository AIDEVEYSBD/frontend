"use client";

import type { DrillOptions } from "../drill";
import { Checkbox } from "../forms";
import { Status, Tag } from "../ui";
import { fmtUsd } from "@/lib/api/security-ui";

/**
 * The control room's register rows (W3-security-ui-02): every attached agent and application the estate read carries
 * (`GET /api/control` `workloads`, agentfactory/estate/room.py), drawn from that one answer, so the page asks no list of
 * its own. Each row and each figure opens a modal over the page, with "Go to page" to the workload's own page; the address
 * never changes. A cost the service gives as null (a call with no price) reads "unknown", never $0; any figure the answer leaves
 * out or does not give as a number is null and reads "unknown", never 0.
 */

export type RoomWindow = "24h" | "7d" | "30d" | "90d" | "all";

/** One window's figures of a workload, as the estate read gives them; null where the answer gives no number (unknown). */
export interface WorkloadFigures {
  runs: number | null;
  calls: number | null;
  /** Null when any call had no price: unknown. */
  cost: number | null;
  unpricedCalls: number | null;
  denials: number | null;
  kills: number | null;
  findings: { total: number | null; by_family: Record<string, number>; notScreened?: number | null };
  gatesAsked: number | null;
}

export interface RoomWorkload {
  id: string;
  kind: "agent" | "application";
  name: string;
  state: string;
  deployed: boolean;
  team: string | null;
  approvedAt: string | null;
  /** Runs running now; null when the answer does not say. */
  active: number | null;
  /** Runs waiting at a gate now; null when the answer does not say. */
  pending: number | null;
  /** Approvals it asked for that wait; null when the answer does not say. */
  askedWaiting: number | null;
  byWindow: Partial<Record<RoomWindow, WorkloadFigures>>;
  /** The figures are of the reader's own runs alone: others may have run it, so a 0 is never drawn. */
  runsHidden: boolean;
}

/** In place of figures the reader has no run behind. */
export const RUNS_HIDDEN = "You can't see its runs";

export type WorkloadFigure = "workload" | "runs" | "calls" | "cost" | "findings" | "gates";

/** A figure as the answer gives it; anything else (missing, a string, NaN) is null: unknown, never 0. */
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** A figure as the page shows it: null reads "unknown". */
export const figureText = (v: number | null): string => (v === null ? "unknown" : String(v));

/** "3 runs", "1 run", or "runs unknown". */
const countText = (v: number | null, one: string, many: string): string => (v === null ? `${many} unknown` : `${v} ${v === 1 ? one : many}`);

function figuresOf(x: unknown): WorkloadFigures | null {
  if (!x || typeof x !== "object") return null;
  const o = x as Record<string, unknown>;
  const f = o.findings && typeof o.findings === "object" ? (o.findings as Record<string, unknown>) : {};
  const byFamily = f.by_family && typeof f.by_family === "object" ? (f.by_family as Record<string, unknown>) : {};
  return {
    runs: num(o.runs),
    calls: num(o.calls),
    cost: typeof o.cost === "number" ? o.cost : null,
    unpricedCalls: num(o.unpricedCalls),
    denials: num(o.denials),
    kills: num(o.kills),
    findings: { total: num(f.total), by_family: Object.fromEntries(Object.entries(byFamily).flatMap(([k, v]) => { const n = num(v); return n === null ? [] : [[k, n]]; })), notScreened: num(f.not_screened) },
    gatesAsked: num(o.gatesAsked),
  };
}

/** The estate answer's `workloads` list; null when the answer carries none (an older service), so it is never read as "none". */
export function roomWorkloadsOf(body: unknown): RoomWorkload[] | null {
  const list = body && typeof body === "object" ? (body as { workloads?: unknown }).workloads : undefined;
  if (!Array.isArray(list)) return null;
  return list
    .filter((w): w is Record<string, unknown> => Boolean(w) && typeof w === "object" && typeof (w as { id?: unknown }).id === "string")
    .map((w) => ({
      id: w.id as string,
      kind: w.kind === "application" ? "application" : "agent",
      name: typeof w.name === "string" && w.name ? w.name : (w.id as string),
      state: typeof w.state === "string" ? w.state : "",
      deployed: w.deployed === true,
      team: typeof w.team === "string" ? w.team : null,
      approvedAt: typeof w.approved_at === "string" ? w.approved_at : null,
      active: num(w.active),
      pending: num(w.pending),
      askedWaiting: num(w.askedWaiting),
      byWindow: Object.fromEntries(
        Object.entries(w.byWindow && typeof w.byWindow === "object" ? (w.byWindow as Record<string, unknown>) : {})
          .map(([k, v]) => [k, figuresOf(v)])
          .filter(([, v]) => v !== null),
      ) as Partial<Record<RoomWindow, WorkloadFigures>>,
      runsHidden: w.runs_hidden === true,
    }));
}

/** A cost as the page shows it: null is "unknown" (a call had no price), never $0. */
export const costText = (c: number | null): string => (c === null ? "unknown" : fmtUsd(c));

const KIND_LABEL = { agent: "Attached agent", application: "Application" } as const;

const FIGURE_LABEL: Record<WorkloadFigure, string> = {
  workload: "now and in the window",
  runs: "runs",
  calls: "model calls",
  cost: "cost",
  findings: "screening findings",
  gates: "gates asked",
};

/** The modal's frame for a workload's row or one of its figures: "Go to page" leads to the workload's own page. */
export function workloadDrillOptions(w: RoomWorkload, figure: WorkloadFigure, win: RoomWindow): DrillOptions {
  return {
    title: `${w.name} · ${FIGURE_LABEL[figure]}`,
    subtitle: `${KIND_LABEL[w.kind]} · ${w.id}${w.runsHidden && !w.byWindow[win]?.runs ? "" : ` · figures for ${win === "all" ? "all time" : `the last ${win}`}, from the estate read`}`,
    href: `/workloads/${encodeURIComponent(w.id)}`,
    size: "md",
  };
}

function stateTone(w: RoomWorkload): "ok" | "warn" | "err" | "neutral" {
  if (w.deployed) return "ok";
  if (w.state === "rejected" || w.state === "blocked") return "err";
  return w.state === "proposed" ? "warn" : "neutral";
}

/** What the modal shows: the workload now, and its figures in the window. */
export function WorkloadFiguresBody({ w, win }: { w: RoomWorkload; win: RoomWindow }) {
  const f = w.byWindow[win] ?? null;
  const about: [string, string][] = [
    ["Kind", KIND_LABEL[w.kind]],
    ["State", w.state || "not stated"],
  ];
  const rows: [string, string][] = w.runsHidden ? [...about, ...(f?.runs ? ([["Runs you can see", figureText(f.runs)], ["Their model calls", figureText(f.calls)], ["Their cost", costText(f.cost)]] as [string, string][]) : ([["Runs", RUNS_HIDDEN]] as [string, string][]))] : [
    ...about,
    ["Runs in flight", figureText(w.active)],
    ["Waiting at a gate", figureText(w.pending)],
    ["Approvals it asked for, waiting", figureText(w.askedWaiting)],
    ...((f
      ? [
          ["Runs", figureText(f.runs)],
          ["Model calls", figureText(f.calls)],
          ["Cost", f.unpricedCalls ? `${costText(f.cost)} (${f.unpricedCalls} call${f.unpricedCalls === 1 ? "" : "s"} with no price)` : costText(f.cost)],
          ["Refusals", figureText(f.denials)],
          ["Runs killed", figureText(f.kills)],
          ["Screening findings", f.findings.total ? `${f.findings.total} (${Object.entries(f.findings.by_family).map(([k, v]) => `${k} ${v}`).join(", ")})` : figureText(f.findings.total)],
          ...(f.findings.notScreened ? [["Not screened", `${f.findings.notScreened} (the screener could not answer)`]] : []),
          ["Gates asked", figureText(f.gatesAsked)],
        ]
      : [["Figures", `not in the answer for ${win}`]]) as [string, string][]),
  ];
  return (
    <dl className="grid grid-cols-[minmax(0,220px)_minmax(0,1fr)] gap-x-4 gap-y-1.5 px-4 py-3 text-[12px]" data-workload-figures={w.id}>
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-faint">{k}</dt>
          <dd className="tnum text-fg">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

const figureButton = "focusable tnum cursor-pointer rounded-sm bg-surface px-1 text-right text-[11.5px] text-faint hover:underline";

/** The register rows under the native agents: each name and each figure is a button that opens the workload's modal. */
export function WorkloadRows({
  workloads,
  win,
  onOpen,
  selected,
  onSelect,
  held = {},
}: {
  workloads: RoomWorkload[];
  win: RoomWindow;
  onOpen: (w: RoomWorkload, figure: WorkloadFigure) => void;
  /** The ids ticked for a fleet action. Attached agents take a tick; an application has no runs to pause or stop. */
  selected?: ReadonlySet<string>;
  onSelect?: (id: string, on: boolean) => void;
  /** The agents held back now, by id (`GET /api/fleet` `paused`). */
  held?: Record<string, { mode?: string; reason?: string }>;
}) {
  return (
    <>
      {workloads.map((w) => {
        const f = w.byWindow[win] ?? null;
        const fig = (figure: WorkloadFigure, text: string, label: string, warn = false) => (
          <button type="button" aria-haspopup="dialog" aria-label={`${w.name}: ${label}`} data-figure={figure} onClick={() => onOpen(w, figure)} className={`${figureButton} ${warn ? "text-warn" : ""}`}>
            {text}
          </button>
        );
        return (
          <div key={w.id} data-workload={w.id} className="grid grid-cols-[minmax(0,1fr)_auto_auto_auto_auto_auto] items-center gap-3 border-b border-line px-4 py-2.5">
            <span className="flex min-w-0 items-center gap-2.5">
            {onSelect && (w.kind === "agent" ? <Checkbox aria-label={`Select ${w.name}`} checked={selected?.has(w.id) ?? false} onChange={(on) => onSelect(w.id, on)} /> : <span aria-hidden className="size-4 shrink-0" />)}
            <button type="button" aria-haspopup="dialog" data-figure="workload" onClick={() => onOpen(w, "workload")} className="focusable flex min-w-0 cursor-pointer items-center gap-2 rounded-sm bg-surface text-left hover:underline">
              <span className="truncate text-[12.5px] font-semibold text-fg">{w.name}</span>
              <Tag>{w.kind === "application" ? "Application" : "Agent"}</Tag>
            </button>
            </span>
            <span className="flex items-center gap-1">
              <Status tone={stateTone(w)}>{w.deployed ? "Approved" : w.state || "state not stated"}</Status>
              {held[w.id] && <span title={held[w.id].reason}><Status tone="warn">{held[w.id].mode === "drain" ? "Draining" : "Paused"}</Status></span>}
              {w.active === null ? <Status tone="neutral">live runs unknown</Status> : w.active > 0 && <Status tone="run">{w.active} live</Status>}
              {w.pending !== null && w.pending > 0 && <Status tone="warn">{w.pending} waiting</Status>}
            </span>
            {w.runsHidden && (f?.runs ? fig("runs", `${countText(f.runs, "run", "runs")} you can see`, `${countText(f.runs, "run", "runs")} you can see in ${win}`) : <span className="text-[11px] text-faint" data-runs-hidden>{RUNS_HIDDEN}</span>)}
            {w.runsHidden ? null : f ? fig("runs", countText(f.runs, "run", "runs"), `${countText(f.runs, "run", "runs")} in ${win}`) : <span className="text-[11px] text-faint">not in the answer</span>}
            {!w.runsHidden && f && fig("calls", countText(f.calls, "call", "calls"), `${countText(f.calls, "model call", "model calls")} in ${win}`)}
            {!w.runsHidden && f && fig("cost", costText(f.cost), `cost in ${win}: ${costText(f.cost)}`, f.cost === null)}
            {!w.runsHidden && f && fig("findings", countText(f.findings.total, "screening finding", "screening findings"), `${countText(f.findings.total, "screening finding", "screening findings")} in ${win}`)}
          </div>
        );
      })}
    </>
  );
}

/**
 * Where "open this agent" leads from the control room (W3-security-ui-34): a workload in the register (an attached agent or an
 * application) has its page at `/workloads/{id}`; a native agent keeps its configuration page until the native routers are
 * unmounted (I-05).
 */
export function agentPageHref(id: string, workloads: readonly { id: string }[] | null | undefined, native: (id: string) => string): string {
  return workloads?.some((w) => w.id === id) ? `/workloads/${encodeURIComponent(id)}` : native(id);
}
