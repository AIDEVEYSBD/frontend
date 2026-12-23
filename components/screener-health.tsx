"use client";

import { createContext, useContext, useEffect, useRef } from "react";
import { securityPath } from "@/lib/api/security-ui";
import { useAgainWhile } from "@/lib/use-again";
import { useResource, type Resource } from "@/components/shell/resource";
import { CHILD_NOT_CHECKED, pausedChecks, screeningOffWords } from "@/lib/screening-state";
import { clockOf } from "./kit/format";
import { ReadState } from "./security/area";
import { Status } from "./ui";

/**
 * The deployment's screener, as `GET /api/screener/health` answers: which
 * screener runs, whether it answered its own check just now, whether an
 * outage blocks (fails closed) or lets through, and how long screening takes.
 * One line above the injection and exfiltration watch, since the watch is
 * what that screener's verdicts fill. Every figure is the answer's; one it
 * does not give is left out.
 */

interface Health {
  implementation?: string;
  ok?: boolean;
  /** False when this environment has no screener set up; absent from a service that does not say. */
  configured?: boolean;
  fail_closed?: boolean;
  region?: string;
  latency?: { count?: number; total?: number; window?: number | string; p50_ms?: number | null; p95_ms?: number | null };
  detail?: Record<string, unknown>;
}

const LABEL: Record<string, string> = { platform: "Saros's own screener", model_armor: "Google Model Armor" };

/** The agent or app the lines below are about: its own Model Armor template decides for it, when its policy names one. "" the deployment. */
export const ScreenedWorkload = createContext("");

/**
 * The screener's health, read through the shell's `useResource`: every `pollMs` while the tab is visible, keeping the
 * last answer on screen while it asks again, and never again on the clock once the address answers that it is not
 * served on this service (console-ia section 4).
 */
export function useScreenerHealth(pollMs = 0): Resource<Health> {
  const workload = useContext(ScreenedWorkload);
  const r = useResource<Health>(securityPath("screenerHealth", { query: { workload: workload || undefined } }), (b) => (b && typeof b === "object" ? (b as Health) : {}), { pollMs });
  useAgainWhile(r.data?.detail?.checking === true, r.reload);
  return r;
}

/**
 * Read an answer again once the screener's check has ended, when it was made before that (`waits`). For a read that is recorded each
 * time (an evidence pack): asked again after the check, not every few seconds during it.
 */
export function useAgainWhenChecked(answer: unknown, waits: boolean, reload: () => void) {
  const health = useScreenerHealth();
  const known = health.status === "ready" && health.data?.detail?.checking !== true;
  const now = useRef(reload);
  useEffect(() => {
    now.current = reload;
  });
  useEffect(() => {
    if (!waits || !known) return;
    const t = setTimeout(() => now.current(), 1000);
    return () => clearTimeout(t);
  }, [answer, waits, known]);
}

export function ScreenerHealthLine({ pollMs = 0 }: { pollMs?: number }) {
  const health = useScreenerHealth(pollMs);
  if (health.status === "loading") return null;
  if (health.status !== "ready" || !health.data) return <ReadState resource={health} what="The screener's health" />;
  return <ScreenerLine health={health.data} />;
}

/**
 * The line itself: a screener nobody set up here is "Not configured in this environment"; one that is set and does not
 * answer is "Not working in this environment". An outage only ever stops calls of apps in Enforce (guard/modes.py).
 */
export function ScreenerLine({ health: h }: { health: Health }) {
  const d = h.detail ?? {};
  const why = [d.self_check, d.detail].find((x): x is string => typeof x === "string" && x !== "") ?? "";
  const off = screeningOffWords(h);
  if (off)
    return (
      <p className="flex flex-wrap items-center gap-x-2 rounded-md border border-line bg-surface px-3 py-2 text-[11.5px] leading-[1.5] text-dim" data-screening-off>
        <span className="font-medium text-fg">Screener</span>
        <span>{off}</span>
      </p>
    );
  const paused = pausedChecks(h);
  const lat = h.latency ?? {};
  const ms = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? `${Math.round(x)} ms` : "");
  const timing = [ms(lat.p50_ms) && `p50 ${ms(lat.p50_ms)}`, ms(lat.p95_ms) && `p95 ${ms(lat.p95_ms)}`].filter(Boolean).join(", ");
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-line bg-surface px-3 py-2 text-[11.5px] leading-[1.5] text-dim">
      <span className="font-medium text-fg">Screener</span>
      <span>{h.implementation ? LABEL[h.implementation] ?? h.implementation : "Not named"}</span>
      {h.configured === false ? <Status tone="neutral">Not configured in this environment</Status> : paused.length > 0 ? <Status tone="err">Checks paused after an outage</Status> : h.ok === true && h.implementation === "model_armor" && d.child_safety === false ? <Status tone="warn">Child safety is not in the template</Status> : h.ok === true ? <Status tone="ok">Answering</Status> : h.ok === false ? <Status tone="err">Not working in this environment</Status> : <Status tone="warn">{d.checking === true ? "Checking" : "Health not stated"}</Status>}
      {typeof h.fail_closed === "boolean" && <span className="text-faint">· {h.fail_closed ? "an outage stops calls in Enforce, not in Monitor and alert" : "an outage lets calls through"}</span>}
      {h.region && <span className="text-faint">· {h.region}</span>}
      {timing && (
        <span className="tnum text-faint">
          · {timing}
          {typeof lat.count === "number" ? ` over ${lat.count} call${lat.count === 1 ? "" : "s"}` : ""}
        </span>
      )}
      {typeof d.checked_at === "string" && <span className="text-faint">· checked {clockOf(d.checked_at)}{d.checking === true ? ", being checked again" : ""}</span>}
      {h.implementation === "model_armor" && <span className="text-faint">· from the copy of Saros that answered</span>}
      {paused.length > 0 && (
        <span className="basis-full text-[11px] text-err" data-checks-paused>
          Not checked now: {paused.map((p) => (p.since ? `${p.what} (since ${clockOf(p.since)})` : p.what)).join(", ")}. Saros keeps trying.
        </span>
      )}
      {h.ok === true && d.child_safety === false && <span className="basis-full text-[11px] text-warn" data-child-safety-missing>{typeof d.child_safety_detail === "string" ? d.child_safety_detail : CHILD_NOT_CHECKED}</span>}
      {why && paused.length === 0 && h.ok !== true && h.ok !== null && h.configured !== false && <span className={`basis-full text-[11px] ${h.ok === false ? "text-err" : "text-faint"}`}>{why}</span>}
    </p>
  );
}
