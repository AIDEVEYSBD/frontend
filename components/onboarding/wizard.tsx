"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, Mono, Status } from "../ui";
import { Code, CopyButton } from "../code";
import { Failure } from "../pending";
import { PageHeader } from "../section";
import { useMachineOrigin, useSession } from "@/lib/use-session";
import { useModels } from "@/lib/use-models";
import { machineAddress, machineLine } from "@/lib/site";
import { isSnippetLanguage, PATHS, SNIPPETS as AGENT_SNIPPETS } from "@/lib/attached";
import { GATEWAY_PATH, SNIPPETS as APP_SNIPPETS } from "@/lib/api/l4";
import { arrival, DRAFT_STORE, emptyDraft, keptOf, MINIMUM_GRANT, problemsAt, STEP_LABEL, stepProblems, stepsOf, newCaseName, utc, type Draft, type Kept, type Kind, type StepId } from "@/components/onboarding/logic";
import { catalogueOf, planBundle, probeBundle, readPeople, readPresets, readSecondPerson, readStores, readTools, readUseCases, submit, type BundleSupport, type Submitted } from "@/lib/api/onboarding";
import { IdentityStep, LimitsStep, ModelsStep, PromptStep, ScreeningStep, ToolsStep, UseCaseStep, WhatStep, type Choices, type StepProps } from "./steps";
import { Review } from "./review";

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
 * the use cases are known (a picked use case is probed with a registered one's id) and the signed-in person is.
 */
function useChoices(owner: string, sessionLoaded: boolean, canSubmit: boolean): Choices {
  const [c, setC] = useState<Choices>({ models: null, useCases: null, tools: null, presets: null, stores: null, secondPerson: null, people: null, bundle: undefined });
  useEffect(() => {
    let live = true;
    const put = <K extends keyof Choices>(k: K) => (v: Choices[K]) => live && setC((x) => ({ ...x, [k]: v }));
    void readUseCases().then(put("useCases"));
    void readTools().then(put("tools"));
    void readPresets().then(put("presets"));
    void readStores().then(put("stores"));
    void readSecondPerson().then(put("secondPerson"));
    void readPeople().then(put("people"));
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

const FOR_SUBMITTERS = "checked only for people who may submit (configure)";
const NOT_FOR_YOU: BundleSupport = { served: false, reason: FOR_SUBMITTERS, join: FOR_SUBMITTERS, riskTier: "", access: "" };

/**
 * The unsent draft kept in this tab: read once after mounting (the server render has no storage), written on each change.
 * `asked` is the kind the link asked for (`?kind=`), applied on arrival only: the address then drops it, so a reload
 * after switching kind restores the switched draft. A kept draft of the other kind is set aside and offered back.
 */
function useKeptDraft(asked: Kind | undefined) {
  const [draft, setDraft] = useState<Draft>(() => emptyDraft(asked ?? "agent"));
  const [at, setAt] = useState(0);
  const [clientKey, setClientKey] = useState(() => `wizard-${crypto.randomUUID()}`);
  const [restored, setRestored] = useState<boolean | null>(null);
  const [aside, setAside] = useState<Kept | null>(null);
  const loaded = useRef(false);
  useEffect(() => {
    if (loaded.current) return;
    loaded.current = true;
    const { restore, aside: other } = arrival(keptOf(window.sessionStorage.getItem(DRAFT_STORE)), asked);
    if (asked) window.history.replaceState(window.history.state, "", window.location.pathname);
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
  }, [asked]);
  useEffect(() => {
    if (restored === null) return;
    const empty = at === 0 && !draft.name.trim();
    // A draft set aside stays kept until the person starts writing the new one.
    if (empty && aside) return;
    // Nothing filled in yet is nothing to keep (a spent or cancelled draft leaves no trace either).
    if (empty) window.sessionStorage.removeItem(DRAFT_STORE);
    else window.sessionStorage.setItem(DRAFT_STORE, JSON.stringify({ draft, at, clientKey }));
  }, [draft, at, clientKey, restored, aside]);
  /** Once the new draft holds something, the one set aside is replaced by it. */
  if (aside && (at > 0 || draft.name.trim())) setAside(null);
  /** Drop the kept draft and start again from `fresh` (the defaults as they stand now). */
  const forget = (fresh: Draft) => {
    window.sessionStorage.removeItem(DRAFT_STORE);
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

export function OnboardingWizard({ start }: { start?: Kind }) {
  const { session, loaded, can } = useSession();
  const router = useRouter();
  const choices = useChoices(session?.email ?? "", loaded, can("configure"));
  /** The draft, the step reached and the bundle's idempotency key (a retry, even after a reload, is a replay, never a second workload). */
  const { draft, setDraft, at, setAt, clientKey, restored, forget, aside, takeBack } = useKeptDraft(start);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  /** The service's own problems with what the steps so far hold (its dry run on "Next"), or why the check failed. */
  const [said, setSaid] = useState<string[]>([]);
  /** What the submission answered, with the draft as it was submitted (the snippet reads its language and model). */
  const [result, setResult] = useState<{ answer: Submitted; sent: Draft } | null>(null);
  const steps = useMemo(() => stepsOf(draft.kind), [draft.kind]);
  const step = steps[Math.min(at, steps.length - 1)];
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
    if (!restored && choices.tools.value?.some((t) => t.name === MINIMUM_GRANT)) setDraft((d) => (d.grants.length ? d : { ...d, grants: [MINIMUM_GRANT] }));
  }

  /** The step's own component (rendered as one, so a step may keep state of its own); the review has its own. */
  const Body = step === "review" ? null : BODY[step];
  const ctx = { models: choices.models?.value ?? null, useCases: choices.useCases?.value ?? null };
  const problems = stepProblems(step, draft, ctx);
  const blocked = steps.slice(0, -1).find((s) => stepProblems(s, draft, ctx).length > 0);

  /** A new draft with today's defaults: the signed-in owner, and the minimum grant when the deployment offers it. */
  const fresh = (): Draft => ({ ...emptyDraft(draft.kind, session?.email ?? ""), grants: choices.tools?.value?.some((t) => t.name === MINIMUM_GRANT) ? [MINIMUM_GRANT] : [] });
  /** The draft as submitted: a new use case not named takes the workload's name. */
  const final = { ...draft, useCaseName: newCaseName(draft) };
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
  const next = async () => {
    if (problems.length) return setTried(true);
    if (!choices.bundle?.served || !can("configure")) return advance();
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
    setBusy(true);
    const r = await submit(final, choices.presets?.value ?? [], clientKey, choices.useCases?.value ?? null);
    setBusy(false);
    setResult({ answer: r, sent: final });
    // Once anything is written the draft is spent: submitting it again would be refused as taken.
    if (r.created.length) forget(fresh());
  };
  const shown = [...problems, ...said];

  if (result) return <Result result={result.answer} draft={result.sent} onBack={() => setResult(null)} />;

  return (
    <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-5 px-5 py-7">
      <PageHeader title="Onboard an agent or application">
        {loaded && !can("configure") ? "You can look through the steps; submitting needs the configure permission." : "Each step is checked as you go; nothing is written until you submit."}
      </PageHeader>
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
            <h2 className="text-[15px] font-semibold">{STEP_LABEL[step]}</h2>
          </header>
          <div className="flex flex-col gap-4 px-4 py-4">
            {restored && (
              <p className="flex flex-wrap items-center gap-2 text-[12px] text-dim">
                Your unsent draft in this tab was restored.
                <Button size="sm" variant="solid" tone="err" onClick={() => forget(fresh())}>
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
            {Body ? <Body draft={draft} set={set} choices={choices} tried={tried} /> : <Review draft={final} choices={choices} me={session?.email ?? ""} clientKey={clientKey} onEdit={goTo} />}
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
              tone="err"
              onClick={() => {
                window.sessionStorage.removeItem(DRAFT_STORE);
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
              <Button size="sm" variant="solid" tone="ink" permission="configure" loading={busy} onClick={() => void send()}>
                Submit for approval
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

/** What the submission wrote: the key once, what was created, and, when it stopped part-way, where and why. */
function Result({ result: r, draft, onBack }: { result: Submitted; draft: Draft; onBack: () => void }) {
  const ok = !r.failed;
  return (
    <div className="mx-auto flex w-full max-w-[900px] flex-col gap-4 px-5 py-7">
      <PageHeader title={ok ? "Submitted for approval" : "Submission stopped"} />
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
        <section className={`flex flex-wrap items-center gap-3 rounded-md border px-3 py-2.5 ${r.keyWorksNow ? "border-ok-line bg-ok-bg" : "border-line bg-surface"}`}>
          <Status tone={r.keyWorksNow ? "ok" : "neutral"}>key</Status>
          <Mono className="break-all text-[11.5px] text-fg">{r.key}</Mono>
          <CopyButton text={r.key} />
          <span className="basis-full text-[11.5px] text-dim">
            Shown once; leaving this page loses it. {r.keyWorksNow ? "It works now." : r.kind === "agent" ? "It works once the attachment is approved." : "Its approval is pending."}
          </span>
        </section>
      )}
      {!r.key && r.keyShown && (
        <section className="flex flex-wrap items-center gap-3 rounded-md border border-line bg-surface px-3 py-2.5">
          <Status tone="neutral">key</Status>
          <span className="text-[12px] text-dim">This submission was already taken; its key was shown at {utc(r.keyShown)} and is not shown again.</span>
        </section>
      )}
      {r.key && r.workload && <Snippet kind={r.kind} id={r.workload} keyText={r.key} draft={draft} />}
      <div className="flex flex-wrap gap-2">
        {r.workload && (
          <Button size="sm" variant="solid" tone="ink" href={statusHref(r.kind, r.workload, r.bundleId)}>
            Follow the approvals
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

/** The code to paste, carrying the new workload's id and key: the SDK for an agent, the OpenAI SDK at the gateway for an application. */
function Snippet({ kind, id, keyText, draft }: { kind: Kind; id: string; keyText: string; draft: Draft }) {
  const machine = useMachineOrigin();
  const path = kind === "agent" ? PATHS.ingest : GATEWAY_PATH;
  const base = machineAddress(machine, path);
  const lang = kind === "agent" && isSnippetLanguage(draft.language) ? draft.language : "python";
  const text = kind === "agent" ? AGENT_SNIPPETS[lang]({ agent: id, key: keyText, origin: machine ?? "" }) : APP_SNIPPETS[lang]({ key: keyText, model: draft.models[0] ?? "", base: base ?? "" });
  return (
    <section className="flex flex-col overflow-hidden rounded-md border border-line">
      <div className="flex items-center gap-2 border-b border-line bg-raise/55 px-3 py-2">
        <span className="text-[12px] font-semibold">{kind === "agent" ? "Saros SDK" : "OpenAI SDK, pointed at the gateway"}</span>
        {base && <Mono className="text-[10.5px] text-faint">{base}</Mono>}
        <span className="grow" />
        {base && <CopyButton text={text} />}
      </div>
      {base ? <Code text={text} lang={lang} className="bg-raise/40" /> : <p className="px-3 py-3 text-[11.5px] text-warn">{machineLine(machine, path, "it cannot reach the platform")}</p>}
    </section>
  );
}
