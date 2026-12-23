"use client";

import { sendWord, useWaits } from "@/lib/use-waits";
import { useEffect, useState } from "react";
import { setAttachedPolicy, type AttachedPatch } from "@/lib/api/l2";
import { proposePolicyChange, type PolicyChange } from "@/lib/api/l9";
import { attachedSplit, effectiveAt, effectiveProblem, proposedLine } from "@/lib/policy";
import type { AttachedRow } from "@/lib/attached";
import { Button } from "./ui";
import { Switch } from "./forms";
import { Failure } from "./pending";
import { ChangeLink, ProposalNote } from "./policy";

/**
 * An attached agent's `diagnose_blocks` switch: when a Google model on Vertex AI refuses one of its calls
 * (400 model_blocked), the gateway asks Gemini's native API the same request again for the reason, and the
 * refusal carries it as `error.blocked.diagnosis`. It costs a second call, so after approval it is a
 * reviewed policy change (`POST /api/policy/changes`), like Screening; before approval it saves at once
 * (`PATCH /api/attached`), and whoever saves it cannot approve the agent.
 */
export function DiagnoseBlocks({ agent, awaiting, onSaved }: { agent: AttachedRow; /** Not yet approved: saves at once. */ awaiting: boolean; onSaved: () => void | Promise<void> }) {
  const stored = (agent as AttachedRow & { diagnose_blocks?: boolean }).diagnose_blocks === true;
  const waits = useWaits("policy", "loosen");
  const [on, setOn] = useState(stored);
  const [reason, setReason] = useState("");
  const [effective, setEffective] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [proposed, setProposed] = useState<PolicyChange | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => { setOn(stored); }, [stored]);
  const dirty = on !== stored;

  const save = async () => {
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      if (awaiting) {
        await setAttachedPolicy({ id: agent.id, diagnose_blocks: on } as AttachedPatch);
        await onSaved();
        setSaved(true);
      } else {
        if (!reason.trim()) throw new Error("A change to the block diagnosis goes to review: say why.");
        const { reviewed } = attachedSplit(agent, { grants: agent.grants, gate_at: agent.gate_at, injection: agent.injection, secret_name: agent.secret_name ?? "", diagnose_blocks: on });
        setProposed(await proposePolicyChange({ target: { kind: "attached", id: agent.id }, proposed: reviewed, effective_at: effectiveAt(effective), reason: reason.trim() }));
        // Proposed is not applied: the switch shows the policy as it stands.
        setOn(stored);
        setReason("");
        setEffective("");
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Diagnose blocked calls" className="flex flex-col gap-2 rounded-sm border border-line">
      <div className="flex flex-col gap-1 px-3 py-2">
        <Switch label="Diagnose blocked calls (Gemini)" checked={on} onChange={(v) => (setSaved(false), setOn(v))} disabled={busy} />
        <span className="text-[11px] text-faint">A blocked call is asked again of Gemini&rsquo;s native API for the reason; it costs a second call.</span>
      </div>
      {!awaiting && dirty && (
        <div className="px-3">
          <ProposalNote reason={reason} onReason={setReason} effective={effective} onEffective={setEffective} />
        </div>
      )}
      {error && (
        <div className="px-3">
          <Failure inline message={error} />
        </div>
      )}
      {proposed && (
        <ChangeLink id={proposed.id} className="focusable mx-3 w-fit rounded-sm text-[11px] text-ok hover:underline">
          {proposedLine(proposed)}
        </ChangeLink>
      )}
      {(dirty || saved) && (
        <div className="flex flex-wrap items-center justify-end gap-2 px-3 pb-2.5">
          {saved && <span className="text-[11px] text-ok">Saved.</span>}
          {dirty && (
            <Button size="sm" variant="solid" tone="neutral" disabled={busy} onClick={() => setOn(stored)}>
              Undo
            </Button>
          )}
          {dirty && (
            <Button size="sm" variant="solid" tone="ink" permission="configure" loading={busy} disabled={Boolean(effectiveProblem(effective))} onClick={save}>
              {awaiting ? "Save" : sendWord(waits)}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

type Rating = { category?: string; probability?: string; severity?: string; blocked?: boolean };
type Diagnosis = { source?: string; reproduced?: boolean; stage?: string; block_reason?: string; finish_reasons?: string[]; safety_ratings?: Rating[]; error?: string };

/** A diagnosis in one short line: "Gemini: SAFETY (harassment HIGH)"; null when the entry carries none. */
export function diagnosisLine(blocked: unknown): string | null {
  const d = (blocked && typeof blocked === "object" ? (blocked as { diagnosis?: unknown }).diagnosis : null) as Diagnosis | null;
  if (!d || typeof d !== "object") return null;
  if (d.error) return "Gemini: the reason could not be read";
  const level = (r: Rating) => (r.probability || r.severity || "").replace(/^HARM_(PROBABILITY|SEVERITY)_/, "");
  const ratings = (d.safety_ratings ?? [])
    .map((r) => `${(r.category ?? "").replace(/^HARM_CATEGORY_/, "").toLowerCase().replace(/_/g, " ")} ${level(r)}`.trim())
    .join(", ");
  const reason = d.block_reason || (d.finish_reasons ?? []).filter(Boolean).join(", ") || "no reason given";
  return `Gemini: ${d.reproduced ? "" : "not blocked again, "}${reason}${ratings ? ` (${ratings})` : ""}`;
}

/** The line under a refusal in a run's journal, when the gateway diagnosed the block; the full reason stays on the entry's data. */
export function BlockDiagnosis({ data }: { data: Record<string, unknown> | undefined }) {
  const line = diagnosisLine(data?.blocked);
  if (!line) return null;
  const error = ((data?.blocked as { diagnosis?: Diagnosis } | undefined)?.diagnosis?.error) ?? "";
  return (
    <span className="text-[11px] leading-[1.5] text-dim" title={error || undefined}>
      {line}
    </span>
  );
}
