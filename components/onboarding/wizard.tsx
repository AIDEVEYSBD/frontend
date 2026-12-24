"use client";

import { HiddenSecret } from "../kit/HiddenSecret";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, Mono, Status } from "../ui";
import { Code, CopyButton } from "../code";
import { EDIT_APPROVED_LINE, NOTHING_TO_RESUBMIT, problemsOf, readForEdit, resubmit, storedPreset, caseBody, type EditScope, type Resubmitted } from "./resubmit";
import { Failure } from "../pending";
import { PageHeader } from "../section";
import { useMachineOrigin, useSession } from "@/lib/use-session";
import { useModels } from "@/lib/use-models";
import { machineAddress, machineLine, privateOrigin, PRIVATE_ORIGIN_NOTE } from "@/lib/site";
import { isSnippetLanguage, PATHS, SNIPPETS as AGENT_SNIPPETS } from "@/lib/attached";
import { GATEWAY_PATH, SNIPPETS as APP_SNIPPETS } from "@/lib/api/l4";
import { arrival, DRAFT_STORE, emptyDraft, keptOf, keyLine, MINIMUM_GRANT, problemsAt, STEP_LABEL, stepsOf, finalDraft, utc, type Draft, type GateAtSupport, type Kept, type Kind, type StepId } from "@/components/onboarding/logic";
import { catalogueOf, checkAppGateAt, planBundle, probeBundle, readApplicationApproval, readDayLimit, readPresets, readStores, readTools, readUseCases, readWorkloadIssuers, submit, type BundleSupport, type Preset, type Submitted } from "@/lib/api/onboarding";
import { IdentityStep, LimitsStep, ModelsStep, PromptStep, READ_ONLY_LINE, ScreeningStep, ToolsStep, UseCaseStep, WhatStep, type Choices, type StepProps } from "./steps";
import { FOR_SUBMITTERS, Review } from "./review";
import { DrillModal } from "../drill";
import { Summary, WizardModal } from "../pick/wizard";
import { Button as KitButton } from "../kit/primitives";
import { alwaysOpen, summaryOf, withDefaults } from "../onboard/defaults";
import { QuickIdentity } from "../onboard/quick-identity";
import type { What } from "../onboard/logic";
import { Embedded } from "../shell/views";

/**
 * The wizard drawn in the Onboard modal (Apps and agents): step 1, what it is, was the Onboard wizard's own; `onBack`
 * returns there. Every step after the name and owner starts from defaults shown as one line with Change, and "Review
 * with defaults" goes straight to the review.
 */
export interface ModalMode {
  what: Exclude<What, "signin">;
  onBack: () => void;
  onClose: () => void;
  onDone: (text: string) => void;
}

/**
 * The guided onboarding of an agent or an application: one flow, a step at a time, ending in a review of every
 * approval the submission will need. Submitting writes it all; the result names what was created, shows the key once
 * and links to the status page, where the approvals are followed.
 */

const BODY: Record<Exclude<StepId, "review">, (p: StepProps) => React.ReactNode> = {
  what: WhatStep,
  identity: IdentityStep,
  usecase: UseCaseStep,
  models: ModelsStep,
  tools: ToolsStep,
  prompt: PromptStep,
  screening: ScreeningStep,
  limits: LimitsStep,
};

const statusHref = (kind: Kind, id: string, bundle: string | null) => `/onboarding/${kind}/${encodeURIComponent(id)}${bundle ? `?bundle=${encodeURIComponent(bundle)}` : ""}`;

/**
 * Everything the steps offer, each read once on its own. What the bundle takes is asked of the service's dry run once
 * per load, once the use cases are known (a picked use case is probed with a registered one's id) and the signed-in
 * person is known to hold `configure`; for anyone else there is nothing to check it for.
 */
function useChoices(owner: string, sessionLoaded: boolean, canSubmit: boolean): Choices {
  const [c, setC] = useState<Choices>({ models: null, useCases: null, tools: null, presets: null, stores: null, appApproval: null, bundle: undefined, issuers: null });
  useEffect(() => {
    let live = true;
    const put = <K extends keyof Choices>(k: K) => (v: Choices[K]) => live && setC((x) => ({ ...x, [k]: v }));
    void readUseCases().then(put("useCases"));
    void readTools().then(put("tools"));
    void readPresets().then(put("presets"));
    void readStores().then(put("stores"));
    void readApplicationApproval().then(put("appApproval"));
    void readDayLimit().then(put("dayLimit"));
    void readWorkloadIssuers().then(put("issuers"));
    return () => {
      live = false;
    };
  }, []);
  const firstCase = c.useCases ? (c.useCases.value?.[0]?.id ?? "") : null;
  useEffect(() => {
    // The dry run needs the permission to submit; for anyone else there is nothing to check it for.
    if (firstCase === null || !sessionLoaded || !canSubmit) return;
    let live = true;
    void probeBundle(owner, firstCase || null).then((b) => live && setC((x) => ({ ...x, bundle: b })));
    return () => {
      live = false;
    };
  }, [firstCase, owner, sessionLoaded, canSubmit]);
  // The catalogue comes from the shared hook every model picker reads.
  const offered = useModels();
  const models = useMemo((): Choices["models"] => (offered.error ? { value: null, error: offered.error } : offered.read ? { value: catalogueOf(offered.models), error: "" } : null), [offered.error, offered.read, offered.models]);
  return { ...c, models, ...(sessionLoaded && !canSubmit ? { bundle: NOT_FOR_YOU } : {}) };
}

const NOT_FOR_YOU: BundleSupport = { served: false, reason: FOR_SUBMITTERS, join: FOR_SUBMITTERS };

/**
 * The unsent draft kept in this tab: read once after mounting (the server render has no storage), written on each change.
 * `asked` is the kind the link asked for (`?kind=`), applied on arrival only: the address then drops it, so a reload
 * after switching kind restores the switched draft. A kept draft of the other kind is set aside and offered back.
 *
 * `editing` (an edit of a waiting record, `?edit=`) leaves the tab's kept draft alone (V2-03): the address keeps `edit=`
 * so a reload opens the edit again from the record, nothing is restored into the edit, and the edit is never written as
 * the tab's unsent new submission, so neither an unsent draft is overwritten nor a reload offers the record as a new one.
 *
 * The page keys the wizard by its edit (`wizardKey`), so leaving an edit mounts a fresh hook. Should `editing` still change
 * under one mount (W3-onboarding-V3-01), what the hook holds belongs to the other mode: it is put back to a fresh draft
 * during that render, before anything is kept, and arrival runs again for the new mode.
 */
export function useKeptDraft(asked: Kind | undefined, editing = false) {
  const [draft, setDraft] = useState<Draft>(() => emptyDraft(asked ?? "agent"));
  const [at, setAt] = useState(0);
  const [clientKey, setClientKey] = useState(() => `wizard-${crypto.randomUUID()}`);
  const [restored, setRestored] = useState<boolean | null>(null);
  const [aside, setAside] = useState<Kept | null>(null);
  const [heldFor, setHeldFor] = useState(editing);
  if (heldFor !== editing) {
    setHeldFor(editing);
    setDraft(emptyDraft(asked ?? "agent"));
    setAt(0);
    setClientKey(`wizard-${crypto.randomUUID()}`);
    setRestored(null);
    setAside(null);
  }
  /** The mode arrival last ran for (null: not yet). */
  const loaded = useRef<boolean | null>(null);
  useEffect(() => {
    if (loaded.current === editing) return;
    loaded.current = editing;
    // An edit restores nothing and leaves the address, with its edit=, as it is.
    const { restore, aside: other } = editing ? { restore: null, aside: null } : arrival(keptOf(window.sessionStorage.getItem(DRAFT_STORE)), asked);
    if (asked && !editing) window.history.replaceState(window.history.state, "", window.location.pathname);
    // Restoring is a one-time read of storage that the server render cannot do, so it happens here, once.
    /* eslint-disable react-hooks/set-state-in-effect */
    if (restore) {
      setDraft(restore.draft);
      setAt(restore.at);
      setClientKey(restore.clientKey);
    }
    setAside(other);
    setRestored(Boolean(restore));
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [asked, editing]);
  useEffect(() => {
    if (restored === null || editing) return;
    const empty = at === 0 && !draft.name.trim();
    // A draft set aside stays kept until the person starts writing the new one.
    if (empty && aside) return;
    // Nothing filled in yet is nothing to keep (a spent or cancelled draft leaves no trace either).
    if (empty) window.sessionStorage.removeItem(DRAFT_STORE);
    else window.sessionStorage.setItem(DRAFT_STORE, JSON.stringify({ draft, at, clientKey }));
  }, [draft, at, clientKey, restored, aside, editing]);
  /** Once the new draft holds something, the one set aside is replaced by it. */
  if (aside && (at > 0 || draft.name.trim())) setAside(null);
  /** Drop the kept draft and start again from `fresh` (the defaults as they stand now). */
  const forget = (fresh: Draft) => {
    if (!editing) window.sessionStorage.removeItem(DRAFT_STORE);
    setDraft(fresh);
    setAt(0);
    setClientKey(`wizard-${crypto.randomUUID()}`);
    setRestored(false);
    setAside(null);
  };
  /** Take back the draft set aside on arrival. */
  const takeBack = () => {
    if (!aside) return;
    setDraft(aside.draft);
    setAt(aside.at);
    setClientKey(aside.clientKey);
    setAside(null);
    setRestored(true);
  };
  return { draft, setDraft, at, setAt, clientKey, restored, forget, aside, takeBack };
}


/** The page's heading: the sidebar's and the breadcrumb's label (W-shell-20, W3-onboarding-08). Drawn as the literal title="Onboarding" so tests/nav.test.ts reads it from source; the names test pins the two equal. */
export const WIZARD_TITLE = "Onboarding";
/** The line under it for a person who may submit. */
export const WIZARD_LINE = "Onboard an agent or application: each step is checked as you go; nothing is written until you submit.";
/** The heading once an edit was sent: what the service did with it. A person's change is approved as it is made where one admin is enough. */
export const resubmittedTitle = (r: Pick<Resubmitted, "approval">): string => (r.approval === "approved" ? "Changed and approved" : r.approval === "rejected" ? "Still rejected" : "Resubmitted for approval");
/** What is said of the use case beside an approved workload while it waits. */
const STILL_WAITS = "Its use case still waits for approval.";
const PLACE_WAITS = "Its place in the use case still waits for approval.";
/** The line on the page once the window of a resubmission is closed. */
export function resubmittedLine(name: string, r: Resubmitted): string {
  if (r.approval === "approved") return `${name} was changed and approved.${r.useCase === "none" ? "" : ` ${STILL_WAITS}`}`;
  return r.approval === "rejected" ? `${name} is still rejected: nothing in its policy changed.` : `${name} was resubmitted for approval.`;
}
/** While editing, an application's threshold is checked by its PATCH (the bundle's dry run would refuse the existing record). */
const EDIT_GATE_AT: GateAtSupport = { taken: true, reason: "" };

export function OnboardingWizard({ start, edit, modal }: { start?: Kind; /** A waiting record to edit and resubmit after "Request changes" (RW-81). */ edit?: string; /** Drawn in the Onboard modal. */ modal?: ModalMode }) {
  const { session, loaded, can } = useSession();
  const router = useRouter();
  const canSubmit = loaded && can("configure");
  /** Until the session says otherwise every control is disabled: a person without `configure` reads the steps only. */
  const readOnly = !canSubmit;
  const choices = useChoices(session?.email ?? "", loaded, can("configure"));
  /** The draft, the step reached and the bundle's idempotency key (a retry, even after a reload, is a replay, never a second workload). */
  const { draft, setDraft, at, setAt, clientKey, restored, forget, aside, takeBack } = useKeptDraft(start, Boolean(edit));
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  /** The service's own problems with what the steps so far hold (its dry run on "Next"), or why the check failed. */
  const [said, setSaid] = useState<string[]>([]);
  /** What the submission answered, with the draft as it was submitted (the snippet reads its language and model). */
  const [result, setResult] = useState<{ answer: Submitted; sent: Draft } | null>(null);
  /** Editing a waiting record: whether its record was read into the draft, and what the resubmission answered. */
  const [editing, setEditing] = useState<{ read: boolean; error: string; done: Resubmitted | null }>({ read: false, error: "", done: null });
  /** An agent's stored softening that matches no preset, offered as its own entry while editing (`storedPreset`). */
  const [storedEntry, setStoredEntry] = useState<Preset | null>(null);
  /** What the edit may change, read with the record (`EditScope`): null until read, and for a new submission. */
  const [scope, setScope] = useState<EditScope | null>(null);
  const kept = scope?.kept ?? [];
  const steps = useMemo(() => stepsOf(draft.kind), [draft.kind]);
  // In the modal, "what it is" was step 1 of the Onboard wizard: this one starts at the name and owner.
  if (modal && at === 0 && restored !== null) setAt(1);
  const step = steps[Math.min(modal ? Math.max(at, 1) : at, steps.length - 1)];
  /** The steps opened with Change (the rest show their defaults in one line). */
  const [opened, setOpened] = useState<StepId[]>([]);
  // A step change moves focus to the new step's heading, so a keyboard user goes on from the step, not the page's top
  // (the Next or Back that was pressed is gone with the old step). Not on the first render: nothing has moved yet.
  const heading = useRef<HTMLHeadingElement>(null);
  const shownStep = useRef(step);
  useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    heading.current?.focus();
  }, [step]);
  const set = (patch: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setTried(false);
    setSaid([]);
  };

  // The owner starts as whoever signs in; the minimum grant starts checked when the deployment offers it. Each is
  // seeded once, during render, after any kept draft is restored (which it never overwrites).
  const [seeded, setSeeded] = useState({ owner: false, grant: false });
  if (restored !== null && !seeded.owner && session?.email) {
    setSeeded((s) => ({ ...s, owner: true }));
    setDraft((d) => (d.owner ? d : { ...d, owner: session.email }));
  }
  if (restored !== null && !seeded.grant && choices.tools) {
    setSeeded((s) => ({ ...s, grant: true }));
    // Not into a record being edited: its grants are what was registered, and an added one would be sent unasked.
    if (!restored && !edit && choices.tools.value?.some((t) => t.name === MINIMUM_GRANT)) setDraft((d) => (d.grants.length ? d : { ...d, grants: [MINIMUM_GRANT] }));
  }

  // The modal's defaults: once the catalogue is read, every empty default is filled (a kept draft keeps what it holds).
  const [defaulted, setDefaulted] = useState(false);
  if (modal && !edit && !defaulted && restored !== null && choices.models?.value) {
    setDefaulted(true);
    setDraft((d) => withDefaults(d, choices.models?.value ?? null));
  }

  /** The step's own component (rendered as one, so a step may keep state of its own); the review has its own. */
  const Body = step === "review" ? null : BODY[step];
  const ctx = { models: choices.models?.value ?? null, useCases: choices.useCases?.value ?? null };
  // What each step holds wrong, for a new submission or an edit (`problemsOf`: an edit asks only what it sends).
  const editScope = edit ? scope : null;
  const problems = problemsOf(step, draft, ctx, editScope);
  const blocked = steps.slice(0, -1).find((s) => problemsOf(s, draft, ctx, editScope).length > 0);
  /** Editing an approved workload whose use case was sent back: its own steps are locked, only the use case is edited. */
  const workloadLocked = Boolean(edit && scope && !scope.workloadWaiting);

  /** A new draft with today's defaults: the signed-in owner, and the minimum grant when the deployment offers it. */
  const fresh = (): Draft => ({ ...emptyDraft(draft.kind, session?.email ?? ""), grants: choices.tools?.value?.some((t) => t.name === MINIMUM_GRANT) ? [MINIMUM_GRANT] : [] });
  /** Whether the service takes an application's approval threshold, asked once per session (`checkAppGateAt`). */
  const [checkedGateAt, setAppGateAt] = useState<GateAtSupport | "checking" | undefined>(undefined);
  const appGateAt = edit ? EDIT_GATE_AT : checkedGateAt;
  /** The draft as checked and submitted: a new use case not named takes the workload's name (`finalDraft`). */
  const final = finalDraft(draft, appGateAt !== undefined && appGateAt !== "checking" && appGateAt.taken);
  // The check runs when an application's screening step first opens for someone who may submit, on the draft as it is
  // then. Its body is the effect's key, so it is asked once and its answer is never dropped by a later keystroke.
  const gateCheck = step === "screening" && draft.kind === "application" && canSubmit && choices.bundle?.served === true && appGateAt === undefined;
  const gateDraft = gateCheck ? JSON.stringify(final) : "";
  const presetList = choices.presets?.value;
  /** The presets the edit sends and, once read, the steps offer: the deployment's, plus an agent's stored softening when it is none of them. */
  const editPresets = useMemo(() => [...(choices.presets?.value ?? []), ...(storedEntry ? [storedEntry] : [])], [storedEntry, choices.presets]);
  const presetsRead = useMemo((): Choices["presets"] => (storedEntry && choices.presets?.value ? { value: editPresets, error: "" } : choices.presets), [storedEntry, choices.presets, editPresets]);
  useEffect(() => {
    if (!gateDraft) return;
    /* eslint-disable-next-line react-hooks/set-state-in-effect -- marks the one check as asked before it is sent */
    setAppGateAt("checking");
    void checkAppGateAt(JSON.parse(gateDraft) as Draft, presetList ?? [], clientKey).then(setAppGateAt);
  }, [gateDraft, presetList, clientKey]);
  const stepChoices: Choices = { ...choices, presets: presetsRead, appGateAt, kept, ...(scope ? { edit: { useCase: Boolean(scope.useCase), workloadWaiting: scope.workloadWaiting } } : {}) };
  const advance = () => {
    setTried(false);
    setSaid([]);
    setAt((i) => Math.min(i + 1, steps.length - 1));
  };
  /**
   * "Next": the step's own checks, then, when the service serves the bundle and the person may submit, its dry run
   * with what the steps so far hold (CONTRACTS section 8). A problem it names for this step or an earlier one stops
   * here; one of a later step waits for that step.
   */
  // Editing: the waiting record, read once from its register into the draft, opened at Review.
  const editRead = editing.read || Boolean(editing.error);
  const me = session?.email ?? "";
  // An agent's stored softening is matched to a preset, so its presets are read first (once, by `useChoices`).
  const presetsKnown = choices.presets !== null;
  useEffect(() => {
    if (!edit || !loaded || editRead || !presetsKnown) return;
    const kind = start ?? "agent";
    let live = true;
    readForEdit(kind, edit, me).then(
      (r) => {
        if (!live) return;
        if (!r) return setEditing((x) => ({ ...x, error: `${edit} is not in the register.` }));
        const placed = storedPreset(r.screening, presetList ?? []);
        setStoredEntry(placed.extra);
        const read = { ...r.draft, preset: placed.preset };
        setScope({ ...r.scope, base: read });
        setDraft(read);
        setAt(stepsOf(kind).indexOf("review"));
        setEditing((x) => ({ ...x, read: true }));
      },
      (e: Error) => {
        if (live) setEditing((x) => ({ ...x, error: `${edit} could not be read: ${e.message}` }));
      },
    );
    return () => {
      live = false;
    };
  }, [edit, loaded, editRead, presetsKnown, presetList, start, me, setDraft, setAt]);
  const next = async () => {
    // A person who may not submit reads the steps: there is nothing of theirs to check.
    if (readOnly) return advance();
    if (problems.length) return setTried(true);
    // An edit is checked by its PATCH on resubmit: the bundle's dry run would refuse a workload that already exists.
    if (edit || !choices.bundle?.served || !can("configure")) return advance();
    setBusy(true);
    try {
      const plan = await planBundle(final, choices.presets?.value ?? [], clientKey, step);
      const here = problemsAt(draft.kind, step, plan.problems);
      if (!here.length) return advance();
      setSaid(here.map((p) => p.error));
    } catch (e) {
      setSaid([`The service's check of this step failed: ${(e as Error).message}`]);
    } finally {
      setBusy(false);
    }
    setTried(true);
  };
  const goTo = (s: StepId) => {
    setTried(false);
    setSaid([]);
    setAt(steps.indexOf(s));
  };
  const send = async () => {
    if (blocked) return goTo(blocked);
    if (edit) {
      if (!scope) return;
      if (!scope.workloadWaiting && !(scope.useCase && caseBody(final, scope.base, scope.useCaseClasses))) {
        setSaid([NOTHING_TO_RESUBMIT]);
        return setTried(true);
      }
      setBusy(true);
      try {
        const r = await resubmit(final, editPresets, scope);
        setEditing((e) => ({ ...e, done: r }));
        forget(fresh());
      } catch (e) {
        setSaid([`The resubmission was refused: ${(e as Error).message}`]);
        setTried(true);
      } finally {
        setBusy(false);
      }
      return;
    }
    setBusy(true);
    const r = await submit(final, choices.presets?.value ?? [], clientKey);
    setBusy(false);
    setResult({ answer: r, sent: final });
    // Once anything is written the draft is spent: submitting it again would be refused as taken.
    if (r.created.length) forget(fresh());
  };
  const shown = [...problems, ...said];

  if (modal) {
    const what = modal.what;
    const close = () => {
      // Closing keeps nothing back: the tab's unsent draft stays only for an edit, which was never kept.
      if (!edit) window.sessionStorage.removeItem(DRAFT_STORE);
      modal.onClose();
    };
    if (edit && editing.done)
      return (
        <DrillModal title={resubmittedTitle(editing.done)} size="md" onClose={() => modal.onDone(resubmittedLine(scope?.base.name || edit, editing.done!))}>
          <div className="p-5">
            <Embedded.Provider value>
              <Resubmission kind={draft.kind} id={edit} done={editing.done} />
            </Embedded.Provider>
          </div>
        </DrillModal>
      );
    if (result)
      return (
        <DrillModal title={resultTitle(result.answer)} size="lg" onClose={() => modal.onDone(resultLine(result.sent.name, result.answer))}>
          <Embedded.Provider value>
            <Result result={result.answer} draft={result.sent} appApproval={choices.appApproval?.value ?? null} onBack={() => setResult(null)} />
          </Embedded.Provider>
        </DrillModal>
      );
    const index = Math.max(at, 1);
    const isReview = step === "review";
    const open = alwaysOpen(step, what) || opened.includes(step) || Boolean(edit);
    const reviewWithDefaults = () => {
      if (problems.length) return setTried(true);
      setDraft((d) => withDefaults(d, choices.models?.value ?? null));
      setTried(false);
      setSaid([]);
      setAt(steps.indexOf("review"));
    };
    return (
      <WizardModal
        title={edit ? `Edit ${edit}` : what === "agent" ? "Onboard an agent" : what === "rag" ? "Onboard a chatbot with documents" : "Onboard a chatbot"}
        steps={["What is it?", ...steps.slice(1).map((s) => STEP_LABEL[s])]}
        at={index}
        busy={busy}
        problems={tried ? shown : []}
        onClose={close}
        onBack={() => (index <= 1 ? modal.onBack() : goTo(steps[index - 1]))}
        extra={!isReview && !edit ? { label: "Review with defaults", onClick: reviewWithDefaults } : undefined}
        primary={
          isReview
            ? { label: edit ? "Resubmit for approval" : "Send for approval", onClick: () => void send(), disabled: readOnly || choices.bundle?.served !== true, title: choices.bundle && !choices.bundle.served ? choices.bundle.reason : readOnly ? READ_ONLY_LINE : undefined }
            : { label: "Next", onClick: () => void next() }
        }
      >
        {readOnly && <p className="text-[12.5px] text-dim">{READ_ONLY_LINE}</p>}
        {restored && !readOnly && !edit && (
          <p className="flex flex-wrap items-center gap-2 text-[12.5px] text-dim">
            Your unsent draft was restored.
            <KitButton variant="secondary" h={28} onClick={() => forget(withDefaults(fresh(), choices.models?.value ?? null))}>
              Start over
            </KitButton>
          </p>
        )}
        {edit && <p className="text-[12.5px] text-dim">{editing.error || (!editing.read ? `Reading ${edit}…` : workloadLocked ? `Editing the use case of ${edit}. ${EDIT_APPROVED_LINE}` : `Editing ${edit}; nothing is written until you resubmit.`)}</p>}
        {isReview ? (
          <Review draft={final} choices={stepChoices} clientKey={clientKey} onEdit={(s) => (setOpened((o) => (o.includes(s) ? o : [...o, s])), goTo(s))} canSubmit={canSubmit} editing={Boolean(edit)} />
        ) : step === "identity" && !open ? (
          <QuickIdentity draft={draft} set={set} readOnly={readOnly} onMore={() => setOpened((o) => [...o, "identity"])} />
        ) : open && Body ? (
          <Body draft={draft} set={set} choices={stepChoices} tried={tried} readOnly={readOnly || (workloadLocked && step !== "usecase")} editing={Boolean(edit)} />
        ) : (
          <Summary label={STEP_LABEL[step]} value={summaryOf(step, draft, what)} onChange={() => setOpened((o) => [...o, step])} />
        )}
      </WizardModal>
    );
  }

  if (edit && editing.done) return <Resubmission kind={draft.kind} id={edit} done={editing.done} />;
  if (result) return <Result result={result.answer} draft={result.sent} appApproval={choices.appApproval?.value ?? null} onBack={() => setResult(null)} />;

  return (
    <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-5 px-5 py-7">
      <PageHeader title="Onboarding">{readOnly ? READ_ONLY_LINE : WIZARD_LINE}</PageHeader>
      <div className="grid gap-5 lg:grid-cols-[230px_minmax(0,1fr)]">
        <nav aria-label="Steps" className="flex flex-row flex-wrap gap-1 lg:flex-col">
          {steps.map((s, i) => {
            const done = i < at;
            const current = s === step;
            return (
              <button
                key={s}
                type="button"
                onClick={() => (i <= at ? goTo(s) : undefined)}
                disabled={i > at}
                aria-current={current ? "step" : undefined}
                className={`focusable flex items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[12.5px] disabled:cursor-not-allowed ${current ? "bg-ink font-semibold text-on-ink" : done ? "bg-raise text-fg hover:brightness-[1.04]" : "bg-raise text-ghost"}`}
              >
                <span className={`grid size-5 shrink-0 place-items-center rounded-sm text-[10.5px] font-semibold ${current ? "bg-on-ink text-ink" : "bg-surface"}`}>{i + 1}</span>
                {STEP_LABEL[s]}
              </button>
            );
          })}
        </nav>
        <section className="flex min-w-0 flex-col rounded-lg border border-line bg-surface elev-1">
          <header className="border-b border-line px-4 py-3">
            <h2 ref={heading} tabIndex={-1} className="text-[15px] font-semibold outline-none">
              {STEP_LABEL[step]}
            </h2>
          </header>
          <div className="flex flex-col gap-4 px-4 py-4">
            {edit && (
              <p className="text-[12px] text-dim" data-editing>
                {editing.error || (!editing.read ? `Reading ${edit}…` : workloadLocked ? `Editing the use case of ${edit}. ${EDIT_APPROVED_LINE}` : `Editing ${edit} after changes were asked; nothing is written until you resubmit.`)}
              </p>
            )}
            {restored && !readOnly && !edit && (
              <p className="flex flex-wrap items-center gap-2 text-[12px] text-dim">
                Your unsent draft in this tab was restored.
                <Button size="sm" variant="solid" tone="neutral" onClick={() => forget(fresh())}>
                  Start over
                </Button>
              </p>
            )}
            {aside && (
              <p className="flex flex-wrap items-center gap-2 text-[12px] text-dim">
                Your unsent {aside.draft.kind} draft{aside.draft.name.trim() ? ` "${aside.draft.name.trim()}"` : ""} in this tab is kept until you start this one.
                <Button size="sm" variant="solid" tone="neutral" onClick={takeBack}>
                  Restore it
                </Button>
              </p>
            )}
            {Body ? <Body draft={draft} set={set} choices={stepChoices} tried={tried} readOnly={readOnly || (workloadLocked && step !== "usecase")} editing={Boolean(edit)} /> : <Review draft={final} choices={stepChoices} clientKey={clientKey} onEdit={goTo} canSubmit={canSubmit} editing={Boolean(edit)} />}
            {tried && shown.length > 0 && (
              <ul className="list-disc rounded-md border border-err/40 bg-surface py-2 pr-3 pl-7 text-[12px] leading-[1.55] text-err" role="alert">
                {shown.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            )}
          </div>
          <footer className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-3">
            <Button
              size="sm"
              variant="solid"
              tone="neutral"
              onClick={() => {
                // An edit was never kept, so cancelling it leaves the tab's unsent draft where it is.
                if (!edit) window.sessionStorage.removeItem(DRAFT_STORE);
                router.push("/workloads");
              }}
            >
              Cancel
            </Button>
            <span className="grow" />
            {at > 0 && (
              <Button size="sm" variant="solid" tone="neutral" onClick={() => goTo(steps[at - 1])} disabled={busy}>
                Back
              </Button>
            )}
            {step === "review" ? (
              <Button
                size="sm"
                variant="solid"
                tone="ink"
                permission="configure"
                loading={busy}
                disabled={readOnly || choices.bundle?.served !== true}
                title={choices.bundle && !choices.bundle.served ? choices.bundle.reason : undefined}
                onClick={() => void send()}
              >
                {edit ? <>Resubmit for approval</> : <>Submit for approval</>}
              </Button>
            ) : (
              <Button size="sm" variant="solid" tone="ink" loading={busy} onClick={() => void next()}>
                Next
              </Button>
            )}
          </footer>
        </section>
      </div>
    </div>
  );
}

/** What a resubmission wrote: the workload's new digest, and its use case sent again or why it was refused. Said in the body: a window has its own title and draws no page header. */
export function Resubmission({ kind, id, done }: { kind: Kind; id: string; done: Resubmitted }) {
  const approved = done.approval === "approved";
  return (
    <div className="mx-auto flex w-full max-w-[900px] flex-col gap-4 px-5 py-7">
      <PageHeader title={resubmittedTitle(done)} />
      <p className="text-[12.5px] text-dim">
        {done.digest === null ? (
          "The workload is approved and stays as it is."
        ) : done.approval === "rejected" ? (
          "Nothing in its policy changed, so the rejection stands."
        ) : (
          <>
            The approval {approved ? "is for" : "now binds to"} <Mono className="text-[12px]">{done.digest || "the new digest"}</Mono>.
          </>
        )}
        {done.useCase === "resubmitted" ? " Its use case was sent for approval again." : approved && done.useCase === "unchanged" ? ` ${STILL_WAITS}` : ""}
      </p>
      {done.useCaseError && <Failure what="The use case was not resubmitted" message={done.useCaseError} />}
      <span>
        <Button size="sm" variant="solid" tone="ink" href={statusHref(kind, id, null)}>
          {approved && done.useCase === "none" ? "See its approval" : "Follow the approvals"}
        </Button>
      </span>
    </div>
  );
}

/** Whether the key shown works now: approved as made, or an application under `application_approval=record`. Unknown is not "works". */
export const keyWorks = (r: Pick<Submitted, "approvedNow" | "kind">, appApproval: "record" | "enforce" | null): boolean => r.approvedNow || (r.kind === "application" && appApproval === "record");

/** The result's title, in its window and on its page: it follows the app's own approval. A use case that still waits is said apart. */
export const resultTitle = (r: Pick<Submitted, "failed" | "approvedNow">): string => (r.failed ? "Submission stopped" : r.approvedNow ? "Added and approved" : "Sent for approval");
/** The line on the page once the result's window is closed. */
export const resultLine = (name: string, r: Pick<Submitted, "failed" | "approvedNow" | "useCaseWaits">): string =>
  r.failed ? `${name} was not sent: ${r.failed.message}` : r.approvedNow ? `${name} was added and approved.${r.useCaseWaits ? ` ${r.useCaseWaits === "place" ? PLACE_WAITS : STILL_WAITS}` : ""}` : `${name} was sent for approval.`;

/** What the submission wrote: the key once, what was created, and, when it stopped part-way, where and why. */
function Result({ result: r, draft, appApproval, onBack }: { result: Submitted; draft: Draft; appApproval: "record" | "enforce" | null; onBack: () => void }) {
  const works = keyWorks(r, appApproval);
  return (
    <div className="mx-auto flex w-full max-w-[900px] flex-col gap-4 px-5 py-7">
      <PageHeader title={resultTitle(r)} />
      {r.approvedNow && r.useCaseWaits && <p className="text-[12.5px] text-dim">{r.useCaseWaits === "place" ? PLACE_WAITS : STILL_WAITS}</p>}
      {r.failed && <Failure what={`Stopped at "${r.failed.what}"`} message={r.failed.message} />}
      <section className="flex flex-col rounded-md border border-line bg-surface">
        <header className="border-b border-line bg-raise/55 px-3 py-1.5 text-[12px] font-semibold">{r.created.length ? "Created" : "Nothing was created"}</header>
        {r.created.map((c) => (
          <div key={`${c.what}:${c.id}`} className="flex flex-wrap items-center gap-3 border-b border-line px-3 py-2 last:border-0">
            <Status tone="neutral">{c.what}</Status>
            <Mono className="text-[11.5px]">{c.id}</Mono>
          </div>
        ))}
      </section>
      {r.key && (
        <section className={`flex flex-wrap items-center gap-3 rounded-md border px-3 py-2.5 ${works ? "border-ok-line bg-ok-bg" : "border-line bg-surface"}`}>
          <Status tone={works ? "ok" : "neutral"}>key</Status>
          <HiddenSecret value={r.key} label="the key" />
          <CopyButton text={r.key} />
          <span className="basis-full text-[11.5px] text-dim">
            Shown once; leaving this page loses it. {keyLine(r.kind, r.approvedNow, appApproval)}
          </span>
        </section>
      )}
      {!r.key && r.keyShown && (
        <section className="flex flex-wrap items-center gap-3 rounded-md border border-line bg-surface px-3 py-2.5">
          <Status tone="neutral">key</Status>
          <span className="text-[12px] text-dim">This submission was already taken; its key was shown at {utc(r.keyShown)} and is not shown again.</span>
        </section>
      )}
      {r.key && r.workload && <Snippet kind={r.kind} id={r.workload} draft={draft} />}
      <div className="flex flex-wrap gap-2">
        {r.workload && (
          <Button size="sm" variant="solid" tone="ink" href={statusHref(r.kind, r.workload, r.bundleId)}>
            {r.approvedNow && !r.useCaseWaits ? "See its approval" : "Follow the approvals"}
          </Button>
        )}
        {!r.workload && (
          <Button size="sm" variant="solid" tone="neutral" onClick={onBack}>
            Back to the review
          </Button>
        )}
        <Link href="/workloads" className="focusable self-center text-[12px] text-dim hover:underline">
          Workloads
        </Link>
      </div>
    </div>
  );
}

/** The snippet wraps its long lines (trailing comments included), so it reads at 1440 px without scrolling sideways. */
export const SNIPPET_CLASS = "bg-raise/40 whitespace-pre-wrap [overflow-wrap:anywhere]";

/** The code to paste, carrying the new workload's id. The key is shown above, once, and never repeated here: the SDK for an agent, the OpenAI SDK at the gateway for an application. */
function Snippet({ kind, id, draft }: { kind: Kind; id: string; draft: Draft }) {
  const machine = useMachineOrigin();
  const path = kind === "agent" ? PATHS.ingest : GATEWAY_PATH;
  const base = machineAddress(machine, path);
  const lang = kind === "agent" && isSnippetLanguage(draft.language) ? draft.language : "python";
  const text = kind === "agent" ? AGENT_SNIPPETS[lang]({ agent: id, key: "", origin: machine ?? "" }) : APP_SNIPPETS[lang]({ key: "", model: draft.models[0] ?? "", base: base ?? "" });
  return (
    <section className="flex flex-col overflow-hidden rounded-md border border-line">
      <div className="flex items-center gap-2 border-b border-line bg-raise/55 px-3 py-2">
        <span className="text-[12px] font-semibold">{kind === "agent" ? "Saros SDK" : "OpenAI SDK, pointed at the gateway"}</span>
        {base && <Mono className="text-[10.5px] text-faint">{base}</Mono>}
        <span className="grow" />
        {base && <CopyButton text={text} />}
      </div>
      {base && privateOrigin(machine) && <p className="border-b border-line px-3 py-2 text-[11.5px] text-warn">This address is {PRIVATE_ORIGIN_NOTE}.</p>}
      {base ? <Code text={text} lang={lang} className={SNIPPET_CLASS} /> : <p className="px-3 py-3 text-[11.5px] text-warn">{machineLine(machine, path, "it cannot reach the platform")}</p>}
    </section>
  );
}
