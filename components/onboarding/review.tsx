"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Button, Mono, Status } from "../ui";
import { Failure } from "../pending";
import { tierLabel } from "../use-cases-dialog";
import { agentId, approvalsNeeded, eligible, NEW_USE_CASE, scopesOf, STEP_LABEL, type Draft, type StepId } from "@/components/onboarding/logic";
import { NotServed, planBundle, type Plan } from "@/lib/api/onboarding";
import { offLine, type Choices } from "./steps";

/**
 * The review: what will be submitted, a step at a time with a way back to each, and every approval the submission
 * will need with who can give it, read from the people this service has seen and the permissions they hold.
 */

function Row({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-0.5 py-1">
      <span className="w-[170px] shrink-0 text-[11.5px] text-faint">{k}</span>
      <span className="min-w-0 grow text-[12.5px] break-words text-fg">{children}</span>
    </div>
  );
}

function Block({ step, onEdit, children }: { step: StepId; onEdit: (s: StepId) => void; children: ReactNode }) {
  return (
    <section className="flex flex-col rounded-md border border-line bg-surface">
      <header className="flex items-center gap-2 border-b border-line bg-raise/55 px-3 py-1.5">
        <span className="text-[12px] font-semibold">{STEP_LABEL[step]}</span>
        <span className="grow" />
        <Button size="sm" variant="solid" tone="neutral" onClick={() => onEdit(step)}>
          Edit
        </Button>
      </header>
      <div className="px-3 py-1.5">{children}</div>
    </section>
  );
}

const none = <span className="text-faint">none</span>;

/** The bundle's dry run, when the service serves the bundle: undefined while asked, else the plan or why it failed. */
function usePlan(d: Draft, choices: Choices, clientKey: string): Plan | string | null | undefined {
  const [plan, setPlan] = useState<Plan | string | null | undefined>(undefined);
  const served = choices.bundle?.served === true;
  const key = JSON.stringify(d);
  useEffect(() => {
    if (!served || !choices.presets) return;
    let live = true;
    planBundle(JSON.parse(key) as Draft, choices.presets.value ?? [], clientKey)
      .then((p) => live && setPlan(p))
      .catch((e: Error) => live && setPlan(e instanceof NotServed ? null : e.message));
    return () => {
      live = false;
    };
  }, [served, key, choices.presets, clientKey]);
  return served ? plan : null;
}

export function Review({ draft: d, choices, me, clientKey, onEdit }: { draft: Draft; choices: Choices; me: string; clientKey: string; onEdit: (s: StepId) => void }) {
  const plan = usePlan(d, choices, clientKey);
  const second = choices.secondPerson?.value ?? null;
  const needs = approvalsNeeded(d, second);
  const useCase = d.useCase === NEW_USE_CASE ? null : choices.useCases?.value?.find((u) => u.id === d.useCase);
  const preset = choices.presets?.value?.find((p) => p.name === d.preset);
  return (
    <div className="flex flex-col gap-3">
      <Block step="identity" onEdit={onEdit}>
        <Row k="Kind">{d.kind === "agent" ? "Runs and tools (agent)" : d.stores.length ? "Chat application (RAG)" : "Chat application"}</Row>
        <Row k="Name">{d.name}</Row>
        <Row k="Id">{d.kind === "agent" ? <Mono className="text-[11.5px]">{agentId(d)}</Mono> : <span className="text-faint">given by the service</span>}</Row>
        <Row k="Owner">{d.owner}</Row>
        {d.kind === "agent" && <Row k="Team">{d.team.trim() || none}</Row>}
        <Row k="Scopes">{scopesOf(d.scopes).length ? scopesOf(d.scopes).join(", ") : <span className="text-faint">none: global grants only</span>}</Row>
        {d.kind === "agent" && <Row k="Connects through">{d.connect === "sdk" ? `SDK (${d.language})` : "Gateway and broker"} · {d.framework}</Row>}
      </Block>
      <Block step="usecase" onEdit={onEdit}>
        <Row k="Use case">{useCase ? `${useCase.name} (existing)` : `${d.useCaseName} (new)`}</Row>
        <Row k="Data-class ceiling">{d.ceiling}</Row>
        <Row k="Autonomy">{d.autonomy ? tierLabel(d.autonomy) : none}</Row>
        {!useCase && <Row k="Gates">{d.gates.length ? d.gates.map((g) => g.name).join(", ") : none}</Row>}
      </Block>
      <Block step="models" onEdit={onEdit}>
        <Row k="Models">{d.models.length ? d.models.map((m, i) => (i === 0 ? `${m} (default)` : m)).join(", ") : none}</Row>
        {d.kind === "agent" && <Row k="Fallbacks">{d.fallbacks.length ? d.fallbacks.join(", ") : none}</Row>}
      </Block>
      {d.kind === "agent" ? (
        <Block step="tools" onEdit={onEdit}>
          <Row k="Grants">{d.grants.length ? d.grants.join(", ") : none}</Row>
          <Row k="A person approves at">{d.gateAt || "never"}</Row>
        </Block>
      ) : (
        <Block step="prompt" onEdit={onEdit}>
          {d.stores.length ? <Row k="Knowledge stores">{d.stores.join(", ")}</Row> : <Row k="System prompt">{d.systemPrompt.trim() ? `${d.systemPrompt.trim().length.toLocaleString("en-GB")} characters` : none}</Row>}
        </Block>
      )}
      <Block step="screening" onEdit={onEdit}>
        <Row k="Preset">{preset ? preset.label : "Standard"}</Row>
        <Row k="Mode">{d.screeningMode === "monitor" ? "Monitor (detection, logging and alerts stay on)" : "Enforce"}</Row>
      </Block>
      <Block step="limits" onEdit={onEdit}>
        <Row k="Requests a minute">{d.rpm || "no limit"}</Row>
        {d.kind === "agent" ? (
          <>
            <Row k="Tokens a day">{d.tokensPerDay || "no limit"}</Row>
            <Row k="Dollars a day">{d.costPerDay ? `$${d.costPerDay}` : "no limit"}</Row>
          </>
        ) : (
          <Row k="Budget">{d.budget ? `$${d.budget} a ${d.budgetPeriod}` : "none"}</Row>
        )}
      </Block>

      {choices.bundle?.access && (
        <p className="text-[11.5px] text-faint" title={choices.bundle.access}>
          Access for the workload&apos;s own users: {offLine(choices.bundle, choices.bundle.access)}.
        </p>
      )}
      {plan && typeof plan === "object" ? (
        <PlanApprovals plan={plan} />
      ) : (
      <section className="flex flex-col rounded-md border border-line bg-surface">
        <header className="border-b border-line bg-raise/55 px-3 py-1.5 text-[12px] font-semibold">Approvals this will need</header>
        {typeof plan === "string" && <Failure inline className="px-3 pt-2" what="The service's check of this submission failed" message={plan} />}
        {d.useCase !== NEW_USE_CASE && choices.bundle?.join && <Failure inline className="px-3 pt-2" what="Joining an existing use case" message={choices.bundle.join} />}
        {choices.secondPerson?.error && <Failure inline className="px-3 pt-2" what="Whether a second person must approve could not be read" message={choices.secondPerson.error} />}
        {choices.people?.error && <Failure inline className="px-3 pt-2" what="Who holds each permission could not be read" message={choices.people.error} />}
        <ul className="flex flex-col divide-y divide-line">
          {needs.map((n) => {
            const people = choices.people?.value ? eligible(choices.people.value, n.permission, me, second) : null;
            return (
              <li key={n.what} className="flex flex-col gap-0.5 px-3 py-2">
                <span className="flex flex-wrap items-center gap-2">
                  <Status tone={n.needed ? "warn" : "neutral"}>{n.needed ? "needed" : "not needed"}</Status>
                  <span className="text-[12.5px] font-medium text-fg">{n.what}</span>
                  <Mono className="text-[10.5px] text-faint">{n.permission}</Mono>
                </span>
                <span className="text-[11.5px] text-dim">{n.rule}</span>
                {n.needed && people && (
                  <span className={`text-[11.5px] ${people.length ? "text-dim" : "text-err"}`}>
                    {people.length ? `Can give it: ${people.map((p) => p.name || p.email).join(", ")}` : "Nobody seen on this service can give it yet."}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </section>
      )}
    </div>
  );
}

/** The approvals as the service's dry run names them, with who can give each and anything it would refuse. */
function PlanApprovals({ plan }: { plan: Plan }) {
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
            <span className="flex flex-wrap items-center gap-2">
              <Status tone="warn">needed</Status>
              <span className="text-[12.5px] font-medium text-fg">{s.what}</span>
              <Mono className="text-[10.5px] text-faint">{s.permission}</Mono>
            </span>
            {s.eligible && <span className={`text-[11.5px] ${s.eligible.length ? "text-dim" : "text-err"}`}>{s.eligible.length ? `Can give it: ${s.eligible.join(", ")}` : s.blocked_by || "Nobody can give it yet."}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}
