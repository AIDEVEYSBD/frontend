"use client";

import { useState } from "react";
import {
  MODE_LABEL,
  MONITOR_RULE,
  OUTSIDE_BLOCKS_LINE,
  SCREENING_MODES,
  MODE_HIDDEN_FROM_REVIEW,
  changedFamilyModes,
  emptyLine,
  familyModeRows,
  modeNotApplied,
  policyDoorFor,
  reviewShowsMode,
  screeningChange,
  securityPath,
  workloadCount,
  type ModeFields,
  type ScreeningMode,
  type WorkloadMode,
} from "@/lib/api/security-ui";
import { setAttachedPolicy } from "@/lib/api/l2";
import { proposePolicyChange, targetKindsOf } from "@/lib/api/l9";
import { useResource } from "@/components/shell/resource";
import { Button, Status } from "../ui";
import { Textarea } from "../forms";
import { DrillModal } from "../drill";
import { AlertRuleOverrides } from "./alert-rule-overrides";
import { Failure } from "../pending";
import { LIST_POLL_MS, ReadState, SecurityHeader, SecurityPage } from "./area";
import { useWorkloads } from "./use-workloads";
import { useDetectionCounts } from "./watch";
import { WorkloadControls } from "./workload-controls";
import { ModeChoice } from "../apps/rule-mode";
import { ScreenedWorkload } from "../screener-health";
import { childSafetyUnsure } from "@/lib/screening-state";
import { ChildSafetyLine, ScreeningDown, useScreeningState } from "../screening-state";
import { modeOutcome, whoApproves, type ModeOutcome } from "@/lib/rule-mode";
import { useTwoPeople } from "@/lib/use-two-people";

/**
 * The screening mode of every agent and application (GET /api/workloads/register): enforce (a verdict that blocks
 * refuses the call) or monitor (it is applied as a flag; detection, recording and alerting are unchanged), and the
 * families whose mode the policy sets on its own (`screening_modes`; child safety always enforce). A workload opens
 * in a modal with its family modes and the controls in force for it (GET /api/controls/workload/{id}). A change to an
 * agent awaiting approval applies at once; to an approved one it is a reviewed policy change, in either direction. An
 * application's mode changes only through a reviewed door the service lists (GET /api/policy/targets, read only when an
 * application states a mode). Detections per workload over the last 24 hours come from GET /api/detections/counts.
 */

/** Why "Change mode" is off for a workload, or "" when it may be changed. */
export function changeBlocked(x: Pick<WorkloadMode, "kind" | "mode">, applicationDoor: boolean): string {
  if (x.mode === null) return "This service states no screening mode for this workload yet";
  if (x.kind === "application" && !applicationDoor) return "Changing an application's mode is not available on this service yet";
  return "";
}

export function ScreeningModes() {
  const w = useWorkloads(LIST_POLL_MS);
  const counts = useDetectionCounts();
  const [changing, setChanging] = useState<WorkloadMode | null>(null);
  const [opened, setOpened] = useState<WorkloadMode | null>(null);
  const totals = counts.status === "ready" ? (counts.data ?? null) : null;
  const live = w.all.filter((x) => !x.retired);
  // The reviewed door for an application's mode is asked only when an application states one.
  const targets = useResource(live.some((x) => x.kind === "application" && x.mode !== null) ? securityPath("policyTargets") : null, targetKindsOf);
  const applicationDoor = policyDoorFor(targets.data, "application", "screening_mode");

  return (
    <SecurityPage>
      <SecurityHeader page="screening">
        {MONITOR_RULE} <ChildSafetyLine every />
      </SecurityHeader>
      <ScreeningDown child={false} />

      <ReadState resource={w.register} what="The workload register" />
      {w.register.status === "ready" && (
        <section className="flex flex-col overflow-hidden rounded-lg border border-line bg-surface elev-1" aria-label="Workloads">
          <div className="flex flex-wrap items-baseline gap-2 border-b border-line px-4 py-2.5">
            <span className="text-[15px] font-semibold">Agents and applications</span>
            <span className="tnum text-[11.5px] text-faint">{live.length}</span>
            <span className="grow" />
            {(counts.status === "unavailable" || counts.status === "error") && <span className="text-[11px] text-faint">Detections per workload: {counts.status === "unavailable" ? "not available on this service yet" : "could not be read"}</span>}
          </div>
          {live.length === 0 ? (
            <p className="px-4 py-5 text-[12px] text-dim">{emptyLine(w.register.data?.scoped, "No agent or application is registered on this deployment.")}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-[12px]">
                <thead className="border-b border-line bg-canvas text-[11px] text-dim">
                  <tr>
                    <th className="px-4 py-2 font-medium">Workload</th>
                    <th className="px-3 py-2 font-medium">Kind</th>
                    <th className="px-3 py-2 font-medium">Mode</th>
                    <th className="px-3 py-2 font-medium">Approval</th>
                    <th className="px-3 py-2 text-right font-medium">Detections, 24 h</th>
                    <th className="px-3 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {live.map((x) => {
                    const why = changeBlocked(x, applicationDoor);
                    const own = x.modes ? Object.keys(x.modes).length : 0;
                    return (
                      <tr key={`${x.kind}:${x.id}`} className="border-b border-line last:border-0">
                        <td className="px-4 py-2">
                          <button type="button" aria-haspopup="dialog" onClick={() => setOpened(x)} className="focusable flex flex-col rounded-sm text-left hover:underline">
                            <span className="font-medium text-fg">{x.name}</span>
                            <span className="font-mono text-[10.5px] text-faint">{x.id}</span>
                          </button>
                        </td>
                        <td className="px-3 py-2 text-dim">{x.kind === "agent" ? "Agent" : x.kind === "application" ? "Application" : x.kind}</td>
                        <td className="px-3 py-2">
                          {x.unchosen ? <Status tone="warn">Not chosen yet</Status> : x.mode ? <Status tone={x.mode === "monitor" ? "queue" : "neutral"}>{MODE_LABEL[x.mode]}</Status> : <Status tone="warn">Not stated</Status>}
                          {own > 0 && <span className="ml-1.5 text-[10.5px] text-faint">{own} famil{own === 1 ? "y" : "ies"} set apart</span>}
                        </td>
                        <td className="px-3 py-2">
                          {x.blocked ? <Status tone="err">Blocked</Status> : x.approved === true ? <Status tone="neutral">Approved</Status> : x.approved === false ? <Status tone="warn">Awaiting approval</Status> : <Status tone="neutral">Not stated</Status>}
                        </td>
                        <td className="tnum px-3 py-2 text-right text-dim">{totals ? (workloadCount(totals, x.id) ?? "—") : "—"}</td>
                        <td className="px-3 py-2 text-right">
                          <Button size="sm" variant="solid" tone="neutral" permission="configure" disabled={Boolean(why)} title={why || undefined} onClick={() => setChanging(x)}>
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

      {opened && <WorkloadModal w={opened} blocked={changeBlocked(opened, applicationDoor)} onClose={() => setOpened(null)} onChange={() => (setOpened(null), setChanging(opened))} />}
      {changing && (
        <ScreenedWorkload.Provider value={changing.id}>
          <ModeDialog
            w={changing}
            applicationDoor={applicationDoor}
            onClose={() => setChanging(null)}
            onDone={() => {
              setChanging(null);
              w.register.reload();
            }}
          />
        </ScreenedWorkload.Provider>
      )}
    </SecurityPage>
  );
}

/** One workload, agent or application: its mode, each family's mode, its alert-rule overrides, and the controls in force for it. */
function WorkloadModal({ w, blocked, onClose, onChange }: { w: WorkloadMode; blocked: string; onClose: () => void; onChange: () => void }) {
  return (
    <DrillModal
      title={w.name}
      subtitle={`${w.kind} · ${w.id}`}
      size="lg"
      onClose={onClose}
      actions={
        <Button size="sm" variant="solid" tone="ink" permission="configure" disabled={Boolean(blocked)} title={blocked || undefined} onClick={onChange}>
          Change mode
        </Button>
      }
    >
      <ScreenedWorkload.Provider value={w.id}>
        <ScreeningCard w={w} />
      </ScreenedWorkload.Provider>
      <div className="pb-2">
        <AlertRuleOverrides workload={w.id} kind={w.kind} />
      </div>
      <div className="border-t border-line">
        <span className="block px-4 pt-3 text-[10.5px] font-medium tracking-[0.04em] text-ghost uppercase">Controls in force for this workload</span>
        <ScreenedWorkload.Provider value={w.id}>
          <WorkloadControls id={w.id} />
        </ScreenedWorkload.Provider>
      </div>
    </DrillModal>
  );
}

/** A workload's screening card: its mode, each family's mode (child safety fixed), and the one outside-blocks line. */
export function ScreeningCard({ w }: { w: Pick<WorkloadMode, "mode" | "modes" | "unchosen"> }) {
  const rows = familyModeRows(w.mode, w.modes ?? {});
  const screening = useScreeningState();
  const childOn = screening.kind === "answering" && screening.childSafety;
  const unsure = childSafetyUnsure(screening);
  return (
    <section aria-label="Screening" className="flex flex-col">
      <ScreeningDown mode={w.mode} className="border-b border-line px-4 py-2.5" />
      <p className="px-4 py-2.5 text-[12px] text-dim">
        Content and risk rules: {w.unchosen ? <span className="font-medium text-fg">not chosen yet</span> : w.mode ? <span className="font-medium text-fg">{MODE_LABEL[w.mode]}</span> : "not stated by this service"}
      </p>
      {w.modes === null && <p className="px-4 pb-2 text-[11.5px] text-faint">Per-family modes: not stated by this service yet.</p>}
      <ul className="flex flex-col border-t border-line" aria-label="Mode per family">
        {rows.map((r) => (
          <li key={r.family} className="flex flex-wrap items-center gap-x-3 border-b border-line px-4 py-1.5 last:border-0" data-family={r.family}>
            <span className="min-w-0 grow text-[12px] text-fg">{r.label}</span>
            {r.fixed && !childOn ? <Status tone="warn">{screening.kind === "reading" ? "Checking" : unsure ? "Not verified" : "Not checked"}</Status> : r.mode ? <Status tone={r.mode === "monitor" ? "queue" : "neutral"}>{MODE_LABEL[r.mode]}</Status> : <Status tone="warn">not stated</Status>}
            <span className="w-[150px] text-right text-[10.5px] text-faint">{r.fixed ? (childOn ? "always enforce" : screening.kind === "reading" ? "" : screening.kind === "answering" && screening.own ? "for this app" : "in this environment") : r.own ? "set for this family" : "follows the workload"}</span>
          </li>
        ))}
      </ul>
      <p className="border-t border-line px-4 py-2 text-[11px] text-faint" data-outside-blocks>
        {OUTSIDE_BLOCKS_LINE}
      </p>
    </section>
  );
}

/** What the dialog sends: only the fields that changed (the mode, and the families whose mode changed). */
export function modeFieldsOf(w: Pick<WorkloadMode, "mode" | "modes" | "unchosen">, mode: ScreeningMode, families: Record<string, ScreeningMode>): ModeFields {
  const out: ModeFields = {};
  // Nobody chose yet: what is in effect meanwhile is not a choice, so the one made here is sent whatever it is.
  if (mode !== w.mode || w.unchosen) out.screening_mode = mode;
  // Choosing Monitor and alert clears every family's own mode, so none is sent with it.
  if (out.screening_mode === "monitor") return out;
  const changed = changedFamilyModes(w.modes ?? {}, families);
  if (Object.keys(changed).length) out.screening_modes = changed;
  return out;
}

/** Set a workload's mode and its families' modes: applied at once before approval, proposed for review after. */
function ModeDialog({ w, applicationDoor, onClose, onDone }: { w: WorkloadMode; applicationDoor: boolean; onClose: () => void; onDone: () => void }) {
  const [mode, setMode] = useState<ScreeningMode>(w.mode ?? "enforce");
  const [families, setFamilies] = useState<Record<string, ScreeningMode>>({});
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  const [outcome, setOutcome] = useState<ModeOutcome | null>(null);
  const twoPeople = useTwoPeople("policy", "loosen");
  const reviewed = w.kind === "application" || w.approved !== false;
  const fields = modeFieldsOf(w, mode, { ...(w.modes ?? {}), ...families });
  const change = Object.keys(fields).length ? screeningChange(w, fields, reason.trim(), applicationDoor) : null;
  const screening = useScreeningState();
  const childOn = screening.kind === "answering" && screening.childSafety;
  const unsure = childSafetyUnsure(screening);
  const rows = familyModeRows(mode, { ...(w.modes ?? {}), ...families });
  const go = async () => {
    if (!change) return;
    setBusy(true);
    setFailed("");
    try {
      if (change.via === "now") {
        await setAttachedPolicy(change.body);
        // Applied at once: read it back, so a change the service accepted but did not keep is said, not assumed.
        const notApplied = fields.screening_mode ? await modeNotApplied(w.id, fields.screening_mode) : "";
        if (notApplied) throw new Error(notApplied);
        return onDone();
      }
      const made = await proposePolicyChange(change.body);
      const hidden = (["screening_mode", "screening_modes"] as const).filter((f) => f in fields && !reviewShowsMode(made, f));
      if (hidden.length) throw new Error(`${MODE_HIDDEN_FROM_REVIEW} (${made.id})`);
      const o = modeOutcome(made, mode);
      if (o.kind === "failed") throw new Error(o.text);
      setOutcome(fields.screening_mode || o.kind === "sent" ? o : { kind: "done", text: "Done: the change applies now." });
    } catch (e) {
      setFailed((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <DrillModal title={`Change how rules apply: ${w.name}`} subtitle={MONITOR_RULE} size="md" onClose={() => !busy && (outcome ? onDone() : onClose())}>
      <div className="flex flex-col gap-3 p-4">
        <ModeChoice app={w.id} value={mode} onChange={setMode} />
        {w.modes !== null && mode === "enforce" && (
          <div className="flex flex-col rounded-md border border-line" aria-label="Mode per family">
            {rows.map((r) => (
              <div key={r.family} className="flex flex-wrap items-center gap-x-3 border-b border-line px-3 py-1.5 last:border-0">
                <span className="min-w-0 grow text-[12px] text-fg">{r.label}</span>
                {r.fixed ? (
                  <span className="text-[11px] text-faint">{childOn ? "always enforce" : screening.kind === "reading" ? "" : unsure ? "not verified here" : screening.kind === "answering" && screening.own ? "not checked for this app" : "not checked in this environment"}</span>
                ) : (
                  <ModeSwitch label={r.label} value={r.mode ?? mode} now={w.modes?.[r.family] ?? null} onChange={(m) => setFamilies((f) => ({ ...f, [r.family]: m }))} compact />
                )}
              </div>
            ))}
          </div>
        )}
        <p className="text-[12px] text-dim">{!reviewed ? "Not approved yet: this changes what it asks for. The person who approves it chooses." : fields.screening_modes ? "A second admin approves this when the deployment asks for one." : whoApproves(mode, twoPeople)}</p>
        {reviewed && (
          <label className="flex flex-col gap-1">
            <span className="text-[11.5px] font-medium text-fg">Why</span>
            <Textarea value={reason} onChange={setReason} rows={2} aria-label="Why" />
          </label>
        )}
        {failed && <Failure inline message={failed} />}
        {outcome && <span className={`text-[12px] ${outcome.kind === "sent" ? "text-warn" : "text-ok"}`} role="status">{outcome.text}</span>}
        <span className="flex flex-wrap justify-end gap-2">
          {outcome ? (
            <Button size="sm" variant="solid" tone="ink" onClick={onDone}>
              Done
            </Button>
          ) : (
            <>
              <Button size="sm" variant="solid" tone="neutral" disabled={busy} onClick={onClose}>
                Cancel
              </Button>
              <Button size="sm" variant="solid" tone="ink" permission="configure" loading={busy} disabled={!change || (reviewed && !reason.trim())} title={!change ? "Nothing changed yet" : reviewed && !reason.trim() ? "Say why first" : undefined} onClick={go}>
                {reviewed ? "Change" : "Save"}
              </Button>
            </>
          )}
        </span>
      </div>
    </DrillModal>
  );
}

function ModeSwitch({ label, value, now, onChange, compact = false }: { label: string; value: ScreeningMode; now: ScreeningMode | null; onChange: (m: ScreeningMode) => void; compact?: boolean }) {
  return (
    <span role="radiogroup" aria-label={label} className="inline-flex w-fit gap-px rounded-md border border-line bg-raise p-px">
      {SCREENING_MODES.map((m) => (
        <button
          key={m}
          type="button"
          role="radio"
          aria-checked={value === m}
          onClick={() => onChange(m)}
          className={`focusable cursor-pointer rounded-sm ${compact ? "px-2.5 py-0.5 text-[11.5px]" : "px-3 py-1 text-[12.5px]"} font-medium ${value === m ? (m === "monitor" ? "bg-queue text-on-solid" : "bg-ink text-on-ink") : "bg-surface text-dim hover:text-fg"}`}
        >
          {MODE_LABEL[m]}
          {now === m ? " (now)" : ""}
        </button>
      ))}
    </span>
  );
}
