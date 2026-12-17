"use client";

import { useEffect, useMemo, useState } from "react";
import { listScreeningControls, screeningOf, type Screening, type ScreeningAction, type ScreeningControls } from "@/lib/api/connections";
import { setAttachedPolicy, type AttachedPatch } from "@/lib/api/l2";
import { proposePolicyChange, type PolicyChange } from "@/lib/api/l9";
import { effectiveAt, effectiveProblem, proposedLine } from "@/lib/policy";
import type { AttachedRow } from "@/lib/attached";
import { soon } from "@/lib/soon";
import { Button } from "./ui";
import { MODE_LABEL, MONITOR_RULE, MODE_HIDDEN_FROM_REVIEW, OUTSIDE_BLOCKS_LINE, SCREENING_MODES, modeNotApplied, modeOf, reviewShowsMode, securityPath, type ScreeningMode } from "@/lib/api/security-ui";
import { useResource } from "@/components/shell/resource";
import { Failure } from "./pending";
import { ChangeLink, ProposalNote } from "./policy";
import { AlertRuleOverrides } from "./security/alert-rule-overrides";

/**
 * An attached agent's screening: its mode (enforce, or monitor: blocks are applied as flags while every verdict is
 * still screened, recorded and alerted on) and its profile, the named screening controls its policy turns from block
 * into flag. The controls, and which may be softened, are the service's list (`GET /api/attached/screening-controls`);
 * only child safety is never softened.
 *
 * The mode is the workload register's (GET /api/workloads/register/{id}, `screening_mode`, resolved by the service).
 * A service that does not serve the register, or states no mode, does not offer monitoring mode: no mode switch is
 * shown, and an agent still carrying the legacy `screening_off` (which on such a service asks no screener at all) is
 * shown as such, with the one change allowed, turning screening back on.
 *
 * Below them, the agent's alert rules and its overrides (security/alert-rule-overrides.tsx), each changed in a modal.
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

/** What a reviewed screening change carries: the profile and the legacy switch together, the mode on its own. */
export type ScreeningChanges = Pick<AttachedPatch, "screening" | "screening_off"> & { screening_mode?: ScreeningMode };

/**
 * File a reviewed screening change for an approved agent. The profile part (and the legacy switch) is one proposal;
 * the mode is a proposal of its own, so a reviewer always sees the mode in the diff of the change they approve, and a
 * mode the reviewer's diff does not show is a failure, never "proposed". `onFiled` is called once per proposal filed,
 * so the caller drops that part from its draft at once: a retry after the mode failed cannot file the profile again.
 * Returns the last proposal filed; throws naming what was filed when the mode was not.
 */
export async function proposeScreening(
  base: { target: { kind: "attached"; id: string }; effective_at: string | null; reason: string },
  changes: ScreeningChanges,
  propose: (body: Parameters<typeof proposePolicyChange>[0]) => Promise<PolicyChange>,
  onFiled: (made: PolicyChange, part: "profile" | "mode") => void,
): Promise<PolicyChange | null> {
  const { screening_mode: askedMode, ...rest } = changes;
  let last: PolicyChange | null = null;
  let filed = "";
  if (Object.keys(rest).length) {
    last = await propose({ ...base, proposed: rest });
    filed = last.id;
    onFiled(last, "profile");
  }
  if (askedMode) {
    try {
      const made = await propose({ ...base, proposed: { screening_mode: askedMode } });
      if (!reviewShowsMode(made)) throw new Error(`${MODE_HIDDEN_FROM_REVIEW} (${made.id})`);
      last = made;
      onFiled(made, "mode");
    } catch (e) {
      throw new Error(filed ? `The profile change was proposed as ${filed}; the mode change was not: ${(e as Error).message}` : (e as Error).message);
    }
  }
  return last;
}

export function ScreeningProfile({ agent, awaiting, onSaved }: { agent: AttachedRow; /** Not yet approved: saves at once. */ awaiting: boolean; onSaved: () => void | Promise<void> }) {
  const stored = useMemo(() => screeningOf((agent as AttachedRow & { screening?: unknown }).screening), [agent]);
  const storedOff = agent.screening_off === true;
  const registered = useResource<{ screening_mode?: unknown }>(securityPath("registerOne", { params: { id: agent.id } }));
  const storedMode = registered.status === "ready" ? modeOf(registered.data?.screening_mode) : null;
  /** The mode as edited; null follows the stored policy. */
  const [modeDraft, setModeDraft] = useState<ScreeningMode | null>(null);
  const mode = modeDraft ?? storedMode;
  const [list, setList] = useState<ScreeningControls | null>(null);
  const [unread, setUnread] = useState("");
  const [draft, setDraft] = useState<Screening>(stored);
  /** Turning the legacy switch back off (screening on again), on a service that states no mode; null leaves it. */
  const [offDraft, setOffDraft] = useState<false | null>(null);
  const off = offDraft ?? storedOff;
  const [reason, setReason] = useState("");
  const [effective, setEffective] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [proposed, setProposed] = useState<PolicyChange | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => soon(() => setDraft(stored)), [stored]);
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
  const modeDirty = mode !== storedMode;
  const dirty = profileDirty || offDirty || modeDirty;
  const undo = () => {
    setDraft(stored);
    setOffDraft(null);
    setModeDraft(null);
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
    const changes: ScreeningChanges = {};
    if (profileDirty) changes.screening = flagsOnly(draft);
    if (offDirty) changes.screening_off = off;
    if (modeDirty && mode) changes.screening_mode = mode;
    try {
      if (awaiting) {
        await setAttachedPolicy({ id: agent.id, ...changes } as AttachedPatch);
        // The switch shows what the service holds from now on, so a change that did not take cannot look saved.
        const notApplied = changes.screening_mode ? await modeNotApplied(agent.id, changes.screening_mode) : "";
        setModeDraft(null);
        registered.reload();
        await onSaved();
        if (notApplied) throw new Error(notApplied);
        setSaved(true);
      } else {
        if (!reason.trim()) throw new Error("A change to screening goes to review: say why.");
        const base = { target: { kind: "attached" as const, id: agent.id }, effective_at: effectiveAt(effective), reason: reason.trim() };
        await proposeScreening(base, changes, proposePolicyChange, (made, part) => {
          setProposed(made);
          // Filed: the profile part leaves the draft, so a retry of the mode cannot file it a second time.
          if (part === "profile") {
            setDraft(stored);
            setOffDraft(null);
          }
        });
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
        {storedMode && (
          <span role="radiogroup" aria-label="Screening mode" className="inline-flex shrink-0 gap-px rounded-md border border-line bg-raise p-px">
            {SCREENING_MODES.map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={mode === m}
                disabled={busy}
                onClick={() => (setSaved(false), setModeDraft(m === storedMode ? null : m))}
                className={`focusable cursor-pointer rounded-sm px-2.5 py-0.5 text-[11.5px] font-medium ${mode === m ? (m === "monitor" ? "bg-queue text-on-solid" : "bg-ink text-on-ink") : "bg-surface text-dim hover:text-fg"}`}
              >
                {MODE_LABEL[m]}
              </button>
            ))}
          </span>
        )}
        <span className="grow" />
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
      {storedMode && <span className="px-3 text-[11px] text-faint">{MONITOR_RULE}</span>}
      {registered.status === "error" && registered.error && (
        <div className="px-3">
          <Failure inline what="The screening mode could not be read" message={registered.error.text} />
        </div>
      )}
      {registered.status !== "loading" && registered.status !== "error" && !storedMode && !storedOff && <span className="px-3 text-[11px] text-faint">Monitoring mode is not available on this service yet: every block refuses the call.</span>}
      {!storedMode && storedOff && (
        <span className="flex flex-wrap items-center gap-2 px-3 text-[11px] text-err">
          {off ? "screening_off is set: this service asks no screener for this agent, so nothing is detected or alerted on." : "Screening goes back on when this is saved."}
          {off && (
            <Button size="sm" variant="solid" tone="ink" permission="configure" disabled={busy} onClick={() => (setSaved(false), setOffDraft(false))}>
              Turn screening back on
            </Button>
          )}
        </span>
      )}
      {mode === "monitor" && <span className="px-3 text-[11px] text-dim">In monitor mode every block below is already applied as a flag.</span>}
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
      <span className="px-3 text-[11px] text-faint" data-outside-blocks>
        {OUTSIDE_BLOCKS_LINE}
      </span>
      <AlertRuleOverrides workload={agent.id} />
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
          <Button size="sm" variant="solid" tone="neutral" disabled={busy} onClick={undo}>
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
