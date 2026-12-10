"use client";

import { useState } from "react";
import { MODE_LABEL, MONITOR_RULE, SCREENING_MODES, MODE_HIDDEN_FROM_REVIEW, detectionCountsOf, modeChange, modeNotApplied, reviewShowsMode, type ScreeningMode, type WorkloadMode } from "@/lib/api/security-ui";
import { setAttachedPolicy } from "@/lib/api/l2";
import { proposePolicyChange } from "@/lib/api/l9";
import { Button, Status } from "../ui";
import { Textarea } from "../forms";
import { DrillModal } from "../drill";
import { Failure } from "../pending";
import { LIST_POLL_MS, SecurityHeader, SecurityPage, ServedFailure, useServed } from "./area";
import { useWorkloads } from "./use-workloads";

/**
 * The screening mode of every agent and application (GET /api/workloads/register): enforce (a verdict that blocks
 * refuses the call) or monitor (it is applied as a flag; detection, recording and alerting are unchanged). A change
 * to an agent awaiting approval applies at once; to an approved one it is a reviewed policy change. Detections per
 * workload over the last 24 hours come from GET /api/detections/counts. Both are read again every 30 seconds while
 * the tab is visible. A change goes through the console's one agent-policy path (`setAttachedPolicy`,
 * `proposePolicyChange`), the same as the agent's Policy modal.
 */

export function ScreeningModes() {
  const w = useWorkloads(LIST_POLL_MS);
  const counts = useServed<unknown>("detectionCounts", {}, {}, LIST_POLL_MS);
  const [changing, setChanging] = useState<WorkloadMode | null>(null);
  const totals = counts.served?.state === "ok" ? detectionCountsOf(counts.served.data) : null;
  const byWorkload = new Map((totals?.workloads ?? []).map((x) => [x.workload, x.total]));
  const live = w.all.filter((x) => !x.retired);

  return (
    <SecurityPage>
      <SecurityHeader page="screening">{MONITOR_RULE}</SecurityHeader>

      {w.served && w.served.state !== "ok" && <ServedFailure served={w.served} what="The workload register" compact={false} />}
      {w.served?.state === "ok" && (
        <section className="flex flex-col overflow-hidden rounded-lg border border-line bg-surface elev-1" aria-label="Workloads">
          <div className="flex flex-wrap items-baseline gap-2 border-b border-line px-4 py-2.5">
            <span className="text-[13px] font-semibold">Agents and applications</span>
            <span className="tnum text-[11.5px] text-faint">{live.length}</span>
            <span className="grow" />
            {counts.served && counts.served.state !== "ok" && <span className="text-[11px] text-faint">Detections per workload: {counts.served.state === "unavailable" ? "not available on this service yet" : "could not be read"}</span>}
          </div>
          {live.length === 0 ? (
            <p className="px-4 py-5 text-[12px] text-dim">No agent or application is registered on this deployment.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-[12px]">
                <thead className="border-b border-line bg-canvas text-[10.5px] tracking-[0.04em] text-faint uppercase">
                  <tr>
                    <th className="px-4 py-2 font-medium">Workload</th>
                    <th className="px-3 py-2 font-medium">Kind</th>
                    <th className="px-3 py-2 font-medium">Mode</th>
                    <th className="px-3 py-2 font-medium">Approval</th>
                    <th className="px-3 py-2 font-medium">Detections, 24 h</th>
                    <th className="px-3 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {live.map((x) => {
                    const why = x.mode === null ? "This service states no screening mode for this kind of workload yet" : x.kind !== "agent" ? "Changing an application's mode is not available on this service yet" : undefined;
                    return (
                      <tr key={`${x.kind}:${x.id}`} className="border-b border-line last:border-0">
                        <td className="px-4 py-2">
                          <span className="flex flex-col">
                            <span className="font-medium text-fg">{x.name}</span>
                            <span className="font-mono text-[10.5px] text-faint">{x.id}</span>
                          </span>
                        </td>
                        <td className="px-3 py-2 text-dim">{x.kind}</td>
                        <td className="px-3 py-2">{x.mode ? <Status tone={x.mode === "monitor" ? "queue" : "neutral"}>{MODE_LABEL[x.mode]}</Status> : <Status tone="warn">not stated</Status>}</td>
                        <td className="px-3 py-2">
                          {x.blocked ? <Status tone="err">blocked</Status> : x.approved === true ? <Status tone="neutral">approved</Status> : x.approved === false ? <Status tone="warn">awaiting approval</Status> : <Status tone="neutral">not stated</Status>}
                        </td>
                        <td className="tnum px-3 py-2 text-dim">{totals ? String(byWorkload.get(x.id) ?? 0) : "—"}</td>
                        <td className="px-3 py-2 text-right">
                          <Button size="sm" variant="solid" tone="ink" permission="configure" disabled={Boolean(why)} title={why} onClick={() => setChanging(x)}>
                            Change mode
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
      {!w.served && <p className="text-[12px] text-faint">Reading the workload register…</p>}

      {changing && (
        <ModeDialog
          w={changing}
          onClose={() => setChanging(null)}
          onDone={() => {
            setChanging(null);
            w.reload();
          }}
        />
      )}
    </SecurityPage>
  );
}

/** Set an agent's mode: applied at once before approval, proposed for review after. */
function ModeDialog({ w, onClose, onDone }: { w: WorkloadMode; onClose: () => void; onDone: () => void }) {
  const [mode, setMode] = useState<ScreeningMode>(w.mode === "monitor" ? "enforce" : "monitor");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  const [proposed, setProposed] = useState("");
  const reviewed = w.approved !== false;
  const change = modeChange(w, mode, reason.trim());
  const go = async () => {
    if (!change) return;
    setBusy(true);
    setFailed("");
    try {
      if (change.via === "now") {
        await setAttachedPolicy(change.body);
        // Applied at once: read it back, so a change the service accepted but did not keep is said, not assumed.
        const notApplied = await modeNotApplied(w.id, mode);
        if (notApplied) throw new Error(notApplied);
        return onDone();
      }
      const made = await proposePolicyChange(change.body);
      if (!reviewShowsMode(made)) throw new Error(`${MODE_HIDDEN_FROM_REVIEW} (${made.id})`);
      setProposed(`Proposed for review as ${made.id} (${made.state}). Someone else approves it.`);
    } catch (e) {
      setFailed((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <DrillModal title={`Screening mode: ${w.name}`} subtitle={MONITOR_RULE} size="md" onClose={() => !busy && (proposed ? onDone() : onClose())}>
      <div className="flex flex-col gap-3 p-4">
        <span role="radiogroup" aria-label="Screening mode" className="inline-flex w-fit gap-px rounded-md border border-line bg-raise p-px">
          {SCREENING_MODES.map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={mode === m}
              onClick={() => setMode(m)}
              className={`focusable cursor-pointer rounded-sm px-3 py-1 text-[12.5px] font-medium ${mode === m ? (m === "monitor" ? "bg-queue text-on-solid" : "bg-ink text-on-ink") : "bg-surface text-dim hover:text-fg"}`}
            >
              {MODE_LABEL[m]}
              {w.mode === m ? " (now)" : ""}
            </button>
          ))}
        </span>
        <p className="text-[12px] text-dim">{reviewed ? "Approved: the change goes to review and applies once someone else approves it." : "Not approved yet: the change applies at once."}</p>
        {reviewed && (
          <label className="flex flex-col gap-1">
            <span className="text-[11.5px] font-medium text-fg">Why</span>
            <Textarea value={reason} onChange={setReason} rows={2} aria-label="Why" />
          </label>
        )}
        {failed && <Failure inline message={failed} />}
        {proposed && <span className="text-[12px] text-ok">{proposed}</span>}
        <span className="flex flex-wrap justify-end gap-2">
          {proposed ? (
            <Button size="sm" variant="solid" tone="ink" onClick={onDone}>
              Done
            </Button>
          ) : (
            <>
              <Button size="sm" variant="solid" tone="err" disabled={busy} onClick={onClose}>
                Cancel
              </Button>
              <Button size="sm" variant="solid" tone="ink" permission="configure" loading={busy} disabled={!change || mode === w.mode || (reviewed && !reason.trim())} onClick={go}>
                {reviewed ? "Propose for review" : `Set to ${MODE_LABEL[mode]}`}
              </Button>
            </>
          )}
        </span>
      </div>
    </DrillModal>
  );
}
