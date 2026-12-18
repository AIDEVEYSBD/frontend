"use client";

import { useCallback, useEffect, useState } from "react";
import { DrillModal } from "../drill";
import { Field, Textarea } from "../forms";
import { Button } from "../ui";
import { FLEET_ACTIONS, fleet, getFleet, type FleetAction, type FleetState } from "@/lib/api/l5";
import { HOLD_WHAT, fleetOutcome, fleetReasonProblem, holdActions, holdLine, holdOf } from "@/lib/workload-ceremony";

/**
 * An attached agent's hold, on its record: paused, draining or none, its runs in flight (GET /api/fleet), and Pause, Drain,
 * Resume and Kill for it (POST /api/fleet, which takes attached agents; an attached run honours a hold). Applications are
 * not taken by the fleet door, so this is drawn only for an attached agent.
 */
export function AgentHold({ id, name }: { id: string; name: string }) {
  const [state, setState] = useState<{ fleet: FleetState | null; error: string }>({ fleet: null, error: "" });
  const [asking, setAsking] = useState<FleetAction | null>(null);
  const [said, setSaid] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const load = useCallback(() => {
    getFleet().then(
      (f) => setState({ fleet: f, error: "" }),
      (e: Error) => setState({ fleet: null, error: e.message }),
    );
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  const hold = state.fleet ? holdOf(state.fleet, id) : null;
  return (
    <section className="flex flex-col gap-2" data-section="hold">
      <h3 className="m-0 text-[13px] font-semibold">Pause, drain and kill</h3>
      {state.error && <p className="m-0 text-[12.5px] text-err">Its hold could not be read: {state.error}</p>}
      {!state.error && !hold && <p className="m-0 text-[12.5px] text-faint">Reading its hold…</p>}
      {hold && <p className={`m-0 text-[12.5px] ${hold.mode ? "text-warn" : "text-dim"}`}>{holdLine(hold)}</p>}
      {said && (
        <p className={`m-0 text-[12.5px] ${said.tone === "err" ? "text-err" : "text-dim"}`} role={said.tone === "err" ? "alert" : undefined}>
          {said.text}
        </p>
      )}
      {hold && (
        <span className="flex flex-wrap gap-2">
          {holdActions(hold).map((a) => {
            const meta = FLEET_ACTIONS.find((x) => x.id === a);
            return (
              <Button key={a} size="sm" variant="solid" tone={meta?.tone === "err" ? "err" : meta?.tone === "warn" ? "warn" : "neutral"} permission="run" onClick={() => setAsking(a)}>
                {meta?.label ?? a}
              </Button>
            );
          })}
        </span>
      )}
      {asking && (
        <FleetDialog
          id={id}
          name={name}
          action={asking}
          onClose={() => setAsking(null)}
          onDone={(out) => {
            setAsking(null);
            setSaid(out);
            load();
          }}
        />
      )}
    </section>
  );
}

function FleetDialog({ id, name, action, onClose, onDone }: { id: string; name: string; action: FleetAction; onClose: () => void; onDone: (out: { tone: "ok" | "err"; text: string }) => void }) {
  const meta = FLEET_ACTIONS.find((x) => x.id === action);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const go = async () => {
    const bad = fleetReasonProblem(reason);
    if (bad) return setProblem(bad);
    setBusy(true);
    setProblem("");
    try {
      const r = await fleet(action, [id], reason.trim());
      onDone({ tone: "ok", text: fleetOutcome(r) });
    } catch (e) {
      // The hold is read again either way: a partial answer may have set it.
      onDone({ tone: "err", text: `${meta?.label ?? action} refused or not finished: ${(e as Error).message}` });
    } finally {
      setBusy(false);
    }
  };
  return (
    <DrillModal title={`${meta?.label ?? action} ${name}?`} subtitle={HOLD_WHAT[action]} size="md" onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-3 p-4">
        <Field label="Reason" hint="Required. Kept with the action.">
          <Textarea value={reason} onChange={setReason} rows={3} placeholder="Why" />
        </Field>
        {problem && (
          <p className="m-0 text-[12.5px] text-err" role="alert">
            {problem}
          </p>
        )}
        <span className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="solid" tone="neutral" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" variant="solid" tone={action === "resume" ? "ink" : "err"} permission="run" loading={busy} onClick={() => void go()}>
            {meta?.label ?? action}
          </Button>
        </span>
      </div>
    </DrillModal>
  );
}
