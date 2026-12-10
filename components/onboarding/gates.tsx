"use client";

import { Button } from "../ui";
import { Field, Input } from "../forms";
import { Pick } from "../select";
import { gateFieldProblems, type GateDraft } from "@/components/onboarding/logic";

/**
 * A use case's gates: where a run of it waits for a person, who answers, what sends a run there, how long it waits
 * and whether it escalates or stops when nobody answers (it never proceeds, so the form offers no such choice).
 * The service records them; a production deploy compares them, a run start does not.
 */

const ON_TIMEOUT: { value: GateDraft["on_timeout"]; label: string }[] = [
  { value: "escalate", label: "Escalate to another role" },
  { value: "stop", label: "Stop the run" },
];

export const newGate = (): GateDraft => ({ uid: crypto.randomUUID(), name: "", approver_role: "", threshold: "", timeout: "", on_timeout: "escalate", escalate_to: "" });

/**
 * `showErrors`: mark each field a gate still needs (the use-case dialog and the wizard's step both pass it once the
 * person has tried to go on).
 */
export function GatesEditor({ gates, onChange, disabled = false, showErrors = false }: { gates: GateDraft[]; onChange: (gates: GateDraft[]) => void; disabled?: boolean; showErrors?: boolean }) {
  const set = (i: number, patch: Partial<GateDraft>) => onChange(gates.map((g, j) => (j === i ? { ...g, ...patch } : g)));
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[12.5px] font-semibold text-fg">Gates</span>
        <span className="text-[11.5px] text-faint">where a run waits for a person</span>
        <span className="grow" />
        <Button size="sm" variant="solid" tone="neutral" onClick={() => onChange([...gates, newGate()])} disabled={disabled}>
          Add a gate
        </Button>
      </div>
      {gates.length === 0 && <p className="text-[12px] text-faint">No gate: a run never waits for a person.</p>}
      {gates.map((g, i) => {
        const need = showErrors ? gateFieldProblems(g) : {};
        const err = (p: string | undefined) => (p ? `This gate ${p}` : undefined);
        return (
        <div key={g.uid ?? `gate-${i}`} className="flex flex-col gap-3 rounded-md border border-line bg-canvas px-3 py-3">
          <div className="flex items-center gap-2">
            <span className="text-[11.5px] font-medium text-dim">Gate {i + 1}</span>
            <span className="grow" />
            <Button size="sm" variant="solid" tone="err" onClick={() => onChange(gates.filter((_, j) => j !== i))} disabled={disabled}>
              Remove gate
            </Button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Gate" error={err(need.name)}>
              <Input value={g.name} onChange={(v) => set(i, { name: v })} disabled={disabled} autoComplete="off" />
            </Field>
            <Field label="Approver role" error={err(need.approver_role)}>
              <Input value={g.approver_role} onChange={(v) => set(i, { approver_role: v })} disabled={disabled} autoComplete="off" />
            </Field>
            <div className="sm:col-span-2">
              <Field label="Threshold" hint="What sends a run to this gate, in plain words." error={err(need.threshold)}>
                <Input value={g.threshold} onChange={(v) => set(i, { threshold: v })} disabled={disabled} autoComplete="off" />
              </Field>
            </div>
            <Field label="Timeout, in minutes" error={err(need.timeout)}>
              <Input value={g.timeout} onChange={(v) => set(i, { timeout: v })} disabled={disabled} autoComplete="off" mono />
            </Field>
            <Field label="If nobody answers in time" hint="Recorded; acting on it is not built.">
              <Pick size="md" aria-label="If nobody answers in time" value={g.on_timeout} onChange={(v) => set(i, { on_timeout: v })} options={ON_TIMEOUT} disabled={disabled} />
            </Field>
            {g.on_timeout === "escalate" && (
              <div className="sm:col-span-2">
                <Field label="Escalate to" error={err(need.escalate_to)}>
                  <Input value={g.escalate_to} onChange={(v) => set(i, { escalate_to: v })} disabled={disabled} autoComplete="off" />
                </Field>
              </div>
            )}
          </div>
        </div>
        );
      })}
    </div>
  );
}
