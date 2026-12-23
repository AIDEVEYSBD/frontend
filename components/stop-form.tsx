"use client";

import { ownOnlyOf } from "@/lib/own-only";
import Link from "next/link";
import { Named } from "./named";
import { displayIn, useNames } from "@/lib/names";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Mono, Status, Tag } from "./ui";
import { Field, Textarea } from "./forms";
import { api, errorText, type RunRow } from "@/lib/api/client";
import { auditLine, FLEET_ACTIONS, getFleet, stoppable, type FleetAction, type FleetResult, type LockdownState, type PauseInfo } from "@/lib/api/l5";
import { FLEET_LINE, LOCKDOWN_HOLDS } from "./operate";
import type { Owner } from "@/lib/api/pending";
import { useDoorBuilt } from "@/lib/use-doors";
import { DrillModal } from "./drill";
import { postLockdown } from "./operate";
import type { SentForApproval } from "@/lib/api/security-ui";
import { SentForApprovalLine } from "./security/sent-for-approval";
import { StopAnswerView, runsWith, stopAnswerOf, type StopAnswer } from "./security/stop-outcomes";
import { ApiError, getJson, sendJson } from "@/lib/api/shell";
import { fleetStateOf, lockdownOf } from "@/lib/api/l5";
import { liftWords, useWaits } from "@/lib/use-waits";

/**
 * One form for stopping things.
 *
 * Stopping every run in flight, stopping the runs of the agents ticked, and
 * locking the estate down are three sizes of the same decision, so they are
 * one dialog in three steps: what to stop and why; the impact, read fresh
 * from the run ledger at that moment (every run in flight, running or
 * waiting at a gate, which is what a stop reaches); and, once confirmed,
 * what the platform answered it reached. Nothing is sent before the
 * confirm: `POST /api/runs/kill-all {reason}`, `POST /api/fleet {action:
 * "kill", agents, reason}`, `POST /api/lockdown {on: true, reason}`.
 *
 * The same two doors also hold work back and let it go again, so the form
 * offers that too, in the same three steps: pausing the ticked agents,
 * draining them (running work finishes, nothing new starts), resuming them
 * (`POST /api/fleet {action: "pause" | "drain" | "resume"}`, the run
 * permission) and lifting the lockdown (`POST /api/lockdown {on: false}`,
 * which the door gives to configure, as it does switching it on).
 */

/** `killswitch`: lock down and stop every run in one request (`POST /api/lockdown {on: true, kill: true}`), sent again after a partial answer or over a standing lockdown. */
export type StopScope = "all" | "agents" | "lockdown" | "killswitch" | "pause" | "drain" | "resume" | "unlock";

/** The fleet action a choice sends; null for the two that are not fleet actions on agents. */
const FLEET_OF: Partial<Record<StopScope, FleetAction>> = { agents: "kill", pause: "pause", drain: "drain", resume: "resume" };
/** Choices whose runs in flight are stopped, and choices that leave them to finish. */
const STOPS_RUNS: StopScope[] = ["all", "agents", "pause", "killswitch"];
const READS_RUNS: StopScope[] = ["all", "agents", "pause", "lockdown", "killswitch", "drain"];

export type StopOutcome =
  | { scope: "all"; killed: string[]; already: string[]; by: string; at: string; reason: string; answer?: StopAnswer | null }
  | { scope: "agents"; result: FleetResult; answer?: StopAnswer | null }
  | { scope: "lockdown"; state: LockdownState; sent?: SentForApproval | null; answer?: StopAnswer | null };

/** A `POST /api/fleet` answer (200, or a partial 503's body) as the form shows it. */
export function fleetResultOf(action: FleetAction, agents: string[], reason: string, body: unknown): FleetResult {
  const o = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  const id = o.audit_id;
  return {
    action,
    agents: strs(o.agents).length ? strs(o.agents) : agents,
    reason: typeof o.reason === "string" && o.reason ? o.reason : reason,
    by: typeof o.by === "string" ? o.by : "",
    at: typeof o.at === "string" ? o.at : "",
    killed: strs(o.killed),
    already: strs(o.already),
    paused: fleetStateOf({ paused: o.paused }).paused,
    audit_id: typeof id === "number" && Number.isFinite(id) ? id : null,
  };
}

/**
 * Whether a kill switch's 503 is a partial stop, in the shape the service sends one (I2 `api/routes/lockdown.py`: the stop's
 * outcome with the lockdown state, `on: true`, added): the body says what the stop reached (outcomes or run lists) AND that the
 * lockdown is on. Any other 503 (`service_busy` when a bounded wait ran out, a draining replica, a front proxy, a body with
 * outcomes but no lockdown state or `on: false`) may have locked nothing down, so it is a refusal and never reads as
 * "locked down" or "lifted".
 */
export function killSwitchPartial(body: unknown): boolean {
  return !!body && typeof body === "object" && (body as { on?: unknown }).on === true && stopAnswerOf(503, body) !== null;
}

/** A kill switch's answer (a 200, or a 503 that `killSwitchPartial` accepted) as the form shows it. */
export function killSwitchOutcome(status: number, body: unknown, standing: LockdownState | null, reason: string): StopOutcome {
  const answer = stopAnswerOf(status, body);
  const on = !!body && typeof body === "object" && typeof (body as { on?: unknown }).on === "boolean";
  const state = on ? lockdownOf(body) : { ...(standing ?? { reason, by: "", at: null, controls: [], audit_id: null }), on: true };
  return { scope: "lockdown", state, answer };
}

/** The one-line notice a page shows behind the form once the door has answered. */
export function stopNotice(o: StopOutcome): string {
  const runs = (n: number) => `${n} run${n === 1 ? "" : "s"}`;
  // Saros goes on after its answer: what is told here is how many runs the stop reaches, never how many it had stopped by then.
  const reaches = o.answer?.stop;
  if (reaches && o.scope === "all") return `Stop sent to ${runs(reaches.total)}${auditLine(o.answer?.auditId ?? null)}`;
  if (reaches && o.scope === "agents" && (o.result.action === "pause" || o.result.action === "kill"))
    return `${o.result.action === "pause" ? "Paused" : "Stopping the runs of"} ${o.result.agents.length} agent${o.result.agents.length === 1 ? "" : "s"} · stop sent to ${runs(reaches.total)}${auditLine(o.result.audit_id)}`;
  if (o.scope === "all") return `Stop sent: ${runs(o.killed.length)} stopped${o.already.length ? `, ${runs(o.already.length)} already being stopped` : ""}`;
  if (o.scope === "agents") {
    const r = o.result;
    const n = `${r.agents.length} agent${r.agents.length === 1 ? "" : "s"}`;
    if (r.action === "pause") return `Paused ${n}${r.killed.length ? ` · ${runs(r.killed.length)} stopped` : ""}${auditLine(r.audit_id)}`;
    if (r.action === "drain") return `Draining ${n}${auditLine(r.audit_id)}`;
    if (r.action === "resume") return `Resumed ${n}${auditLine(r.audit_id)}`;
    return `Stopped the runs of ${n}${r.killed.length ? ` · ${runs(r.killed.length)} stopped` : ""}${auditLine(r.audit_id)}`;
  }
  if (o.sent) return `Lifting the lockdown was sent for approval as ${o.sent.id}; the estate stays locked down until a second person approves`;
  if (!o.state.on) return `Lockdown lifted${auditLine(o.state.audit_id)}`;
  return `Lockdown on${auditLine(o.state.audit_id)}`;
}

const fleetVerb = (id: FleetAction): string => FLEET_ACTIONS.find((a) => a.id === id)?.verb ?? "";

/** A run row with the owner the runs door will gain; shown when present. */
type Row = RunRow & { owner?: Owner };

function clock(iso: string): string {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? "" : new Date(t).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

/** Every run in one state, page after page: the count shown is what the stop reaches. */
export async function everyRun<T>(state: string, read: (path: string) => Promise<unknown> = getJson): Promise<T[]> {
  const rows: T[] = [];
  let cursor = "";
  do {
    const page = (await read(`/api/runs?state=${state}&limit=500${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`)) as { runs?: T[]; next?: string | null } | null;
    if (!Array.isArray(page?.runs)) throw new Error("the answer could not be read");
    rows.push(...page.runs);
    cursor = page.next ?? "";
  } while (cursor);
  return rows;
}

/** Rows the review lists; the count beside the heading is always all of them. */
const ROWS_SHOWN = 200;

const runHref = (id: string) => `/runs?id=${encodeURIComponent(id)}`;

const STEPS: { id: "what" | "review" | "done"; label: string }[] = [
  { id: "what", label: "What to do" },
  { id: "review", label: "Review impact" },
  { id: "done", label: "What was reached" },
];

export function StopForm({
  initial,
  agents: givenAgents,
  names,
  lockdown,
  onDone,
  onClose,
}: {
  /** The choice the form opens on: the button that opened it. */
  initial: StopScope;
  /** The agents ticked in the estate list; empty when none are. */
  agents: string[];
  names: (id: string) => string;
  /** The lockdown as last read; null while it has not been read. */
  lockdown: LockdownState | null;
  /** Called as soon as the door answers, so the page behind can re-read. The form stays open on the answer. */
  onDone: (outcome: StopOutcome) => void;
  onClose: () => void;
}) {
  // The selection as it stood when the form opened: the page clears its ticks once the door answers.
  const [agents] = useState(() => [...givenAgents]);
  const known = useNames();
  const [labels] = useState(() => Object.fromEntries(givenAgents.map((id) => [id, names(id)])));
  const [scope, setScope] = useState<StopScope>(initial);
  const liftWaits = useWaits("lockdown");
  /** Asked for the lockdown, two choices fit (with or without stopping the open runs): neither is picked beforehand. */
  const [chosen, setChosen] = useState(initial !== "lockdown");
  const [reason, setReason] = useState("");
  const [missing, setMissing] = useState(false);
  const [step, setStep] = useState<"what" | "review" | "done">("what");
  const [runs, setRuns] = useState<Row[] | null>(null);
  const [runsError, setRunsError] = useState("");
  const [readAt, setReadAt] = useState("");
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [outcome, setOutcome] = useState<StopOutcome | null>(null);
  /** The runs listed at review when confirm was pressed, to set beside what the door reached. */
  const [listed, setListed] = useState<string[] | null>(null);
  /** Which agents stand paused or draining, read at review before a resume; null until it is read. */
  const [held, setHeld] = useState<Record<string, PauseInfo> | null>(null);
  const [heldError, setHeldError] = useState("");

  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  const idle = useRef(true);
  useEffect(() => {
    close.current = onClose;
  }, [onClose]);
  useEffect(() => {
    idle.current = !busy;
  }, [busy]);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLElement>("textarea")?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && idle.current) {
        e.preventDefault();
        close.current();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      before?.focus?.();
    };
  }, []);

  const unticked = agents.length ? "" : "No agents are ticked in the estate list.";
  // Each choice's address, as the platform's own list says it is built (GET /api/doors): one not built is off before anyone confirms it.
  const killAllBuilt = useDoorBuilt("POST", "/api/runs/kill-all");
  const fleetBuilt = useDoorBuilt("POST", "/api/fleet");
  const lockdownBuilt = useDoorBuilt("POST", "/api/lockdown");
  const built = { all: killAllBuilt, fleet: fleetBuilt, lockdown: lockdownBuilt };
  const notBuiltLine = (path: string) => `Not built yet: POST ${path}`;
  const fleetOff = built.fleet === false ? notBuiltLine("/api/fleet") : "";
  const lockOff = built.lockdown === false ? notBuiltLine("/api/lockdown") : "";
  const off: Record<StopScope, string> = {
    all: built.all === false ? notBuiltLine("/api/runs/kill-all") : "",
    agents: fleetOff || unticked,
    lockdown: lockOff || (lockdown === null ? "The lockdown state has not been read yet." : lockdown.on ? "The estate is already locked down." : ""),
    // The kill switch may be sent over a standing lockdown: it stops what is still in flight.
    killswitch: lockOff,
    pause: fleetOff || unticked,
    drain: fleetOff || unticked,
    resume: fleetOff || unticked,
    unlock: lockOff || (lockdown === null ? "The lockdown state has not been read yet." : lockdown.on ? "" : "The estate is not locked down."),
  };
  const action = FLEET_OF[scope] ?? null;
  const locks = scope === "lockdown" || scope === "unlock" || scope === "killswitch";
  const nameOf = (id: string): string => (displayIn(known, id) !== id ? displayIn(known, id) : (labels[id] ?? id));
  const agentList = agents.map(nameOf).join(", ");

  /** The reader sees only their own runs: an empty list says nothing of the others. */
  const [ownOnly, setOwnOnly] = useState(false);
  /* The ledger, read now: every run in flight, whoever drives it. */
  const readRuns = useCallback(async () => {
    setReading(true);
    try {
      // The rows of one reader's own runs only: an empty list then says nothing of the others.
      let own = false;
      const page = async (path: string): Promise<unknown> => {
        const got = await getJson(path);
        own ||= ownOnlyOf((got as { own_only?: unknown } | null)?.own_only) !== null;
        return got;
      };
      const rows = [...(await everyRun<Row>("running", page)), ...(await everyRun<Row>("suspended", page))];
      // A run that moved from one state to the other between the two reads is one run.
      setRuns([...new Map(stoppable(rows).map((r) => [r.id, r])).values()]);
      setOwnOnly(own);
      setRunsError("");
      setReadAt(new Date().toISOString());
    } catch (e) {
      setRuns(null);
      setRunsError((e as Error).message);
    } finally {
      setReading(false);
    }
  }, []);

  /* Who is held now, read fresh before a resume. */
  const readHeld = useCallback(async () => {
    setReading(true);
    try {
      setHeld((await getFleet()).paused);
      setHeldError("");
      setReadAt(new Date().toISOString());
    } catch (e) {
      setHeld(null);
      setHeldError((e as Error).message);
    } finally {
      setReading(false);
    }
  }, []);

  const review = () => {
    if (!reason.trim()) {
      setMissing(true);
      return;
    }
    if (!chosen || off[scope]) return;
    setFailure("");
    setReadAt("");
    setStep("review");
    if (READS_RUNS.includes(scope)) void readRuns();
    if (scope === "resume") void readHeld();
  };

  const mine = (rows: Row[] | null): Row[] => {
    if (!rows) return [];
    if (!action) return rows;
    const set = new Set(agents);
    return rows.filter((r) => set.has(r.agent) || set.has(r.system));
  };
  const affected = mine(runs);

  const confirm = async () => {
    const text = reason.trim();
    setBusy(true);
    setFailure("");
    setListed(runs && STOPS_RUNS.includes(scope) ? affected.map((r) => r.id) : null);
    try {
      let o: StopOutcome;
      if (scope === "all") {
        const { data, error, response } = await api.POST("/api/runs/kill-all", { body: { reason: text } });
        // A partial stop is a 503 that carries each run's outcome and the audit id: shown, with Send again.
        const partial = !data && response?.status === 503 ? stopAnswerOf(503, error) : null;
        if (!data && !partial) throw new Error(errorText(error, response));
        const body = (data ?? error) as { killed?: unknown; already?: unknown; kill?: { by?: string; at?: string; reason?: string } };
        const answer = partial ?? stopAnswerOf(200, data);
        const listOf = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
        o = {
          scope: "all",
          killed: answer ? runsWith(answer, "killed") : listOf(body.killed),
          already: answer ? runsWith(answer, "already") : listOf(body.already),
          by: body.kill?.by ?? "",
          at: body.kill?.at ?? "",
          reason: body.kill?.reason ?? text,
          answer,
        };
      } else if (action) {
        // POST /api/fleet read through shell's data layer, so each run's outcome is read on a 200 as on a partial 503.
        let body: unknown;
        let status = 200;
        try {
          body = await sendJson("POST", "/api/fleet", { action, agents, reason: text }, { read: (b) => b });
        } catch (e) {
          if (!(e instanceof ApiError) || e.status !== 503 || !stopAnswerOf(503, e.body)) throw e;
          body = e.body;
          status = 503;
        }
        o = { scope: "agents", result: fleetResultOf(action, agents, text, body), answer: stopAnswerOf(status, body) };
      } else if (scope === "killswitch") {
        // The kill switch: lock down and stop every run, one request (api/reliability.md §7.4). Sent again after a partial
        // answer or over a standing lockdown it answers 200 or 503, never 409.
        let body: unknown;
        let status = 200;
        try {
          body = await sendJson("POST", "/api/lockdown", { on: true, kill: true, reason: text }, { read: (b) => b });
        } catch (e) {
          if (!(e instanceof ApiError) || e.status !== 503 || !killSwitchPartial(e.body)) throw e;
          body = e.body;
          status = 503;
        }
        o = killSwitchOutcome(status, body, lockdown, text);
      } else {
        // Lifting may answer 202 (second_person_admin on): nothing was lifted, the lockdown stands and the request is shown.
        const out = await postLockdown(scope === "lockdown", text);
        o = out.sent ? { scope: "lockdown", state: { ...(lockdown ?? { on: true, reason: "", by: "", at: null, audit_id: null }), on: true } as LockdownState, sent: out.sent } : { scope: "lockdown", state: out.state };
      }
      setOutcome(o);
      setStep("done");
      onDone(o);
    } catch (e) {
      setFailure((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const options: { id: StopScope; title: string; line: string }[] = [
    {
      id: "all",
      title: "Every run in flight",
      line: "Running or waiting at a gate; each stops before its next step.",
    },
    { id: "agents", title: "The selected agents' runs", line: agents.length ? `${agentList}. ${FLEET_LINE.kill}` : FLEET_LINE.kill },
    { id: "lockdown", title: "Lock the estate down", line: LOCKDOWN_HOLDS },
    { id: "killswitch", title: "Kill switch: lock down and stop every run", line: "One request: the lockdown, and every run in flight stopped." },
    { id: "pause", title: "Pause the selected agents", line: FLEET_LINE.pause },
    { id: "drain", title: "Drain the selected agents", line: FLEET_LINE.drain },
    { id: "resume", title: "Resume the selected agents", line: "Lifts a pause or a drain: their runs start again." },
    { id: "unlock", title: "Lift the lockdown", line: liftWords(liftWaits) },
  ];
  const these = agents.length === 1 ? "this agent" : "these agents";
  const confirmLabel: Record<StopScope, string> = {
    all: "Stop every run",
    agents: `Stop ${agents.length === 1 ? "this agent's" : "these agents'"} runs`,
    lockdown: "Lock down",
    killswitch: "Lock down and stop every run",
    pause: `Pause ${these}`,
    drain: `Drain ${these}`,
    resume: `Resume ${these}`,
    unlock: "Lift lockdown",
  };
  /** What a refusal is called, per choice. */
  const refused: Record<StopScope, string> = { all: "Stop refused", agents: "Stop refused", lockdown: "Lockdown refused", killswitch: "Kill switch refused", pause: "Pause refused", drain: "Drain refused", resume: "Resume refused", unlock: "Lifting the lockdown refused" };
  /** Letting work go again is not a stop: its confirm is the ink button, the rest stay red. */
  const releases = scope === "resume" || scope === "unlock";
  const permission = locks ? "configure" : "run";
  const done = outcome?.scope === "agents" ? outcome.result.action : null;
  const reached = outcome ? (outcome.scope === "all" ? outcome.killed : outcome.scope === "agents" ? outcome.result.killed : []) : [];
  /** Runs an earlier stop request is already stopping, which this one did not ask again. */
  const alreadyStopping = outcome ? (outcome.scope === "all" ? outcome.already : outcome.scope === "agents" ? outcome.result.already : []) : [];
  /** The service counts the stop to its end itself (`StopProgressView`), so the lists of its first answer are not shown beside it. */
  const goes = Boolean(outcome?.answer?.stop);
  // With the service's outcomes, who was not reached is what it says; the list shown at review is only a fallback for an older service.
  const notReached = listed && outcome && outcome.scope !== "lockdown" && !outcome.answer ? listed.filter((id) => !reached.includes(id) && !alreadyStopping.includes(id)) : [];
  const doneTitle = !outcome ? "" : outcome.scope === "lockdown" ? (outcome.sent ? "Sent for approval" : outcome.state.on ? "The estate is locked down" : "The lockdown is lifted") : done && done !== "kill" ? fleetVerb(done) : goes && !outcome.answer?.stop?.done ? "Stop sent" : "Stopped";

  return (
    // The shell's modal (components/drill.tsx): Escape, the backdrop and its Close shut it, except while a stop is being sent.
    <DrillModal
      title={step === "done" ? doneTitle : "Stop, pause or resume"}
      size="md"
      onClose={busy ? () => {} : onClose}
      subtitle={
          <ol className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px]">
            {STEPS.map((s, i) => (
              <li key={s.id} aria-current={step === s.id ? "step" : undefined} className={`flex items-center gap-1.5 ${step === s.id ? "font-semibold text-fg" : "text-faint"}`}>
                <span className={`tnum grid size-4 place-items-center rounded-[3px] text-[10px] ${step === s.id ? "bg-ink text-on-ink" : "border border-line bg-raise text-dim"}`}>{i + 1}</span>
                {s.label}
              </li>
            ))}
          </ol>
      }
      foot={
        <StopFooter
          step={step}
          confirmLabel={confirmLabel[scope]}
          releases={releases}
          permission={permission}
          busy={busy}
          blocked={!chosen || Boolean(off[scope])}
          onClose={onClose}
          onBack={() => setStep("what")}
          onReview={review}
          onConfirm={() => void confirm()}
        />
      }
    >
      <div ref={panel} className="flex flex-col" data-stop-form={scope}>
        <div className="flex min-h-0 grow flex-col gap-4 px-4 py-4 sm:px-5">
          {step === "what" && (
            <>
              <div role="radiogroup" aria-label="What to do" className="grid gap-2 sm:grid-cols-2">
                {options.map((o) => {
                  const on = chosen && scope === o.id;
                  const why = off[o.id];
                  return (
                    <button
                      key={o.id}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      disabled={Boolean(why)}
                      onClick={() => {
                        setScope(o.id);
                        setChosen(true);
                      }}
                      className={`focusable flex items-start gap-3 rounded-md border px-3 py-2.5 text-left transition-colors ${FLEET_OF[o.id] && o.id !== "agents" || o.id === "unlock" ? "" : "sm:col-span-2"} ${on && !why ? "border-fg bg-raise/60" : "border-line bg-surface hover:bg-raise/40"} ${why ? "cursor-not-allowed opacity-60" : "cursor-pointer"}`}
                    >
                      <span className={`mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border ${on && !why ? "border-ink" : "border-line-strong"}`}>{on && !why && <span className="size-2 rounded-full bg-ink" />}</span>
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className="text-[13px] font-medium text-fg">{o.title}</span>
                        <span className="text-[12px] leading-[1.5] text-dim">{o.line}</span>
                        {why && <span className="text-[11.5px] text-warn">{why}</span>}
                      </span>
                    </button>
                  );
                })}
              </div>
              <Field label="Reason" error={missing ? "This needs a reason." : undefined} hint={missing ? undefined : "Recorded with your name on each run and in the audit trail."}>
                <Textarea
                  rows={2}
                  value={reason}
                  onChange={(v) => {
                    setReason(v);
                    setMissing(false);
                  }}
                  placeholder="Why."
                />
              </Field>
            </>
          )}

          {step === "review" && (
            <>
              <div className="flex flex-col gap-1 rounded-md border border-line bg-canvas px-3 py-2.5">
                <span className="text-[13px] font-medium text-fg">{options.find((o) => o.id === scope)?.title}</span>
                {action && <span className="text-[12px] leading-[1.5] text-dim">{agentList}</span>}
                <span className="text-[12px] leading-[1.5] text-dim">Reason: {reason.trim()}</span>
              </div>

              {scope === "lockdown" && <p className="text-[12.5px] leading-[1.55] text-fg">{LOCKDOWN_HOLDS}</p>}

              {(scope === "all" || scope === "agents") && <p className="text-[12.5px] leading-[1.55] text-fg">New runs can start afterwards. Pause or Lockdown keeps them out.</p>}

              {action && action !== "kill" && <p className="text-[12.5px] leading-[1.55] text-fg">{FLEET_LINE[action]}</p>}

              {scope === "unlock" && (
                <div className="flex flex-col gap-1.5">
                  <p className="text-[12.5px] leading-[1.55] text-fg">Runs start again; tool calls follow each agent&rsquo;s policy.</p>
                  {lockdown?.on && (lockdown.by || lockdown.reason) && (
                    <span className="pt-1 text-[12px] leading-[1.5] text-dim">
                      The lockdown was set{lockdown.by ? ` by ${lockdown.by}` : ""}
                      {lockdown.at ? ` at ${clock(lockdown.at)}` : ""}
                      {lockdown.reason ? `. Reason: ${lockdown.reason}` : ""}
                    </span>
                  )}
                </div>
              )}

              {scope === "resume" && (
                <div className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[12.5px] font-semibold text-fg">How these agents stand now</span>
                    <span className="grow" />
                    {readAt && <span className="text-[11px] text-faint">read {clock(readAt)}</span>}
                    <Button size="sm" variant="solid" tone="neutral" onClick={() => void readHeld()} loading={reading} disabled={busy}>
                      Read again
                    </Button>
                  </div>
                  {heldError && (
                    <p className="rounded-md border border-err/40 bg-surface px-3 py-2 text-[11.5px] leading-[1.5] text-err">
                      Which agents are paused could not be read: {heldError}
                    </p>
                  )}
                  {!held && !heldError && <p className="text-[12px] text-faint">Reading which agents are paused or draining…</p>}
                  {held && (
                    <ul className="flex flex-col overflow-hidden rounded-md border border-line">
                      {agents.map((id) => {
                        const p = held[id];
                        return (
                          <li key={id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b border-line px-3 py-2 last:border-b-0">
                            <span className="text-[12.5px] font-medium text-fg">{nameOf(id)}</span>
                            {p ? <Status tone="warn">{p.mode === "drain" ? "Draining" : "Paused"}</Status> : <span className="text-[12px] text-faint">not paused or draining</span>}
                            {p && (
                              <span className="min-w-0 text-[12px] leading-[1.5] text-dim">
                                {p.by ? `by ${p.by}` : ""}
                                {p.at ? ` at ${clock(p.at)}` : ""}
                                {p.reason ? `${p.by || p.at ? ". " : ""}Reason: ${p.reason}` : ""}
                              </span>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {held && agents.every((id) => !held[id]) && <p className="text-[12px] leading-[1.5] text-dim">None of these agents is paused or draining.</p>}
                </div>
              )}

              {READS_RUNS.includes(scope) && (
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[12.5px] font-semibold text-fg">
                    {STOPS_RUNS.includes(scope) ? "Runs in flight that will be stopped" : scope === "lockdown" ? "Runs in flight: external agents' calls are refused, platform-built writes wait" : "Runs in flight, which finish"}
                  </span>
                  {runs && <span className="tnum text-[12px] text-faint">{affected.length}</span>}
                  <span className="grow" />
                  {readAt && <span className="text-[11px] text-faint">read {clock(readAt)}</span>}
                  <Button size="sm" variant="solid" tone="neutral" onClick={() => void readRuns()} loading={reading} disabled={busy}>
                    Read again
                  </Button>
                </div>
                {runsError && (
                  <p className="rounded-md border border-err/40 bg-surface px-3 py-2 text-[11.5px] leading-[1.5] text-err">
                    The runs in flight could not be read: {runsError}
                  </p>
                )}
                {!runs && !runsError && <p className="text-[12px] text-faint">Reading the runs in flight…</p>}
                {runs && affected.length === 0 && (
                  <p className="rounded-md border border-line bg-surface px-3 py-2 text-[12px] leading-[1.5] text-dim">
                    {ownOnly ? "None you can see. There may be others." : action ? "None of these agents has a run in flight right now." : "Nothing is in flight right now."}
                  </p>
                )}
                {runs && affected.length > 0 && <RunList rows={affected.slice(0, ROWS_SHOWN)} />}
                {affected.length > ROWS_SHOWN && <p className="text-[12px] text-dim">And {affected.length - ROWS_SHOWN} more.</p>}
              </div>
              )}

              {failure && (
                <p role="alert" className="rounded-md border border-err/40 bg-surface px-3 py-2 text-[12px] leading-[1.5] text-err">
                  {refused[scope]}: {failure}
                </p>
              )}
            </>
          )}

          {step === "done" && outcome && (
            <>
              {outcome.answer && <StopAnswerView answer={outcome.answer} busy={busy} runHref={runHref} onSendAgain={() => void confirm()} />}
              {outcome.scope === "lockdown" && outcome.sent ? (
                <SentForApprovalLine sent={outcome.sent} what="Lifting the lockdown" />
              ) : outcome.scope === "lockdown" ? (
                <div className="flex flex-col gap-2">
                  <span className="flex flex-wrap items-center gap-2">
                    <Status tone={outcome.state.on ? "err" : "neutral"}>{outcome.state.on ? "Lockdown on" : "Lockdown off"}</Status>
                    <span className="text-[12px] text-dim">
                      {outcome.state.by ? `${outcome.state.on ? "set" : "lifted"} by ${outcome.state.by}` : ""}
                      {outcome.state.at ? ` at ${clock(outcome.state.at)}` : ""}
                      {auditLine(outcome.state.audit_id)}
                    </span>
                  </span>
                  <span className="text-[12px] leading-[1.5] text-dim">Reason: {outcome.state.reason}</span>
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  {outcome.scope === "agents" && done && done !== "kill" && (
                    <ul className="flex flex-col overflow-hidden rounded-md border border-line">
                      {outcome.result.agents.map((id) => {
                        const p = outcome.result.paused[id];
                        return (
                          <li key={id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 border-b border-line px-3 py-2 last:border-b-0">
                            <span className="text-[12.5px] font-medium text-fg">{nameOf(id)}</span>
                            {p ? <Status tone="warn">{p.mode === "drain" ? "Draining" : "Paused"}</Status> : <Status tone="ok">Accepting work</Status>}
                            <span className="text-[12px] text-dim">{p ? (p.mode === "drain" ? "runs in flight finish, nothing new starts" : "nothing new starts") : "its runs start again"}</span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {!goes && (!done || done === "kill" || done === "pause") && (
                  <span className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                    <span className="tnum text-[22px] leading-none font-semibold tracking-[-0.02em]">{reached.length}</span>
                    <span className="text-[13px] text-fg">run{reached.length === 1 ? "" : "s"} stopped</span>
                  </span>
                  )}
                  <span className="text-[12px] leading-[1.5] text-dim">
                    {outcome.scope === "all"
                      ? `${outcome.by ? `By ${outcome.by}` : "Sent"}${outcome.at ? ` at ${clock(outcome.at)}` : ""}. Reason: ${outcome.reason}`
                      : `${outcome.result.by ? `By ${outcome.result.by}` : "Sent"}${outcome.result.at ? ` at ${clock(outcome.result.at)}` : ""} for ${outcome.result.agents.map(nameOf).join(", ")}${auditLine(outcome.result.audit_id)}. Reason: ${outcome.result.reason}`}
                  </span>
                  {!goes && reached.length > 0 && (
                    <ul className="flex flex-col overflow-hidden rounded-md border border-line">
                      {reached.map((id) => (
                        <li key={id} className="flex items-center gap-2 border-b border-line px-3 py-1.5 last:border-b-0">
                          <span className="size-1.5 shrink-0 rounded-[2px] bg-err" />
                          <Link href={runHref(id)} className="focusable min-w-0 rounded-sm font-mono text-[11.5px] break-all text-fg hover:underline">
                            {id}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                  {!goes && reached.length === 0 && (!done || done === "kill" || done === "pause") && <p className="text-[12px] text-dim">No run stopped.</p>}
                  {!goes && alreadyStopping.length > 0 && (
                    <div className="flex flex-col gap-1">
                      <span className="text-[11.5px] leading-[1.5] text-dim">
                        {alreadyStopping.length} run{alreadyStopping.length === 1 ? "" : "s"} already being stopped:
                      </span>
                      <span className="flex flex-wrap gap-1.5">
                        {alreadyStopping.map((id) => (
                          <Link key={id} href={runHref(id)} className="focusable rounded-sm border border-line bg-raise px-1.5 py-0.5 font-mono text-[10.5px] text-dim hover:underline">
                            {id}
                          </Link>
                        ))}
                      </span>
                    </div>
                  )}
                  {notReached.length > 0 && (
                    <div className="flex flex-col gap-1">
                      <span className="text-[11.5px] leading-[1.5] text-warn">
                        {notReached.length} run{notReached.length === 1 ? "" : "s"} listed at review not reached (may have ended):
                      </span>
                      <span className="flex flex-wrap gap-1.5">
                        {notReached.map((id) => (
                          <Link key={id} href={runHref(id)} className="focusable rounded-sm border border-line bg-raise px-1.5 py-0.5 font-mono text-[10.5px] text-dim hover:underline">
                            {id}
                          </Link>
                        ))}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </DrillModal>
  );
}

/**
 * The form's buttons. Cancel and Close are secondary; a stop's confirm ("Stop every run", "Lock down", ...) is the danger
 * button, and only letting work go again (resume, lift) confirms with the primary one.
 */
export function StopFooter({
  step,
  confirmLabel,
  releases,
  permission,
  busy,
  blocked,
  onClose,
  onBack,
  onReview,
  onConfirm,
}: {
  step: "what" | "review" | "done";
  confirmLabel: string;
  releases: boolean;
  permission: "configure" | "run";
  busy: boolean;
  blocked: boolean;
  onClose: () => void;
  onBack: () => void;
  onReview: () => void;
  onConfirm: () => void;
}) {
  return (
        <>
          {step === "what" && (
            <>
              <Button variant="solid" tone="neutral" size="sm" onClick={onClose}>
                Cancel
              </Button>
              <Button variant="solid" tone="ink" size="sm" permission={permission} onClick={onReview} disabled={blocked}>
                Review impact
              </Button>
            </>
          )}
          {step === "review" && (
            <>
              <Button variant="solid" tone="neutral" size="sm" onClick={onBack} disabled={busy}>
                Back
              </Button>
              <span className="grow" />
              <Button variant="solid" tone="neutral" size="sm" onClick={onClose} disabled={busy}>
                Cancel
              </Button>
              <Button variant="solid" tone={releases ? "ink" : "err"} size="sm" permission={permission} onClick={onConfirm} loading={busy}>
                {confirmLabel}
              </Button>
            </>
          )}
          {step === "done" && (
            <Button variant="solid" tone="neutral" size="sm" onClick={onClose}>
              Close
            </Button>
          )}
        </>
  );
}

/** The runs a stop will reach: agent, when it started, who started it when the ledger says. */
function RunList({ rows }: { rows: Row[] }) {
  return (
    // Below 640px each run is a card of label: value lines, so the run's ID is never cut.
    <div className="af-scroll-x af-stack rounded-md border border-line">
      <table className="w-full min-w-[480px] border-collapse text-[12px]">
        <thead>
          <tr className="border-b border-line bg-raise/55 text-left text-[10.5px] text-faint">
            <th className="px-3 py-1.5 font-medium">Agent</th>
            <th className="px-3 py-1.5 font-medium">Run</th>
            <th className="px-3 py-1.5 font-medium">Started</th>
            <th className="px-3 py-1.5 font-medium">By</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-b border-line align-top last:border-b-0">
              <td className="px-3 py-1.5" data-label="Agent">
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="font-medium text-fg"><Named id={r.agent || r.system} /></span>
                  {r.shadow && <Tag>shadow</Tag>}
                  {r.state === "suspended" && <Tag tone="warn">at a gate</Tag>}
                </span>
              </td>
              <td className="px-3 py-1.5 sm:max-w-[200px]" data-label="Run">
                <Mono className="block text-[11px] break-words">{r.id}</Mono>
              </td>
              <td className="tnum px-3 py-1.5 whitespace-nowrap text-dim" data-label="Started">{clock(r.started) || "not taken up yet"}</td>
              <td className="px-3 py-1.5 text-dim" data-label="By">{r.owner?.name || r.owner?.email || (r.source ? `via ${r.source}` : "")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
