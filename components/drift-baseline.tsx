"use client";

import { useCallback, useEffect, useState } from "react";
import { DrillModal } from "./drill";
import { PickOne } from "./pick/pick";
import type { PickOption } from "./pick/logic";
import { Button, Status } from "./ui";
import { measureLabel } from "@/lib/drift";
import { ApiError, getJson, sendJson } from "@/lib/api/http";
import { readRegister } from "@/lib/api/access-ui";
import { stamp } from "@/lib/when";

/**
 * A workload's approved baseline: how its last day of calls stands against the figures a person approved
 * (`GET /api/observability/drift`), and approving the calls of a recent window as the baseline
 * (`POST /api/observability/drift/baselines`, configure). Once one is approved, the service compares by itself and
 * opens an alert when the calls drift from it.
 */

interface Against {
  baseline: { id: number; from: string; to: string; approved_by: string; approved_at: string };
  recent: { hours: number; calls: number };
  measures: { name: string; enough: boolean; drifted: boolean; says: string }[];
  drifted: boolean;
}

const WINDOWS = [
  { key: "24", title: "The last 24 hours" },
  { key: "168", title: "The last 7 days" },
  { key: "720", title: "The last 30 days" },
];

const LABEL: Record<string, string> = { outcome_mix: "How calls ended", latency_ms: "Time per call", cost_per_call: "Cost per call" };

/** The window a choice names, ending now. */
export const windowOf = (hours: string, now: number): { from: string; to: string } => ({ from: new Date(now - Number(hours) * 3_600_000).toISOString(), to: new Date(now).toISOString() });

/** The fewest calls a baseline needs to be compared with, as the drift report states it; null when it could not be read. */
const leastCalls = () => getJson<{ min_runs?: { baseline?: number } } | null>("/api/drift").then((d) => d?.min_runs?.baseline ?? null, () => null);

/** What an approval came to: from how many calls, and whether they are too few to compare with. */
export function approvedLine(calls: number | undefined, least: number | null): string {
  if (calls === undefined) return "Approved.";
  const from = `Approved from ${calls} call${calls === 1 ? "" : "s"}.`;
  return least !== null && calls < least ? `${from} That is too few to compare with: it takes ${least}. Approve a new one later.` : from;
}

export function DriftBaseline({ onClose, onApproved, initial = "" }: { onClose: () => void; onApproved: () => void; initial?: string }) {
  const [workloads, setWorkloads] = useState<PickOption[] | null>(null);
  const [failed, setFailed] = useState("");
  const [workload, setWorkload] = useState(initial);
  const [hours, setHours] = useState("168");
  /** The answer for the workload it was read for: `null` when it has no baseline. */
  const [read, setRead] = useState<{ for: string; against: Against | null; error: string } | null>(null);
  const [busy, setBusy] = useState(false);
  /** What the last approval did, for the choice on screen only: another app or window clears it. */
  const [said, setSaid] = useState<{ text: string; failed: boolean } | null>(null);

  // A use case that is only declared makes no calls of its own: its agent does, and is listed.
  useEffect(() => {
    let live = true;
    void readRegister().then((r) => {
      if (!live) return;
      if (r.state === "ok") setWorkloads(r.data.filter((w) => w.kind !== "declared").map((w) => ({ key: w.id, title: w.name || w.id })));
      else setFailed("The apps and agents could not be read.");
    });
    return () => {
      live = false;
    };
  }, []);

  const load = useCallback(async (id: string) => {
    try {
      setRead({ for: id, against: await getJson<Against>(`/api/observability/drift?workload=${encodeURIComponent(id)}`), error: "" });
    } catch (e) {
      const none = e instanceof ApiError && e.status === 404;
      setRead({ for: id, against: null, error: none ? "" : (e as Error).message });
    }
  }, []);
  useEffect(() => {
    if (!workload) return;
    const t = setTimeout(() => void load(workload), 0);
    return () => clearTimeout(t);
  }, [workload, load]);

  const approve = async () => {
    setBusy(true);
    setSaid(null);
    try {
      const made = await sendJson<{ figures?: { calls?: number } } | null>("POST", "/api/observability/drift/baselines", { workload, ...windowOf(hours, Date.now()) });
      setSaid({ text: approvedLine(made?.figures?.calls, await leastCalls()), failed: false });
      await load(workload);
      onApproved();
    } catch (e) {
      const none = e instanceof ApiError && e.status === 400 && /made no model call/.test(e.message);
      setSaid({ text: none ? `It made no calls in ${(WINDOWS.find((w) => w.key === hours)?.title ?? "").toLowerCase()}, so there is nothing to approve.` : (e as Error).message, failed: true });
    } finally {
      setBusy(false);
    }
  };

  const shown = read && read.for === workload ? read : null;
  return (
    <DrillModal title="Approved baseline" subtitle="Saros opens an alert when an app's or agent's calls drift from the baseline." size="md" onClose={onClose}>
      <div className="flex flex-col gap-4 p-4">
        <div className="flex flex-col gap-1">
          <span className="text-[12px] font-medium text-fg">App or agent</span>
          <PickOne label="App or agent" options={workloads} failed={failed || undefined} value={workload} onChange={(id) => (setWorkload(id), setSaid(null))} moreTitle="Choose an app or agent" />
        </div>
        {workload && !shown && <p className="m-0 text-[12.5px] text-faint">Reading its baseline…</p>}
        {shown?.error && <p className="m-0 text-[12.5px] text-err">Its baseline could not be read: {shown.error}</p>}
        {shown && !shown.error && !shown.against && <p className="m-0 text-[12.5px] text-dim">No baseline is approved yet.</p>}
        {shown?.against && <AgainstView a={shown.against} />}
        {workload && shown && !shown.error && (
          <div className="flex flex-col gap-2 border-t border-line pt-3">
            <span className="text-[12px] font-medium text-fg">{shown.against ? "Approve a new baseline from" : "Approve its calls of"}</span>
            <PickOne label="Window" options={WINDOWS} value={hours} onChange={(h) => (setHours(h), setSaid(null))} />
            {said && <p role={said.failed ? "alert" : "status"} className={`m-0 text-[12.5px] ${said.failed ? "text-err" : "text-dim"}`}>{said.text}</p>}
            <span>
              <Button size="sm" variant="solid" tone="ink" permission="configure" loading={busy} onClick={() => void approve()}>
                Approve as baseline
              </Button>
            </span>
          </div>
        )}
      </div>
    </DrillModal>
  );
}

/** The last day against the approved figures, measure by measure. Presentational. */
export function AgainstView({ a }: { a: Against }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="m-0 text-[12px] text-dim">
        Calls from {stamp(a.baseline.from)} to {stamp(a.baseline.to)}, approved by {a.baseline.approved_by}, {stamp(a.baseline.approved_at)}.
      </p>
      <ul className="m-0 flex list-none flex-col rounded-md border border-line p-0" aria-label={`The last ${a.recent.hours} hours against the baseline`}>
        {a.measures.map((m) => (
          <li key={m.name} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 border-b border-line px-3 py-2 last:border-b-0">
            <span className="min-w-0 grow text-[12.5px] text-fg">{LABEL[m.name] ?? measureLabel(m.name)}</span>
            <Status tone={!m.enough ? "neutral" : m.drifted ? "err" : "ok"}>{!m.enough ? "Not enough calls" : m.drifted ? "Drifted" : "Within"}</Status>
            <span className="basis-full text-[11px] text-faint">{m.says}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
