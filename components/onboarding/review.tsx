"use client";

import { MODE_LABEL } from "@/lib/api/security-ui";
import { useEffect, useState, type ReactNode } from "react";
import { Button, Mono, Status } from "../ui";
import { Failure } from "../pending";
import { tierLabel } from "../use-cases-dialog";
import { agentId, NEW_USE_CASE, perRunLimits, RUN_ACTIONS, scopesOf, STEP_LABEL, type Draft, type StepId } from "@/components/onboarding/logic";
import { NotServed, planBundle, type Plan } from "@/lib/api/onboarding";
import { defaultDayLimit, type Choices } from "./steps";
import { EDIT_KEPT_LINE, EDIT_USE_CASE_LINE, EDIT_USE_CASE_SENT_LINE, KEPT_LINE } from "./resubmit";

/**
 * The review: what will be submitted, a step at a time with a way back to each, and every approval the submission will
 * need with who can give it, exactly as the service's own dry run names them. The console never computes that list
 * itself: when the dry run cannot be asked (the person may not submit, the bundle is not served, or the check failed),
 * one line says why instead.
 */

function Row({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-0.5 py-1">
      <span className="w-[170px] shrink-0 text-[11.5px] text-faint">{k}</span>
      <span className="min-w-0 grow text-[12.5px] break-words text-fg">{children}</span>
    </div>
  );
}

function Block({ step, onEdit, children, readOnly }: { step: StepId; onEdit: (s: StepId) => void; children: ReactNode; readOnly: boolean }) {
  return (
    <section className="flex flex-col rounded-md border border-line bg-surface">
      <header className="flex items-center gap-2 border-b border-line bg-raise/55 px-3 py-1.5">
        <span className="text-[12px] font-semibold">{STEP_LABEL[step]}</span>
        <span className="grow" />
        <Button size="sm" variant="solid" tone="neutral" onClick={() => onEdit(step)} disabled={readOnly}>
          Edit
        </Button>
      </header>
      <div className="px-3 py-1.5">{children}</div>
    </section>
  );
}

const none = <span className="text-faint">None</span>;

/**
 * The bundle's dry run of the whole draft, asked once each time the review opens (the draft cannot change while it is
 * shown: every edit goes back to its step). Undefined while asked; the plan; a string saying why it could not be asked;
 * null when the service does not serve the bundle.
 */
function usePlan(d: Draft, choices: Choices, clientKey: string, canSubmit: boolean, editing = false): Plan | string | null | undefined {
  const [plan, setPlan] = useState<Plan | string | null | undefined>(undefined);
  // An edit is not a new bundle: its dry run would refuse the existing id, so none is asked.
  const served = choices.bundle?.served === true && !editing;
  const key = JSON.stringify(d);
  useEffect(() => {
    if (!canSubmit || !served || !choices.presets) return;
    let live = true;
    planBundle(JSON.parse(key) as Draft, choices.presets.value ?? [], clientKey)
      .then((p) => live && setPlan(p))
      .catch((e: Error) => live && setPlan(e instanceof NotServed ? null : e.message));
    return () => {
      live = false;
    };
  }, [served, key, choices.presets, clientKey, canSubmit]);
  if (!canSubmit) return FOR_SUBMITTERS;
  if (editing) return EDIT_PLAN;
  if (choices.bundle && !choices.bundle.served) return choices.bundle.reason;
  return plan;
}

/** The identity block while editing: what the record holds and the edit cannot change, with the one line for the rest. */
function EditedIdentity({ d }: { d: Draft }) {
  return (
    <>
      <Row k="Kind">{kindWord(d)}</Row>
      <Row k="Name">{d.name}</Row>
      <Row k="Id">
        <Mono className="text-[11.5px]">{d.id}</Mono>
      </Row>
      <p className="py-1 text-[11.5px] text-faint">{EDIT_KEPT_LINE}</p>
    </>
  );
}

/** What Review says while editing a waiting record: the approvals stay as they were, bound to the new digest. */
export const EDIT_PLAN = "Resubmitting changes the waiting record; its approvers then approve the new digest.";

/** An agent's per-run caps in one line. */
export function runLine(d: Draft): string {
  const r = perRunLimits(d);
  if (!r) return "no cap";
  const caps = [r.steps ? `${r.steps} steps` : "", r.duration_s ? `${r.duration_s} s` : "", r.cost_usd ? `$${r.cost_usd}` : ""].filter(Boolean).join(", ");
  return `${caps}; at a cap: ${(RUN_ACTIONS.find((a) => a.value === r.action)?.label ?? r.action).toLowerCase()}`;
}

/**
 * The authorization application a workload's access is decided under: the platform's own (`authz.decide.authorize(who,
 * "saros", ...)`). Access is shown, not asked (RW-81): it is granted in IAM once the workload is approved.
 */
export const ACCESS_APP = "saros";
export const ACCESS_LINE = "Who may use it is granted under Identity and access once it is approved.";

/** Its kind in the words Apps and agents lists it under. */
const kindWord = (d: Draft): string => (d.kind === "agent" ? "Agent" : d.stores.length ? "Chatbot with documents" : "Chatbot");

/** What Review says to a person who may not submit, in place of an approvals list it could not have checked. */
export const FOR_SUBMITTERS = "The approvals this will need are checked by the service's dry run, which only people who may submit (configure) can ask.";

export function Review({ draft: d, choices, clientKey, onEdit, canSubmit, editing = false }: { draft: Draft; choices: Choices; clientKey: string; onEdit: (s: StepId) => void; canSubmit: boolean; editing?: boolean }) {
  const plan = usePlan(d, choices, clientKey, canSubmit, editing);
  const readOnly = !canSubmit;
  const useCase = d.useCase === NEW_USE_CASE ? null : choices.useCases?.value?.find((u) => u.id === d.useCase);
  const preset = choices.presets?.value?.find((p) => p.name === d.preset);
  // Nothing typed: the number the service fills in is the one in force, so it is the one said here.
  const filled = defaultDayLimit(choices);
  const filledIn = filled === null ? null : `$${filled} a day, filled in by default`;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[12px] text-dim" data-access>{ACCESS_LINE}</p>
      <Block step="identity" onEdit={onEdit} readOnly={readOnly}>
        {editing ? (
          <EditedIdentity d={d} />
        ) : (
          <>
        <Row k="Kind">{kindWord(d)}</Row>
        <Row k="Name">{d.name}</Row>
        <Row k="Id">{d.kind === "agent" ? <Mono className="text-[11.5px]">{agentId(d)}</Mono> : <span className="text-faint">Assigned when it is sent</span>}</Row>
        <Row k="Owner">{d.owner}</Row>
        {d.kind === "agent" && <Row k="Team">{d.team.trim() || none}</Row>}
        <Row k="Scopes">{scopesOf(d.scopes).length ? scopesOf(d.scopes).join(", ") : <span className="text-faint">None: only access that applies everywhere</span>}</Row>
        <Row k="Risk tier">{d.riskTier === "unset" ? <span className="text-faint">Not set</span> : d.riskTier}</Row>
        <Row k="Environments">{d.environments.length ? d.environments.join(", ") : <span className="text-faint">Any environment</span>}</Row>
        <Row k="Worker identities">{d.issuers.length ? d.issuers.map((x) => `${x.label ? `${x.label} (${x.subject})` : x.subject} from ${x.issuer || "no issuer"}, ${x.environment || "any environment"}`).join("; ") : none}</Row>
        {d.kind === "agent" && <Row k="Connects through">{d.connect === "sdk" ? `SDK (${d.language})` : "Gateway and broker"} · {d.framework || "framework not chosen"}</Row>}
          </>
        )}
      </Block>
      <Block step="usecase" onEdit={onEdit} readOnly={readOnly}>
        {editing && choices.edit?.useCase ? (
          <>
            <Row k="Use case">{`${d.useCaseName.trim()} (waiting for approval)`}</Row>
            <Row k="Data-class ceiling">{d.ceiling}</Row>
            <Row k="Autonomy">{d.autonomy ? tierLabel(d.autonomy) : "Not set"}</Row>
            <Row k="Gates">{d.gates.length ? d.gates.map((g) => g.name).join(", ") : none}</Row>
            <p className="py-1 text-[11.5px] text-faint">{EDIT_USE_CASE_SENT_LINE}</p>
          </>
        ) : editing ? (
          <>
            <Row k="Data-class ceiling">{d.ceiling}</Row>
            <p className="py-1 text-[11.5px] text-faint">{EDIT_USE_CASE_LINE}</p>
          </>
        ) : (
          <>
        <Row k="Use case">{useCase ? `${useCase.name} (existing)` : `${d.useCaseName} (new)`}</Row>
        <Row k="Data-class ceiling">{d.ceiling}</Row>
        <Row k="Autonomy">{d.autonomy ? tierLabel(d.autonomy) : "Not set"}</Row>
        {!useCase && <Row k="Gates">{d.gates.length ? d.gates.map((g) => g.name).join(", ") : none}</Row>}
          </>
        )}
      </Block>
      <Block step="models" onEdit={onEdit} readOnly={readOnly}>
        {choices.kept?.includes("models") ? (
          <Row k="Models">{`any model offered; default ${d.models[0] || "the deployment's"}`}</Row>
        ) : (
          <Row k="Models">{d.models.length ? d.models.map((m, i) => (i === 0 && !choices.kept?.includes("model") ? `${m} (default)` : m)).join(", ") : none}</Row>
        )}
        {d.kind === "agent" && <Row k="Fallbacks">{d.fallbacks.length ? d.fallbacks.join(", ") : none}</Row>}
      </Block>
      {d.kind === "agent" ? (
        <Block step="tools" onEdit={onEdit} readOnly={readOnly}>
          <Row k="Grants">{d.grants.length ? d.grants.join(", ") : none}</Row>
          <Row k="A person approves at">{choices.kept?.includes("gate_at") ? KEPT_LINE.gate_at : d.gateAt || "Never"}</Row>
        </Block>
      ) : (
        <Block step="prompt" onEdit={onEdit} readOnly={readOnly}>
          {d.stores.length ? <Row k="Knowledge stores">{d.stores.join(", ")}</Row> : <Row k="System prompt">{d.systemPrompt.trim() ? `${d.systemPrompt.trim().length.toLocaleString("en-GB")} characters` : none}</Row>}
        </Block>
      )}
      <Block step="screening" onEdit={onEdit} readOnly={readOnly}>
        <Row k="Preset">{preset ? preset.label : "Standard"}</Row>
        <Row k="Content and risk rules">{d.screeningMode ? `Asks for ${MODE_LABEL[d.screeningMode]}; the approver chooses` : "The approver chooses"}</Row>
        {d.kind === "application" && <Row k="A person approves at">{d.gateAt || none}</Row>}
      </Block>
      <Block step="limits" onEdit={onEdit} readOnly={readOnly}>
        <Row k="Requests a minute">{d.rpm || "No limit"}</Row>
        {d.kind === "agent" ? (
          <>
            <Row k="Tokens a day">{d.tokensPerDay || "No limit"}</Row>
            <Row k="Dollars a day">{d.costPerDay ? `$${d.costPerDay}` : (filledIn ?? "No limit")}</Row>
            <Row k="Each run">{runLine(d)}</Row>
          </>
        ) : (
          <Row k="Budget">{d.budget ? `$${d.budget} a ${d.budgetPeriod}` : (filledIn ?? none)}</Row>
        )}
      </Block>

      {plan && typeof plan === "object" ? (
        <PlanApprovals plan={plan} />
      ) : (
        <section className="flex flex-col rounded-md border border-line bg-surface">
          <header className="border-b border-line bg-raise/55 px-3 py-1.5 text-[12px] font-semibold">Approvals this will need</header>
          {plan === undefined && <p className="px-3 py-2 text-[12px] text-faint">Asking the service&apos;s dry run…</p>}
          {plan === null && <p className="px-3 py-2 text-[12px] text-dim">Submitting is not available on this service yet: it does not serve the onboarding bundle.</p>}
          {typeof plan === "string" && (plan === FOR_SUBMITTERS || plan === EDIT_PLAN ? <p className="px-3 py-2 text-[12px] text-dim">{plan}</p> : <Failure inline className="px-3 py-2" what="The service's check of this submission failed" message={plan} />)}
        </section>
      )}
      {d.useCase !== NEW_USE_CASE && choices.bundle?.join && <Failure inline what="Joining an existing use case" message={choices.bundle.join} />}
    </div>
  );
}

/** A dry-run step as a sentence: capitalised, the long policy digest left to the hover (the header names the bundle's). */
const stepWords = (what: string): string => {
  const t = what.replace(/ at its policy digest sha256:[0-9a-f]+/i, "");
  return t ? t[0].toUpperCase() + t.slice(1) : what;
};

/** The approvals as the service's dry run names them, with who can give each and anything it would refuse. */
export function PlanApprovals({ plan }: { plan: Plan }) {
  return (
    <section className="flex flex-col rounded-md border border-line bg-surface">
      <header className="flex items-center gap-2 border-b border-line bg-raise/55 px-3 py-1.5 text-[12px] font-semibold">
        Approvals this will need
        <span className="grow" />
        {plan.digest && (
          <span className="text-[10.5px] font-normal text-faint">
            bundle <Mono className="text-[10.5px]">{plan.digest.slice(0, 19)}…</Mono>
          </span>
        )}
      </header>
      {plan.problems.map((p) => (
        <p key={`${p.field}:${p.error}`} className="px-3 pt-2 text-[12px] text-err" role="alert">
          {p.field ? `${p.field}: ` : ""}
          {p.error}
        </p>
      ))}
      <ul className="flex flex-col divide-y divide-line">
        {plan.steps.map((s) => (
          <li key={s.step} className="flex flex-col gap-0.5 px-3 py-2">
            <span className="flex flex-wrap items-center gap-2" title={`${s.what} (needs the ${s.permission} permission)`}>
              <Status tone="warn">Needed</Status>
              <span className="text-[12.5px] font-medium text-fg">{stepWords(s.what)}</span>
              {!s.second_person && <span className="text-[11px] text-faint">the proposer may give it</span>}
            </span>
            {s.eligible && <span className={`text-[11.5px] ${s.eligible.length ? "text-dim" : "text-err"}`}>{s.eligible.length ? `Can give it: ${s.eligible.join(", ")}` : s.blocked_by || "Nobody can give it yet."}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}
