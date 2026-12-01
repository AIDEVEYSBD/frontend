"use client";

import { useEffect, useMemo, useState } from "react";
import { listScreeningControls, screeningOf, type Screening, type ScreeningAction, type ScreeningControls } from "@/lib/api/connections";
import { setAttachedPolicy, type AttachedPatch } from "@/lib/api/l2";
import { proposePolicyChange, type PolicyChange } from "@/lib/api/l9";
import { effectiveAt, effectiveProblem, proposedLine } from "@/lib/policy";
import type { AttachedRow } from "@/lib/attached";
import { Button } from "./ui";
import { Switch } from "./forms";
import { Failure } from "./pending";
import { ChangeLink, ProposalNote } from "./policy";

/**
 * An attached agent's screening profile: which named screening controls its
 * policy turns from block into flag (recorded on the run and passed), or
 * `screening_off`, which asks no screener for it at all (each call recorded as
 * `screening.off`). The controls, and which may be softened, are the service's
 * list (`GET /api/attached/screening-controls`); only child safety is never
 * softened.
 *
 * Before the attachment is approved the profile saves at once
 * (`PATCH /api/attached`, and whoever saves it cannot approve the agent);
 * after, a change is a reviewed policy change (`POST /api/policy/changes`),
 * like grants and limits.
 */

const PRESET = "security_testing";

/** Only what differs from block is kept: the policy names the controls it softens. */
const flagsOnly = (s: Screening): Screening => Object.fromEntries(Object.entries(s).filter(([, a]) => a === "flag").sort(([a], [b]) => a.localeCompare(b))) as Screening;
const same = (a: Screening, b: Screening) => JSON.stringify(flagsOnly(a)) === JSON.stringify(flagsOnly(b));

export function ScreeningProfile({ agent, awaiting, onSaved }: { agent: AttachedRow; /** Not yet approved: saves at once. */ awaiting: boolean; onSaved: () => void | Promise<void> }) {
  const stored = useMemo(() => screeningOf((agent as AttachedRow & { screening?: unknown }).screening), [agent]);
  const storedOff = agent.screening_off === true;
  const [list, setList] = useState<ScreeningControls | null>(null);
  const [unread, setUnread] = useState("");
  const [draft, setDraft] = useState<Screening>(stored);
  /** The switch as edited; null follows the stored policy. */
  const [offDraft, setOffDraft] = useState<boolean | null>(null);
  const off = offDraft ?? storedOff;
  const [reason, setReason] = useState("");
  const [effective, setEffective] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [proposed, setProposed] = useState<PolicyChange | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => setDraft(stored), [stored]);
  useEffect(() => {
    let live = true;
    listScreeningControls()
      .then((d) => live && (setList(d), setUnread("")))
      .catch((e) => live && setUnread((e as Error).message));
    return () => {
      live = false;
    };
  }, []);

  const softenable = (list?.controls ?? []).filter((c) => c.softenable);
  // Listed, never softened (the service refuses a profile that names them): child safety, as the service marks it.
  const locked = (list?.controls ?? []).filter((c) => !c.softenable);
  const preset = list?.presets.find((p) => p.name === PRESET) ?? null;
  const profileDirty = !same(draft, stored);
  const offDirty = off !== storedOff;
  const dirty = profileDirty || offDirty;
  const undo = () => {
    setDraft(stored);
    setOffDraft(null);
  };
  const set = (control: string, a: ScreeningAction) => {
    setSaved(false);
    setDraft((d) => ({ ...d, [control]: a }));
  };

  const save = async () => {
    setBusy(true);
    setError("");
    setSaved(false);
    // Only what changed is sent.
    const changes: Pick<AttachedPatch, "screening" | "screening_off"> = {};
    if (profileDirty) changes.screening = flagsOnly(draft);
    if (offDirty) changes.screening_off = off;
    try {
      if (awaiting) {
        await setAttachedPolicy({ id: agent.id, ...changes } as AttachedPatch);
        await onSaved();
        setSaved(true);
      } else {
        if (!reason.trim()) throw new Error("A change to screening goes to review: say why.");
        setProposed(await proposePolicyChange({ target: { kind: "attached", id: agent.id }, proposed: changes, effective_at: effectiveAt(effective), reason: reason.trim() }));
        // Proposed is not applied: the profile shows the policy as it stands, read again in case it applied at once.
        undo();
        setReason("");
        setEffective("");
        await onSaved();
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Screening" className="flex flex-col gap-2 rounded-sm border border-line">
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-raise/55 px-3 py-2">
        <span className="text-[12px] font-semibold text-fg">Screening</span>
        <span className="grow" />
        <Switch label="Screening off" checked={off} onChange={(v) => (setSaved(false), setOffDraft(v === storedOff ? null : v))} disabled={busy} />
        <Button
          size="sm"
          variant="solid"
          tone="warn"
          permission="configure"
          disabled={!preset}
          title={preset ? `Flag ${preset.flags.length} control${preset.flags.length === 1 ? "" : "s"}; the rest block` : list ? "The service names no security_testing preset" : undefined}
          onClick={() => {
            if (!preset) return;
            setSaved(false);
            setDraft(Object.fromEntries(preset.flags.map((c) => [c, "flag"])) as Screening);
          }}
        >
          Security testing (SAST/DAST)
        </Button>
      </div>
      {unread && (
        <div className="px-3">
          <Failure inline what="The screening controls could not be read" message={unread} />
        </div>
      )}
      {off && <span className="px-3 text-[11px] text-warn">No screener is asked for this agent; every call is recorded as screening off.</span>}
      {!list && !unread && <span className="px-3 text-[11.5px] text-faint">Reading the screening controls&hellip;</span>}
      {list && softenable.length === 0 && <span className="px-3 text-[11.5px] text-dim">The service lists no control that can be softened.</span>}
      {softenable.length > 0 && (
        <div className={`flex flex-col ${off ? "opacity-50" : ""}`}>
          {softenable.map((c) => {
            const a = draft[c.control] ?? "block";
            return (
              <div key={c.control} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line px-3 py-1.5 first:border-t-0">
                <span className="flex min-w-0 grow basis-[12rem] flex-col">
                  <span className="text-[12px] text-fg">{c.label}</span>
                  <span className="font-mono text-[10px] break-all text-faint">
                    {c.control.startsWith(`${c.where}:`) || !c.where ? c.control : `${c.where} · ${c.control}`}
                  </span>
                </span>
                <span role="radiogroup" aria-label={c.label} className="inline-flex shrink-0 gap-px rounded-md border border-line bg-raise p-px">
                  {(["block", "flag"] as ScreeningAction[]).map((v) => (
                    <button
                      key={v}
                      type="button"
                      role="radio"
                      aria-checked={a === v}
                      onClick={() => set(c.control, v)}
                      className={`focusable cursor-pointer rounded-sm px-2.5 py-0.5 text-[11.5px] font-medium ${a === v ? (v === "flag" ? "bg-warn text-on-solid" : "bg-ink text-on-ink") : "bg-surface text-dim hover:text-fg"}`}
                    >
                      {v}
                    </button>
                  ))}
                </span>
              </div>
            );
          })}
        </div>
      )}
      {locked.length > 0 && (
        <div className={`flex flex-col ${off ? "opacity-50" : ""}`}>
          {locked.map((c) => (
        <div key={c.control} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line bg-raise/40 px-3 py-1.5">
          <span className="flex min-w-0 grow basis-[12rem] flex-col">
            <span className="text-[12px] text-dim">{c.label}</span>
            <span className="font-mono text-[10px] break-all text-faint">{c.control}</span>
          </span>
          <span className="shrink-0 rounded-sm bg-ink px-2 py-0.5 text-[11px] font-medium text-on-ink">always block</span>
        </div>
          ))}
        </div>
      )}
      {agent.injection === "flag" && !off && <span className="border-t border-line px-3 pt-2 text-[11px] text-warn">The injection filter is on record and continue, so prompt injection is flagged whatever this says.</span>}
      {!off && <span className="border-t border-line px-3 pt-2 text-[11px] text-faint">Child safety always blocks.</span>}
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
      <div className="flex flex-wrap items-center justify-end gap-2 px-3 pb-2.5">
        {saved && <span className="text-[11px] text-ok">Saved.</span>}
        {dirty && (
          <Button size="sm" variant="solid" tone="err" disabled={busy} onClick={undo}>
            Undo
          </Button>
        )}
        <Button size="sm" variant="solid" tone="ink" permission="configure" loading={busy} disabled={!dirty || Boolean(effectiveProblem(effective))} onClick={save}>
          {awaiting ? "Save screening" : "Propose screening for review"}
        </Button>
      </div>
    </section>
  );
}
