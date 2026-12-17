"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "./ui";
import { GatesEditor } from "./onboarding/gates";
import { gateProblems, gatesBody, type GateDraft } from "@/components/onboarding/logic";
import { Field, Input } from "./forms";
import { Pick, PickMany } from "./select";
import { NotConnectedNote } from "./pending";
import { BASELINE } from "@/lib/baseline-policies";
import { TIERS } from "@/lib/api/l9";
import { DATA_CLASSES, ask, type DataClass, type Door, type UseCase, type UseCaseRegistration } from "@/lib/api/pending";

/**
 * Registering a use case: who owns it, the data classes it handles, how much
 * it may do on its own, the workload it uses, and the gates where a run of it
 * waits for a person. A gate that nobody answers in time escalates or stops
 * the run; it never proceeds, so the form offers no such choice.
 *
 * The autonomy level is one of the platform's own tiers (lib/api/l9.ts
 * TIERS), named as the baseline policy names them.
 */

/* The tiers with the names and meanings the baseline policy "Autonomy tiers" gives them. */
const TIER_SETTINGS = BASELINE.find((p) => p.name === "Autonomy tiers")?.settings ?? [];
export const TIER_CHOICES: { value: string; label: string; means: string }[] = TIERS.map((t) => {
  const s = TIER_SETTINGS.find((x) => x.name.startsWith(`${t} `));
  return { value: t, label: s?.name ?? t, means: s?.value ?? "" };
});
/** A tier as the platform names it: `L3 Conditional`. A value that is not a tier is shown as it came. */
export const tierLabel = (tier: string): string => TIER_CHOICES.find((t) => t.value === tier)?.label ?? tier;

export function RegisterDialog({ workloads, onDone, onClose }: { workloads: { value: string; label: string }[]; onDone: (registered: UseCase | null, name: string) => void; onClose: () => void }) {
  const [name, setName] = useState("");
  const [owner, setOwner] = useState("");
  const [classes, setClasses] = useState<DataClass[]>([]);
  const [autonomy, setAutonomy] = useState("");
  const [workload, setWorkload] = useState("");
  const [gates, setGates] = useState<GateDraft[]>([]);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [waits, setWaits] = useState<Door | null>(null);
  const [error, setError] = useState("");

  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  const locked = useRef(busy);
  useEffect(() => {
    close.current = onClose;
    locked.current = busy;
  }, [onClose, busy]);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLElement>("input")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      if (!locked.current) close.current();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      before?.focus?.();
    };
  }, []);

  const tier = TIER_CHOICES.find((t) => t.value === autonomy);

  const ready = Boolean(name.trim() && owner.trim() && classes.length && autonomy && workload) && gates.every((g, i) => gateProblems(g, i).length === 0);
  const need = (missing: boolean, text: string) => (tried && missing ? text : undefined);

  const register = async () => {
    setTried(true);
    if (!ready || busy) return;
    const body: UseCaseRegistration = {
      name: name.trim(),
      owner: owner.trim(),
      data_classes: DATA_CLASSES.filter((c) => classes.includes(c)),
      autonomy,
      workload,
      gates: gatesBody(gates),
    };
    setBusy(true);
    setWaits(null);
    setError("");
    const a = await ask<UseCase>("useCaseRegister", { body });
    setBusy(false);
    if (a.state === "pending") return setWaits(a.door);
    if (a.state === "error") return setError(a.message);
    onDone(a.data && typeof a.data === "object" && typeof a.data.id === "string" ? a.data : null, body.name);
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-canvas/70 p-2 sm:p-4" onClick={busy ? undefined : onClose}>
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="af-use-case-title"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[calc(100dvh-1rem)] w-full max-w-[680px] flex-col sm:max-h-[92dvh] overflow-hidden rounded-xl border border-line bg-surface elev-3 af-pop"
      >
        <div className="flex shrink-0 flex-col gap-1 border-b border-line px-4 py-3.5 sm:px-5">
          <h3 id="af-use-case-title" className="text-[16px] font-semibold tracking-tight">
            Register a use case
          </h3>
          <p className="text-[12.5px] leading-[1.5] text-dim">Registered as a draft; runs wait until a second person approves.</p>
        </div>

        <div className="flex min-h-0 grow flex-col gap-4 overflow-y-auto px-4 py-4 sm:px-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name" error={need(!name.trim(), "The use case needs a name.")}>
              <Input value={name} onChange={setName} disabled={busy} autoComplete="off" />
            </Field>
            <Field label="Owner" error={need(!owner.trim(), "Name the person who answers for it.")} hint={tried && !owner.trim() ? undefined : "The email or name of the person who answers for it."}>
              <Input value={owner} onChange={setOwner} disabled={busy} autoComplete="off" />
            </Field>
            <Field label="Data classes handled" error={need(classes.length === 0, "Choose every data class it handles.")}>
              <PickMany size="md" aria-label="Data classes handled" values={classes} onChange={setClasses} options={DATA_CLASSES.map((c) => ({ value: c, label: c }))} placeholder="Choose data classes" disabled={busy} />
            </Field>
            <Field label="Workload it uses" error={need(!workload, "Choose the workload it uses.")}>
              <Pick size="md" aria-label="Workload it uses" value={workload} onChange={setWorkload} options={[{ value: "", label: "Choose a workload" }, ...workloads]} disabled={busy} invalid={tried && !workload} />
            </Field>
            <div className="sm:col-span-2">
              <Field label="Autonomy level" error={need(!autonomy, "Choose an autonomy level.")} hint={tried && !autonomy ? undefined : tier ? `${tier.label}: checked at each production deploy.` : "How much a run may do without a person."}>
                <Pick size="md" aria-label="Autonomy level" value={autonomy} onChange={setAutonomy} options={[{ value: "", label: "Choose a level" }, ...TIER_CHOICES.map((t) => ({ value: t.value, label: t.label }))]} disabled={busy} invalid={tried && !autonomy} />
              </Field>
            </div>
          </div>

          <GatesEditor gates={gates} onChange={setGates} disabled={busy} showErrors={tried} />
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-line px-4 py-3 sm:px-5">
          {/* On a phone the note takes its own line, so the two buttons share one; with nothing to say it takes no room. */}
          <span className="min-w-0 grow basis-[40%] text-[11.5px] empty:hidden max-sm:basis-full leading-[1.5] text-faint">
            {waits ? <NotConnectedNote door={waits} /> : error ? <span className="text-err">The use case was not registered: {error}</span> : tried && !ready ? <span className="text-err">Some fields above still need an answer.</span> : null}
          </span>
          <Button variant="solid" tone="neutral" size="sm" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="solid" tone="ink" size="sm" permission="configure" onClick={() => void register()} loading={busy}>
            Register use case
          </Button>
        </div>
      </div>
    </div>
  );
}
