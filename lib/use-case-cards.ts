/**
 * The Workloads page (`/use-cases`) as data: one card per use-case workload on the workload register
 * (`GET /api/workloads/register`, api/workloads.md section 2). No workload id is known here; every card comes from a
 * register row. Pure.
 *
 * Which rows are use cases. The register's `kind` alone is not enough. Migration 0160 seeds the product's use cases as
 * `declared` rows (no key of its own). An agent attached under the same id (the SAST agent's id must equal its workload's,
 * deploy/SAST.md) turns that row into `kind: "agent"` (the trigger `workloads_from_attached`), and the row keeps its
 * catalogue fields. So a card is shown for a row, not retired, that is either
 *   - declared: named by the product or by a use case, holding no key of its own, or
 *   - in the catalogue (api/workloads.md section 2): it has its own console address (`console_url`, what WORKLOAD_URLS
 *     seeds), names the agent that runs it (`runner`, what WORKLOAD_AGENTS seeds), or has the register's one-line
 *     description (`line`). Only 0160's seed and an edit of the register's own fields write `line`; onboarding, attaching
 *     and registering never do, so an attached use case with no console address yet keeps its card.
 * An agent or chatbot onboarded with none of these is not a use case here; it stays on Apps and agents.
 *
 * How far each has got, from what the register says (each stage needs the one before):
 *   registered  the row is on the register. A declared row's own `state` is always "approved" (it has nothing to
 *               approve), so that field is never read as an approval.
 *   approved    the use case that binds it is approved (`use_case.state`), and a link to it, if any, too (`use_case.binding`).
 *               A run of it needs this (usecases/binding.py).
 *   set up      the agent that runs it is approved and has a working key: the row itself when an agent is attached under
 *               its id, otherwise the register row of the agent its `runner` names.
 *   live        set up, and a run is on record (`last_run`).
 * Blocked (the row, or the agent that runs it) is said as blocked, not as one of the four.
 *
 * The last run is the register row's own `last_run`: the newest run the agent of that id started, or any run filed under
 * the workload (register.py `_ROWS`). It comes in the same answer, so it fails only with the register read. A row without
 * the field is "unknown", never "no run yet".
 */

import { RUNS_HIDDEN } from "@/lib/runs-hidden";
import { rowOf, type RegisterRow } from "@/lib/api/onboarding";
import { consoleLinkOf, type ConsoleLink } from "@/lib/console-link";
import { recordHref } from "@/lib/agent-link";

export type Stage = "registered" | "approved" | "set_up" | "live";

export const STAGES: Stage[] = ["registered", "approved", "set_up", "live"];

export const STAGE_WORDS: Record<Stage, string> = { registered: "Registered", approved: "Approved", set_up: "Set up", live: "Live" };

/** The newest run on record, none, or not answered (the register's answer did not carry the field). */
export type LastRun = { kind: "run"; id: string; at: string; state: string } | { kind: "none" } | { kind: "hidden" } | { kind: "unknown" };

export interface UseCaseCard {
  id: string;
  name: string;
  /** What it does, the register's one line; "" when the register holds none. */
  line: string;
  /** The accountable person on the register; "" when none is named. */
  owner: string;
  stage: Stage;
  /** Why it has not reached the next stage, one short sentence; "" when live. */
  next: string;
  /** Why it is blocked, the row's or the agent's that runs it; "" when not. */
  blocked: string;
  /** The agent its `runner` names; "" when it runs itself. */
  runner: string;
  lastRun: LastRun;
  console: ConsoleLink;
  /** Its record on Apps and agents. */
  record: string;
}

export interface UseCaseCards {
  cards: UseCaseCard[];
  /** How many rows the register answered, use cases or not. */
  onRegister: number;
}

type Raw = Record<string, unknown>;
/** A register row with the agent that runs it, which the list answer carries and `rowOf` does not keep. */
type Row = RegisterRow & { runner: string };

const rec = (v: unknown): Raw => (v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** Whether a register row is a use-case workload (module comment). */
export function isUseCaseRow(raw: Raw): boolean {
  if (raw.retired) return false;
  if (str(raw.kind) === "declared") return true;
  return Boolean(str(raw.console_url).trim() || str(raw.runner).trim() || str(raw.line).trim());
}

/** The last run as the row answers it, keeping "not answered" apart from "none". */
export function lastRunOf(raw: Raw): LastRun {
  if (!("last_run" in raw)) return { kind: "unknown" };
  if (raw.last_run === null) return { kind: raw.runs_hidden === true ? "hidden" : "none" };
  const r = rec(raw.last_run);
  return str(r.id) ? { kind: "run", id: str(r.id), at: str(r.at), state: str(r.state) } : { kind: "unknown" };
}

/** Whether its use case is approved, and the reason when not. */
function approvalStep(row: RegisterRow, binding: string): string {
  const u = row.use_case;
  if (!u) return "No use case names it yet.";
  if (u.state !== "approved") return u.state === "draft" ? `Its use case ${u.name || u.id} is a draft.` : `Its use case ${u.name || u.id} waits for approval.`;
  if (binding && binding !== "approved") return `Its link to use case ${u.name || u.id} waits for approval.`;
  return "";
}

/** A declared use case no agent runs yet: the team that owns it has not attached its agent. */
export const WAITING_FOR_TEAM = "Waiting for its team to attach its agent.";

/** Whether the agent that runs it is approved with a working key, and the reason when not. */
function setUpStep(row: Row, runs: RegisterRow | null, scoped: boolean): string {
  if (row.kind === "declared" && !row.runner) return WAITING_FOR_TEAM;
  if (!runs) return scoped ? `Its agent ${row.runner} is not among the workloads you may see.` : `Its agent ${row.runner} is not on the register.`;
  if (runs.kind === "declared") return `Its agent ${runs.id} is not attached.`;
  // An application with its own console runs itself; anything else is run by an agent.
  const who = runs.kind === "application" ? "It" : "Its agent";
  const a = runs.approval;
  if (a?.state === "rejected") return `${who === "It" ? "Its" : "Its agent's"} policy was rejected.`;
  if (a?.state !== "approved") return `${who} waits for approval.`;
  if (runs.key && runs.key.live === 0) return `${who} has no working key.`;
  return "";
}

/** One card from a register row; `all` is the whole answer, for the agent a runner names. */
export function cardOf(raw: Raw, all: readonly Raw[], scoped = false): UseCaseCard {
  const row: Row = { ...rowOf(raw), runner: str(raw.runner).trim() };
  const binding = str(rec(raw.use_case).binding);
  const runnerRaw = row.runner ? all.find((w) => str(w.id) === row.runner) : undefined;
  const runs: RegisterRow | null = row.kind !== "declared" ? row : runnerRaw ? rowOf(runnerRaw) : null;
  const lastRun = lastRunOf(raw);

  const notApproved = approvalStep(row, binding);
  const notSetUp = notApproved ? "" : setUpStep(row, runs, scoped);
  let stage: Stage = "registered";
  // Both reasons when both hold: the use case waits for approval, and no team's agent is attached yet.
  let next = notApproved && row.kind === "declared" && !row.runner ? `${notApproved} ${WAITING_FOR_TEAM}` : notApproved;
  if (!notApproved) {
    stage = "approved";
    next = notSetUp;
    if (!notSetUp) {
      stage = "set_up";
      next = lastRun.kind === "none" ? "It has not run yet." : lastRun.kind === "hidden" ? `${RUNS_HIDDEN}.` : lastRun.kind === "unknown" ? "Its last run is not in the register's answer." : "";
      if (lastRun.kind === "run") stage = "live";
    }
  }
  const runnerBlocked = runs && runs !== row && runs.blocked ? `its agent ${runs.id} is blocked: ${runs.blocked}` : "";
  return {
    id: row.id,
    name: row.name,
    line: row.line,
    owner: row.owner,
    stage,
    next,
    blocked: row.blocked || runnerBlocked,
    runner: row.runner,
    lastRun,
    console: consoleLinkOf(row.console_url),
    record: recordHref(row.id),
  };
}

/**
 * The register's list answer as cards, in its order (`position`, then id). An answer that is not a list of workloads is
 * thrown, so the page shows the failure and never an empty list.
 */
export function cardsOf(body: unknown): UseCaseCards {
  const b = rec(body);
  if (!Array.isArray(b.workloads)) throw new Error("GET /api/workloads/register answered without a list of workloads");
  const all = b.workloads.map(rec);
  const scoped = b.scoped === true;
  return { cards: all.filter(isUseCaseRow).map((w) => cardOf(w, all, scoped)), onRegister: all.length };
}
