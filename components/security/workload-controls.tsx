"use client";

import { MODE_LABEL, readOr, securityPath, sourceWords, workloadControlsOf, type WorkloadControl } from "@/lib/api/security-ui";
import { useResource } from "@/components/shell/resource";
import { childSafetyUnsure, childSafetyWords } from "@/lib/screening-state";
import { AlwaysApplies, ScreeningDown, useScreeningState } from "../screening-state";
import { ReadState } from "./area";

const readWorkloadControls = readOr(workloadControlsOf, "GET /api/controls/workload/{id}", "a list of controls");

/**
 * The controls and limits in force for one workload, attached agent or application alike, and where each value comes
 * from: the code default, the deployment default (`CONTROL_DEFAULTS`), a value set on this deployment, or the
 * workload's own policy (GET /api/controls/workload/{id}, screening). Read only: a control is changed on Settings or
 * through the workload's policy, never here. An address the service does not serve shows one "not available" line.
 */
export function WorkloadControls({ id }: { id: string }) {
  const r = useResource(securityPath("workloadControls", { params: { id } }), readWorkloadControls);
  if (r.status !== "ready" || !r.data) return <ReadState resource={r} what="Controls in force for this workload" rows={4} />;
  return <WorkloadControlsList controls={r.data.controls} />;
}

/** The list itself, from an answer already read. */
export function WorkloadControlsList({ controls }: { controls: WorkloadControl[] }) {
  const monitored = controls.some((c) => c.key === "screening_mode" && c.value === "monitor");
  const screening = useScreeningState();
  const childOn = screening.kind === "answering" && screening.childSafety;
  if (controls.length === 0) return <p className="px-4 py-3 text-[12px] text-dim">The service lists no control for this workload.</p>;
  return (
    <>
    <ScreeningDown mode={monitored ? "monitor" : controls.some((c) => c.key === "screening_mode" && c.value === "enforce") ? "enforce" : null} child={!monitored} className="border-b border-line px-4 py-2" />
    {monitored && (
      <p className="border-b border-line px-4 py-2 text-[12px] text-dim" data-monitored>
        On Monitor and alert: its content and risk rules flag a call and let it through. <AlwaysApplies />
      </p>
    )}
    <ul className="flex flex-col" aria-label="Controls in force for this workload">
      {controls.map((c) => (
        <li key={c.key} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b border-line px-4 py-2 last:border-0">
          <span className="min-w-0 grow basis-[220px] text-[12.5px] text-fg">{c.label}</span>
          {c.key === "screening_modes.child_safety" && !childOn ? (
            <span className="text-[11.5px] text-warn" title={childSafetyWords(screening) || undefined}>{screening.kind === "reading" ? "Checking" : childSafetyUnsure(screening) ? "Not verified" : screening.kind === "answering" && screening.own ? "Not checked for this app" : "Not checked in this environment"}</span>
          ) : c.value === null || c.value === undefined || c.value === "" ? (
            <span className="text-[11.5px] text-faint" title="Not stated">—</span>
          ) : (
            <span className="tnum text-[11.5px] text-fg" title={String(c.value)}>{valueShown(String(c.value))}</span>
          )}
          <span className="basis-full text-[11px] text-faint sm:basis-auto">{c.key === "screening_modes.child_safety" && !childOn ? "" : sourceWords(c.source).replace(/\s*\(CONTROL_DEFAULTS\)/, "")}</span>
        </li>
      ))}
    </ul>
    </>
  );
}

/** The setting words a control's value may be, written in sentence case; any other value (an id, a key) is shown as stored. */
const SETTING_WORDS = new Set(["enforce", "monitor", "refuse", "allow", "on", "off", "record", "block", "required", "public", "internal", "confidential", "restricted"]);

function valueShown(v: string): string {
  if (v === "monitor") return MODE_LABEL.monitor;
  return SETTING_WORDS.has(v) ? v[0].toUpperCase() + v.slice(1) : v;
}
