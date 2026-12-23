"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { getJson } from "@/lib/api/shell";
import { Button, Status } from "../ui";

/**
 * What a stop answered, run by run (W3-security-ui-22, api/reliability.md §7.2 and §7.4): `POST /api/fleet`,
 * `POST /api/runs/kill-all` and the kill switch (`POST /api/lockdown {on: true, kill: true}`) carry `outcomes`, one word per run,
 * on a 200 and on a partial 503, with the audit event's id. The form reads these instead of inferring who was not reached from
 * the list it showed at review, and shows the audit id. The service goes on by itself until every run has ended, and `stop` says how far
 * it is (`GET /api/fleet/stops/{id}`); an older service names no `stop`, and there "Send again" stops the rest.
 */

export const RUN_OUTCOMES = ["killed", "reached", "already", "ended", "busy", "failed", "left"] as const;
export type RunOutcome = (typeof RUN_OUTCOMES)[number];

/** How far a stop is, as the service counts it. */
export interface StopProgress {
  id: number;
  total: number;
  ended: number;
  /** Runs that could not be stopped; `run` is "" for one the reader may not see. */
  failed: { run: string; error: string }[];
  done: boolean;
}

export function stopProgressOf(v: unknown): StopProgress | null {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  if (!o || typeof o.id !== "number" || typeof o.total !== "number" || typeof o.ended !== "number") return null;
  const failed = Array.isArray(o.failed) ? o.failed.map((f) => (f && typeof f === "object" ? (f as Record<string, unknown>) : {})) : [];
  return { id: o.id, total: o.total, ended: o.ended, done: o.done === true, failed: failed.map((f) => ({ run: typeof f.run === "string" ? f.run : "", error: typeof f.error === "string" ? f.error : "" })) };
}

export interface StopAnswer {
  /** Each run the request covered, with what happened to it. */
  outcomes: Record<string, RunOutcome>;
  /** The audit event the request wrote; null when the answer names none. */
  auditId: number | null;
  /** The service answered 503: not every run was stopped, and sending the request again stops the rest. */
  partial: boolean;
  /** The service's sentence on a partial answer; "" on a 200. */
  error: string;
  /** How far the stop is; null from a service that does not go on by itself, or when nothing was in flight. */
  stop: StopProgress | null;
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
    stop: stopProgressOf(o.stop),
  };
}

/** The runs with each outcome, in the order of RUN_OUTCOMES. */
export const runsWith = (a: StopAnswer, outcome: RunOutcome): string[] => Object.keys(a.outcomes).filter((r) => a.outcomes[r] === outcome);

/** Whether sending the request again could still stop a run: a partial answer, or a run left, busy or failed. */
export const canSendAgain = (a: StopAnswer): boolean => a.partial || Object.values(a.outcomes).some((v) => OPEN.includes(v));

const EVERY_MS = 1000;

/** Reads how far a stop is, once a second until nothing is left or `over` says to end. A read that fails is told and tried again. */
export async function watchStop(id: number, tell: (now: StopProgress | null, unread: string) => void, over: () => boolean, read: (path: string) => Promise<unknown> = getJson, everyMs = EVERY_MS): Promise<void> {
  while (true) {
    await new Promise((r) => setTimeout(r, everyMs));
    if (over()) return;
    let now: StopProgress | null = null;
    let unread = "";
    try {
      now = stopProgressOf(await read(`/api/fleet/stops/${id}`));
      if (!now) unread = "the answer could not be read";
    } catch (e) {
      unread = (e as Error).message;
    }
    if (over()) return;
    tell(now, unread);
    if (now?.done) return;
  }
}

/** The stop as it goes on. `unread`: why the last read failed, "" when it did not. */
export function useStopProgress(first: StopProgress | null): { now: StopProgress | null; unread: string } {
  const [read, setRead] = useState<StopProgress | null>(null);
  const [unread, setUnread] = useState("");
  const id = first?.id;
  const open = first !== null && !first.done;
  useEffect(() => {
    if (id === undefined || !open) return;
    let over = false;
    void watchStop(id, (now, why) => {
      if (now) setRead(now);
      setUnread(why);
    }, () => over);
    return () => {
      over = true;
    };
  }, [id, open]);
  return { now: read && read.id === id ? read : first, unread };
}

/** "Stopping: 40 of 260 ended", until all have; then what could not be stopped, by name. */
export function StopProgressView({ now, unread = "", auditId, runHref }: { now: StopProgress; unread?: string; auditId: number | null; runHref: (id: string) => string }) {
  const failed = now.failed.length;
  return (
    <div className="flex flex-col gap-2" data-stop-progress={now.done ? "done" : "going"} aria-live="polite">
      <span className="flex flex-wrap items-center gap-2 text-[13px] text-fg">
        <Status tone={!now.done ? "warn" : failed ? "err" : "ok"}>{!now.done ? "Stopping" : failed ? "Not every run could be stopped" : "All stopped"}</Status>
        <span className="tnum">{`${now.ended} of ${now.total} ended`}</span>
        {auditId !== null && <span className="text-[12px] text-dim" data-audit-id={auditId}>audit event #{auditId}</span>}
      </span>
      {!now.done && <p className="text-[12px] leading-[1.5] text-dim">None of them can make another call. This finishes by itself, also if you close it.</p>}
      {!now.done && unread && <p className="text-[12px] leading-[1.5] text-warn">How far it is could not be read ({unread}). Trying again.</p>}
      {failed > 0 && (
        <ul className="flex max-h-[220px] flex-col overflow-y-auto rounded-md border border-line" aria-label="Runs that could not be stopped">
          {now.failed.map((f, i) => (
            <li key={f.run || i} className="flex flex-col gap-0.5 border-b border-line px-3 py-1.5 last:border-b-0">
              {f.run ? <Link href={runHref(f.run)} className="focusable w-fit rounded-sm font-mono text-[11.5px] break-all text-fg hover:underline">{f.run}</Link> : <span className="text-[12px] text-fg">A run you can&rsquo;t open</span>}
              <span className="text-[12px] leading-[1.5] text-warn">{f.error || "It could not be stopped."}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The answer run by run, its audit id, and "Send again" after a partial answer. */
export function StopAnswerView({ answer, onSendAgain, busy = false, runHref }: { answer: StopAnswer; onSendAgain?: () => void; busy?: boolean; runHref: (id: string) => string }) {
  const runs = Object.keys(answer.outcomes);
  const { now, unread } = useStopProgress(answer.stop);
  if (now)
    return (
      <div className="flex flex-col gap-2">
        <StopProgressView now={now} unread={unread} auditId={answer.auditId} runHref={runHref} />
        {onSendAgain && now.done && now.failed.length > 0 && (
          <Button size="sm" variant="solid" tone="err" className="self-start" loading={busy} disabled={busy} onClick={onSendAgain}>
            Send again
          </Button>
        )}
      </div>
    );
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
