"use client";

import { useEffect, useMemo, useState } from "react";
import { listScreeningControls, screeningOf, type ScreeningAction, type ScreeningControls } from "@/lib/api/connections";
import { setAttachedPolicy, type AttachedPatch } from "@/lib/api/l2";
import { proposePolicyChange, type PolicyChange } from "@/lib/api/l9";
import { effectiveAt, effectiveProblem, proposedLine } from "@/lib/policy";
import type { AttachedRow } from "@/lib/attached";
import { MODE_LABEL, MODE_SAYS, MODE_HIDDEN_FROM_REVIEW, OUTSIDE_BLOCKS_LINE, SCREENING_MODES, modeNotApplied, modeOf, reviewShowsMode, securityPath, type ScreeningMode } from "@/lib/api/security-ui";
import { detectorState, detectorsOf, effectiveFlags, policyFor, setControl, setDetector, type Detector, type Injection } from "@/lib/screening-detectors";
import { ruleModeOf } from "@/lib/rule-mode";
import { useResource } from "@/components/shell/resource";
import { Button } from "./ui";
import { Failure } from "./pending";
import { ChangeLink, ProposalNote } from "./policy";
import { AlertRuleOverrides } from "./security/alert-rule-overrides";
import { ChildSafetyLine, ScreeningDown } from "./screening-state";

/**
 * An attached agent's screening: its mode and, in enforce mode, which detectors flag instead of block.
 *
 * Enforce: a detector that fires blocks the call, unless the policy flags it. Monitor: every detection is recorded and
 * flagged, child safety still blocks (guard/enforcement.py). The mode is the workload register's (GET
 * /api/workloads/register/{id}, `screening_mode`); a service that states none offers no monitor mode, and an agent still
 * carrying the legacy `screening_off` is shown as such, with the one change allowed, turning screening back on.
 *
 * The detectors are the service's controls (`GET /api/attached/screening-controls`) grouped by detector
 * (lib/screening-detectors.ts): one row and one toggle per detector, set at every place it applies, "Mixed" with the
 * places listed when the policy sets it differently by place. The policy's `injection` alias is folded into the rows:
 * they show what the policy means, and a save writes the smallest `screening` and `injection` change that means it.
 *
 * Before the attachment is approved the profile saves at once (`PATCH /api/attached`, and whoever saves it cannot
 * approve the agent); after, a change is a reviewed policy change (`POST /api/policy/changes`), like grants and limits.
 */

const PRESET = "security_testing";

/** What a reviewed screening change carries: the profile, its injection alias and the legacy switch together, the mode on its own. */
export type ScreeningChanges = Pick<AttachedPatch, "screening" | "screening_off" | "injection"> & { screening_mode?: ScreeningMode };

/**
 * File a reviewed screening change for an approved agent. The profile part (with the injection alias and the legacy
 * switch) is one proposal, so a reviewer never approves half of what a detector means; the mode is a proposal of its
 * own, so a reviewer always sees the mode in the diff of the change they approve, and a mode the reviewer's diff does
 * not show is a failure, never "proposed". `onFiled` is called once per proposal filed, so the caller drops that part
 * from its draft at once: a retry after the mode failed cannot file the profile again.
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
      if (made.state === "failed") throw new Error(made.error || "the service could not apply it");
      if (!reviewShowsMode(made)) throw new Error(`${MODE_HIDDEN_FROM_REVIEW} (${made.id})`);
      last = made;
      onFiled(made, "mode");
    } catch (e) {
      throw new Error(filed ? `The profile change was proposed as ${filed}; the mode change was not: ${(e as Error).message}` : (e as Error).message);
    }
  }
  return last;
}

/** What each mode does, in the one short line shown under the switch. */
export const MODE_LINE: Record<ScreeningMode, string> = {
  enforce: `${MODE_SAYS.enforce} A detector set to flag below only flags.`,
  monitor: MODE_SAYS.monitor,
};

/** Two or three choices side by side; the chosen one is filled, never greyed. */
export function Choice<T extends string>({ label, value, options, onChange, disabled = false }: {
  label: string;
  /** null: none chosen (a mixed detector). */
  value: T | null;
  options: { value: T; label: string; tone?: "warn" }[];
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  return (
    <span role="radiogroup" aria-label={label} className="inline-flex shrink-0 gap-px rounded-md border border-line-strong bg-line-strong p-px">
      {options.map((o) => {
        const on = value === o.value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={disabled}
            onClick={() => onChange(o.value)}
            className={`focusable min-w-[64px] cursor-pointer rounded-[5px] px-3 py-1 text-[12px] font-medium ${
              on ? (o.tone === "warn" ? "bg-warn text-on-solid" : "bg-ink text-on-ink") : "bg-surface text-fg hover:bg-raise"
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </span>
  );
}

const ACTIONS: { value: ScreeningAction; label: string; tone?: "warn" }[] = [
  { value: "block", label: "Block" },
  { value: "flag", label: "Flag", tone: "warn" },
];

/** One detector: its toggle sets it at every place; a mixed one says so and lists its places, each with its own toggle. */
export function DetectorRow({ d, flags, onFlags, open, onOpen }: { d: Detector; flags: string[]; onFlags: (f: string[]) => void; open: boolean; onOpen: (open: boolean) => void }) {
  const state = detectorState(d, flags);
  const keys = d.places.map((p) => p.control).join("\n");
  return (
    <div data-detector={d.hit} className="flex flex-col border-t border-line first:border-t-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
        <span className="min-w-0 grow basis-[14rem] text-[12.5px] text-fg" title={keys}>
          {d.label}
        </span>
        {state === "mixed" && <span className="rounded-sm border border-warn-line bg-warn-bg px-1.5 py-px text-[11px] font-medium text-warn">Mixed</span>}
        {(state === "mixed" || open) && (
          <button type="button" aria-expanded={open} onClick={() => onOpen(!open)} className="focusable rounded-sm text-[11.5px] text-fg underline decoration-line-strong underline-offset-2 hover:decoration-fg">
            {open ? "Hide places" : "By place"}
          </button>
        )}
        <Choice label={d.label} value={state === "mixed" ? null : state} options={ACTIONS} onChange={(a) => onFlags(setDetector(flags, d, a))} />
      </div>
      {open && (
        <div className="flex flex-col border-t border-line bg-raise/40">
          {d.places.map((p) => (
            <div key={p.control} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5 pr-3 pl-6">
              <span className="flex min-w-0 grow basis-[12rem] flex-col">
                <span className="text-[12px] text-fg">{p.place.replace(/^on /, "On ")}</span>
                <span className="font-mono text-[10px] break-all text-faint">{p.control}</span>
              </span>
              <Choice label={`${d.label}, ${p.place}`} value={flags.includes(p.control) ? "flag" : "block"} options={ACTIONS} onChange={(a) => onFlags(setControl(flags, p.control, a))} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** The detector rows, in enforce mode only: in monitor every detection is flagged, so there is nothing to set per detector. */
export function DetectorList({ mode, off, state, detectors, flags, onFlags, opened, onOpen }: {
  mode: ScreeningMode | null;
  /** The legacy `screening_off`: no screener is asked. */
  off: boolean;
  /** Whether the service's list was read (a failure is said above, by the section). */
  state: "reading" | "read" | "failed";
  detectors: Detector[];
  flags: string[];
  onFlags: (f: string[]) => void;
  opened: Record<string, boolean>;
  onOpen: (hit: string, open: boolean) => void;
}) {
  if (mode === "monitor" || off || state === "failed") return null;
  if (state === "reading") return <span className="px-3 text-[11.5px] text-faint">Reading the detectors&hellip;</span>;
  if (!detectors.length) return <span className="px-3 text-[11.5px] text-dim">The service lists no detector that can be set to flag.</span>;
  return (
    <div className="mx-3 flex flex-col rounded-sm border border-line" data-detectors>
      {detectors.map((d) => (
        <DetectorRow key={d.hit} d={d} flags={flags} onFlags={onFlags} open={Boolean(opened[d.hit])} onOpen={(o) => onOpen(d.hit, o)} />
      ))}
    </div>
  );
}

export function ScreeningProfile({ agent, awaiting, onSaved, onDirty }: {
  agent: AttachedRow;
  /** Not yet approved: saves at once. */
  awaiting: boolean;
  onSaved: () => void | Promise<void>;
  /** Told whether the section holds changes not yet saved, so the editor around it can say so beside its own Save. */
  onDirty?: (dirty: boolean) => void;
}) {
  const storedScreening = useMemo(() => screeningOf((agent as AttachedRow & { screening?: unknown }).screening), [agent]);
  const storedInjection: Injection = agent.injection === "flag" ? "flag" : "block";
  /** What the policy flags now, its injection alias included: what the rows start from. */
  const stored = useMemo(() => effectiveFlags(storedScreening, storedInjection), [storedScreening, storedInjection]);
  const storedOff = agent.screening_off === true;
  const registered = useResource<{ screening_mode?: unknown; enforcement?: unknown }>(securityPath("registerOne", { params: { id: agent.id } }));
  const rule = registered.status === "ready" ? ruleModeOf(registered.data) : null;
  const storedMode = registered.status !== "ready" ? null : rule ? rule.mode : modeOf(registered.data?.screening_mode);
  /** The service states a mode, or states that nobody chose one: either way it can be chosen here. */
  const stated = Boolean(rule || storedMode);
  /** The mode as edited; null follows the stored policy. */
  const [modeDraft, setModeDraft] = useState<ScreeningMode | null>(null);
  const mode = modeDraft ?? storedMode;
  const [list, setList] = useState<ScreeningControls | null>(null);
  const [unread, setUnread] = useState("");
  /** The controls flagged, as edited; null follows the stored policy. */
  const [flagsDraft, setFlagsDraft] = useState<string[] | null>(null);
  const flags = flagsDraft ?? stored;
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  /** Turning the legacy switch back off (screening on again), on a service that states no mode; null leaves it. */
  const [offDraft, setOffDraft] = useState<false | null>(null);
  const off = offDraft ?? storedOff;
  const [reason, setReason] = useState("");
  const [effective, setEffective] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [proposed, setProposed] = useState<PolicyChange | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let live = true;
    listScreeningControls()
      .then((d) => live && (setList(d), setUnread("")))
      .catch((e) => live && setUnread((e as Error).message));
    return () => {
      live = false;
    };
  }, []);

  const detectors = useMemo(() => detectorsOf((list?.controls ?? []).filter((c) => c.softenable)), [list]);
  // Listed, never softened (the service refuses a profile that names them): child safety, as the service marks it.
  const locked = useMemo(() => detectorsOf((list?.controls ?? []).filter((c) => !c.softenable)), [list]);
  const preset = list?.presets.find((p) => p.name === PRESET) ?? null;
  const profile = policyFor(flags, { screening: storedScreening, injection: storedInjection });
  const profileDirty = Object.keys(profile).length > 0;
  const offDirty = off !== storedOff;
  const modeDirty = mode !== storedMode;
  const dirty = profileDirty || offDirty || modeDirty;
  useEffect(() => { onDirty?.(dirty); }, [dirty, onDirty]);
  const undo = () => {
    setFlagsDraft(null);
    setOffDraft(null);
    setModeDraft(null);
  };
  const setFlags = (f: string[]) => {
    setSaved(false);
    setFlagsDraft(f);
  };

  const save = async () => {
    setBusy(true);
    setError("");
    setSaved(false);
    // Only what changed is sent.
    const changes: ScreeningChanges = { ...profile };
    if (offDirty) changes.screening_off = off;
    if (modeDirty && mode) changes.screening_mode = mode;
    try {
      if (awaiting) {
        await setAttachedPolicy({ id: agent.id, ...changes } as AttachedPatch);
        // The switch shows what the service holds from now on, so a change that did not take cannot look saved.
        const notApplied = changes.screening_mode ? await modeNotApplied(agent.id, changes.screening_mode) : "";
        undo();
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
            setFlagsDraft(null);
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

  const changedDetectors = detectors.filter((d) => detectorState(d, flags) !== detectorState(d, stored)).length;

  return (
    <section aria-label="Screening" className="flex flex-col gap-2 rounded-sm border border-line">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line bg-raise/55 px-3 py-2">
        <span className="text-[12.5px] font-semibold text-fg">Screening</span>
        {stated && (
          <Choice
            label="Content and risk rules"
            value={mode}
            disabled={busy}
            options={SCREENING_MODES.map((m) => ({ value: m, label: MODE_LABEL[m] }))}
            onChange={(m) => (setSaved(false), setModeDraft(m === storedMode ? null : m))}
          />
        )}
        <span className="grow" />
        {mode !== "monitor" && !off && preset && (
          <Button
            size="sm"
            variant="solid"
            tone="neutral"
            permission="configure"
            title={`Flag ${preset.flags.length} control${preset.flags.length === 1 ? "" : "s"}; every other detector blocks`}
            onClick={() => setFlags([...preset.flags].sort())}
          >
            Security testing (SAST/DAST)
          </Button>
        )}
      </div>
      {mode && <span className="px-3 text-[11.5px] text-dim" data-mode-line>{MODE_LINE[mode]}</span>}
      {!mode && rule && <span className="px-3 text-[11.5px] text-warn">{rule.line || "Not chosen yet"}</span>}
      {registered.status === "error" && registered.error && (
        <div className="px-3">
          <Failure inline what="The screening mode could not be read" message={registered.error.text} />
        </div>
      )}
      {registered.status !== "loading" && registered.status !== "error" && !stated && !storedOff && <span className="px-3 text-[11.5px] text-dim">This service has no monitor mode yet: a detector that fires blocks, unless set to flag.</span>}
      {!stated && storedOff && (
        <span className="flex flex-wrap items-center gap-2 px-3 text-[11.5px] text-err">
          {off ? "screening_off is set: this service asks no screener for this agent, so nothing is detected or alerted on." : "Screening goes back on when this is saved."}
          {off && (
            <Button size="sm" variant="solid" tone="ink" permission="configure" disabled={busy} onClick={() => (setSaved(false), setOffDraft(false))}>
              Turn screening back on
            </Button>
          )}
        </span>
      )}
      {unread && (
        <div className="px-3">
          <Failure inline what="The screening controls could not be read" message={unread} />
        </div>
      )}
      {mode === "monitor" && profileDirty && (
        <span className="px-3 text-[11.5px] text-warn">
          {changedDetectors || "Some"} detector change{changedDetectors === 1 ? "" : "s"} made in Enforce will be saved too.{" "}
          <button type="button" className="focusable rounded-sm underline underline-offset-2" onClick={() => setFlagsDraft(null)}>
            Drop them
          </button>
        </span>
      )}
      <ScreeningDown mode={mode} child={false} className="px-3" />
      <DetectorList mode={mode} off={off} state={list ? "read" : unread ? "failed" : "reading"} detectors={detectors} flags={flags} onFlags={setFlags} opened={opened} onOpen={(hit, o) => setOpened((x) => ({ ...x, [hit]: o }))} />
      {!off && (
        <span className="px-3 text-[11.5px] text-dim" data-child-safety title={locked.flatMap((d) => d.places.map((p) => p.control)).join("\n") || undefined}>
          <ChildSafetyLine />
        </span>
      )}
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
      {(dirty || saved) && (
        <div className="flex flex-wrap items-center justify-end gap-2 px-3 pb-2.5">
          {saved && <span className="text-[11px] text-ok">Saved.</span>}
          {dirty && (
            <>
              <Button size="sm" variant="solid" tone="neutral" disabled={busy} onClick={undo}>
                Undo
              </Button>
              <Button size="sm" variant="solid" tone="ink" permission="configure" loading={busy} disabled={Boolean(effectiveProblem(effective))} title={effectiveProblem(effective) || undefined} onClick={save}>
                {awaiting ? "Save screening" : "Propose screening for review"}
              </Button>
            </>
          )}
        </div>
      )}
    </section>
  );
}
