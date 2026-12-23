"use client";

import { Button } from "../ui";
import { Field, Input } from "../forms";
import { Pick } from "../select";
import { gateFieldProblems, newUid, type GateDraft } from "@/components/onboarding/logic";

/**
 * A use case's gates. An agent serving it is approved only when a gate rule of its policy holds each one: the role that
 * answers, the longest wait, and stopping or escalating when nobody does (workloads/terms.py). An application's policy has
 * one gate for its tool calls, so only that it has one is checked; the rest is the agreed record. The threshold is words
 * for people everywhere. Each field says which it is.
 */

const ON_TIMEOUT: { value: GateDraft["on_timeout"]; label: string }[] = [
  { value: "escalate", label: "Escalate to another role" },
  { value: "stop", label: "Stop the run" },
];

const HOLDS: { value: NonNullable<GateDraft["at_or_above"]>; label: string }[] = [
  { value: "", label: "Not set" },
  { value: "read", label: "Read and above" },
  { value: "write", label: "Write and above" },
  { value: "risky", label: "Risky and above" },
  { value: "destructive", label: "Destructive only" },
];

export const newGate = (): GateDraft => ({ uid: newUid(), name: "", approver_role: "", threshold: "", timeout: "", on_timeout: "escalate", escalate_to: "" });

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
        <span className="text-[11.5px] text-faint">where tool calls wait for a person</span>
        <span className="grow" />
        <Button size="sm" variant="solid" tone="neutral" onClick={() => onChange([...gates, newGate()])} disabled={disabled}>
          Add a gate
        </Button>
      </div>
      {gates.length > 0 && (
        <p className="m-0 text-[11.5px] text-dim">An agent is approved only if its policy holds each gate. For an application, only that its tool calls wait is checked; role, timeout and escalation are recorded.</p>
      )}
      {gates.length === 0 && <p className="text-[12px] text-faint">No named approval steps yet.</p>}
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
              <Field label="Threshold" hint="Recorded for people; nothing enforces it." error={err(need.threshold)}>
                <Input value={g.threshold} onChange={(v) => set(i, { threshold: v })} disabled={disabled} autoComplete="off" />
              </Field>
            </div>
            <Field label="Holds an agent's tool calls" hint="The first gate that applies answers a call, so give each its own level.">
              <Pick size="md" aria-label="Holds an agent's tool calls" value={g.at_or_above ?? ""} onChange={(v) => set(i, { at_or_above: v })} options={HOLDS} disabled={disabled} />
            </Field>
            <Field label="Timeout, in minutes" error={err(need.timeout)}>
              <Input value={g.timeout} onChange={(v) => set(i, { timeout: v })} disabled={disabled} autoComplete="off" mono />
            </Field>
            <Field label="If nobody answers in time" hint="A call is never let through.">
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
