"use client";

import Link from "next/link";
import { Button, Status } from "../ui";

/**
 * What a stop answered, run by run (W3-security-ui-22, api/reliability.md §7.2 and §7.4): `POST /api/fleet`,
 * `POST /api/runs/kill-all` and the kill switch (`POST /api/lockdown {on: true, kill: true}`) carry `outcomes`, one word per run,
 * on a 200 and on a partial 503, with the audit event's id. The form reads these instead of inferring who was not reached from
 * the list it showed at review, shows the audit id, and offers "Send again" after a partial answer (the service stops the
 * rest when the same request is sent again).
 */

export const RUN_OUTCOMES = ["killed", "reached", "already", "ended", "busy", "failed", "left"] as const;
export type RunOutcome = (typeof RUN_OUTCOMES)[number];

export interface StopAnswer {
  /** Each run the request covered, with what happened to it. */
  outcomes: Record<string, RunOutcome>;
  /** The audit event the request wrote; null when the answer names none. */
  auditId: number | null;
  /** The service answered 503: not every run was stopped, and sending the request again stops the rest. */
  partial: boolean;
  /** The service's sentence on a partial answer; "" on a 200. */
  error: string;
}

export const OUTCOME_LABEL: Record<RunOutcome, string> = {
  killed: "stopped",
  reached: "told to stop",
  already: "already being stopped",
  ended: "had ended",
  busy: "busy, not reached",
  failed: "not stopped: the stop failed",
  left: "not reached in this request",
};

const TONE: Record<RunOutcome, "err" | "warn" | "neutral" | "ok"> = { killed: "err", reached: "err", already: "neutral", ended: "neutral", busy: "warn", failed: "warn", left: "warn" };

/** Outcomes a "Send again" can still change. */
const OPEN: readonly RunOutcome[] = ["busy", "failed", "left"];

const isOutcome = (v: unknown): v is RunOutcome => typeof v === "string" && (RUN_OUTCOMES as readonly string[]).includes(v);

/**
 * A stop's answer, on a 200 or a 503. `outcomes` when the service gives it; otherwise the per-outcome lists it also carries
 * (`killed`, `already`, `ended`, `busy`, `failed`, `left`). Null when the answer carries neither: nothing is inferred.
 */
export function stopAnswerOf(status: number, body: unknown): StopAnswer | null {
  if (!body || typeof body !== "object") return null;
  const o = body as Record<string, unknown>;
  const outcomes: Record<string, RunOutcome> = {};
  if (o.outcomes && typeof o.outcomes === "object" && !Array.isArray(o.outcomes)) {
    for (const [run, v] of Object.entries(o.outcomes as Record<string, unknown>)) if (isOutcome(v)) outcomes[run] = v;
  } else {
    let any = false;
    for (const k of RUN_OUTCOMES) {
      const list = o[k];
      if (!Array.isArray(list)) continue;
      any = true;
      for (const run of list) if (typeof run === "string") outcomes[run] = k;
    }
    if (!any) return null;
  }
  const id = o.audit_id;
  return {
    outcomes,
    auditId: typeof id === "number" && Number.isFinite(id) ? id : typeof id === "string" && /^\d+$/.test(id) ? Number(id) : null,
    partial: status === 503,
    error: status === 503 && typeof o.error === "string" ? o.error : "",
  };
}

/** The runs with each outcome, in the order of RUN_OUTCOMES. */
export const runsWith = (a: StopAnswer, outcome: RunOutcome): string[] => Object.keys(a.outcomes).filter((r) => a.outcomes[r] === outcome);

/** Whether sending the request again could still stop a run: a partial answer, or a run left, busy or failed. */
export const canSendAgain = (a: StopAnswer): boolean => a.partial || Object.values(a.outcomes).some((v) => OPEN.includes(v));

/** The answer run by run, its audit id, and "Send again" after a partial answer. */
export function StopAnswerView({ answer, onSendAgain, busy = false, runHref }: { answer: StopAnswer; onSendAgain?: () => void; busy?: boolean; runHref: (id: string) => string }) {
  const runs = Object.keys(answer.outcomes);
  return (
    <div className="flex flex-col gap-2" data-stop-answer={answer.partial ? "partial" : "complete"}>
      <span className="flex flex-wrap items-center gap-2 text-[12px] text-dim">
        {answer.partial ? <Status tone="warn">Not every run was stopped</Status> : <Status tone="ok">Every run answered</Status>}
        {answer.auditId !== null && <span data-audit-id={answer.auditId}>audit event #{answer.auditId}</span>}
      </span>
      {answer.error && <p className="text-[12px] leading-[1.5] text-warn">{answer.error}</p>}
      {runs.length === 0 ? (
        <p className="text-[12px] text-dim">No run was in flight.</p>
      ) : (
        <ul className="flex max-h-[220px] flex-col overflow-y-auto rounded-md border border-line" aria-label="Each run's outcome">
          {runs.map((id) => (
            <li key={id} data-outcome={answer.outcomes[id]} className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-1.5 last:border-b-0">
              <Status tone={TONE[answer.outcomes[id]]}>{OUTCOME_LABEL[answer.outcomes[id]]}</Status>
              <Link href={runHref(id)} className="focusable min-w-0 rounded-sm font-mono text-[11.5px] break-all text-fg hover:underline">
                {id}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {onSendAgain && canSendAgain(answer) && (
        <Button size="sm" variant="solid" tone="err" className="self-start" loading={busy} disabled={busy} onClick={onSendAgain}>
          Send again
        </Button>
      )}
    </div>
  );
}
