"use client";

import { useWaits } from "@/lib/use-waits";
import { MODE_LABEL, MODE_SAYS } from "@/lib/api/security-ui";
import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button, Mono, Tag } from "../ui";
import { Checkbox, Field, Input, Textarea } from "../forms";
import { Pick } from "../select";
import { Failure } from "../pending";
import { TIER_CHOICES, tierLabel } from "../use-cases-dialog";
import { AUTONOMY_WORDS, gateFor } from "../onboard/defaults";
import { PickSome } from "../pick/pick";
import { scopeOptions, useScopes } from "../access/who-picker";
import { AlwaysApplies, ScreeningDown } from "../screening-state";
import { GatesEditor } from "./gates";
import { DATA_CLASSES, type DataClass } from "@/lib/api/pending";
import { FRAMEWORKS, LANGUAGES, MODE_META, type AttachMode } from "@/lib/attached";
import { scopesOf, agentId, ceilingOf, NEW_USE_CASE, newUid, presetHint, RUN_ACTIONS, unpriced, type Draft, type Environment, type GateAt, type Kind, type RiskTier, type ScreeningMode } from "@/components/onboarding/logic";
import type { BundleSupport, Preset, Read, Tool, WorkloadIssuer } from "@/lib/api/onboarding";
import type { CatalogueModel, GateAtSupport, UseCaseChoice } from "@/components/onboarding/logic";
import { EDIT_KEPT_LINE, EDIT_USE_CASE_LINE, EDIT_USE_CASE_SENT_LINE, gatesFromWire, KEPT_LINE, type KeptField } from "./resubmit";

/** Everything the steps offer, each read on its own: null while it is being read. */
export interface Choices {
  models: Read<CatalogueModel[]> | null;
  useCases: Read<UseCaseChoice[]> | null;
  tools: Read<Tool[]> | null;
  presets: Read<Preset[]> | null;
  stores: Read<string[]> | null;
  /** The deployment's `application_approval` control: what a new application's key may do before approval. */
  appApproval: Read<"record" | "enforce" | null> | null;
  /** The daily spending limit the service fills in when none is given; null value: it has no default. */
  dayLimit?: Read<number | null> | null;
  /** What the service's onboarding bundle takes; undefined while it is asked. */
  bundle: BundleSupport | undefined;
  /** The workload issuers registered at Access, which a worker identity names. */
  issuers: Read<WorkloadIssuer[]> | null;
  /** Whether the service takes an application's approval threshold: "checking", the answer, or undefined when not asked. */
  appGateAt?: GateAtSupport | "checking";
  /** Editing: the record's fields the wizard cannot show as stored, locked with their line (`KeptField`). */
  kept?: KeptField[];
  /** Editing: whether the workload's own waiting use case is edited here, and whether the workload itself waits (else its fields are locked). */
  edit?: { useCase: boolean; workloadWaiting: boolean };
}

export interface StepProps {
  draft: Draft;
  set: (patch: Partial<Draft>) => void;
  choices: Choices;
  /** The person tried to go on: fields that still need an answer are marked. */
  tried: boolean;
  /** The person may not submit (no `configure`): every control is shown disabled, the steps can still be read. */
  readOnly?: boolean;
  /** Editing a waiting record (RW-81): what its PATCH does not take is locked or not shown (`EDIT_FIELDS`). */
  editing?: boolean;
}

/** The one line a person without `configure` reads above every step. */
export const READ_ONLY_LINE = "Read only: submitting needs the configure permission, so every field is disabled.";

/** A read still in flight, failed, or answered: the child renders only the answer. */
function Loaded<T>({ read, what, children }: { read: Read<T> | null; what: string; children: (value: T) => ReactNode }) {
  if (!read) return <p className="text-[12px] text-faint">Reading {what}…</p>;
  if (read.error || read.value === null) return <Failure what={`${what[0].toUpperCase()}${what.slice(1)} could not be read`} message={read.error} />;
  return <>{children(read.value)}</>;
}

/**
 * One short line for a part the service does not take: "not available on this service yet" when its dry run refused the
 * field (its own sentence stays in the element's title), else why the bundle is not available at all.
 */
export const offLine = (b: BundleSupport, sentence: string): string => (b.served ? "not available on this service yet" : sentence);

interface Card<T extends string> {
  value: T;
  title: string;
  line: string;
  disabled?: boolean;
  why?: string;
}

/**
 * A radio group drawn as cards: selected is filled, never transparent. One tab stop (the selected card); the arrow
 * keys move the choice to the next card that can be picked, as a radio group does.
 */
function RadioCards<T extends string>({ label, value, onPick, cards, readOnly = false }: { label: string; value: T; onPick: (v: T) => void; cards: Card<T>[]; readOnly?: boolean }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const move = (e: KeyboardEvent, from: number) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    for (let i = 1; i <= cards.length; i++) {
      const at = (from + step * i + cards.length * i) % cards.length;
      if (!cards[at].disabled && !readOnly) {
        onPick(cards[at].value);
        refs.current[at]?.focus();
        return;
      }
    }
  };
  return (
    <div role="radiogroup" aria-label={label} aria-readonly={readOnly || undefined} className="grid gap-3 md:grid-cols-2">
      {cards.map((c, i) => {
        const on = c.value === value;
        return (
          <button
            key={c.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on || (i === 0 && !cards.some((x) => x.value === value)) ? 0 : -1}
            disabled={readOnly || c.disabled}
            title={c.why}
            onClick={() => onPick(c.value)}
            onKeyDown={(e) => move(e, i)}
            className={`focusable flex min-w-0 flex-col gap-1 rounded-lg border px-4 py-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
              on ? "border-fg bg-ink text-on-ink" : "border-line-strong bg-raise text-fg hover:brightness-[1.04]"
            }`}
          >
            <span className="text-[13.5px] font-semibold">{c.title}</span>
            <span className={`text-[12px] leading-[1.5] ${on ? "opacity-85" : "text-dim"}`}>{c.line}</span>
          </button>
        );
      })}
    </div>
  );
}

/* ═══════════════════ 1 what ═══════════════════ */

export function WhatStep({ draft, set, readOnly, editing = false }: StepProps) {
  return (
    <div className="flex flex-col gap-3">
      <RadioCards<Kind>
        readOnly={readOnly || editing}
        label="What you are onboarding"
        value={draft.kind}
        onPick={(kind) => set({ kind })}
        cards={[
          { value: "agent", title: "Runs and tools", line: "Opens runs, calls models through the gateway and tools through the broker, under grants and gates." },
          { value: "application", title: "Chat application", line: "Calls models through the gateway; the platform holds its system prompt or its knowledge stores." },
        ]}
      />
      <p className="text-[11.5px] text-faint">Governance is the same for both: use case, models, screening, limits and approvals.</p>
    </div>
  );
}

/* ═══════════════════ 2 identity ═══════════════════ */

const TIERS: { value: RiskTier; label: string }[] = [
  { value: "unset", label: "Not set" },
  { value: "high", label: "High risk" },
  { value: "low", label: "Low risk" },
];
const ENVIRONMENTS: { value: Environment; label: string }[] = [
  { value: "high", label: "High-risk environment" },
  { value: "low", label: "Low-risk environment" },
];

/** Why no worker identity can be added now, in one line; "" when one can. */
function noWorkers(read: Read<WorkloadIssuer[]> | null): string {
  if (!read) return "Reading the workload issuers registered at Access…";
  if (read.value === null) return `The workload issuers registered at Access could not be read, so no worker can be named: ${read.error}`;
  return read.value.length ? "" : "No workload issuer is registered at Access; a worker's token must come from one, so register it there first.";
}

/**
 * Where it sits in the scope tree: picked from the scope values Saros knows. Typed (`type:value`) only where the tree cannot
 * be read (it needs the identity permission). With none, only access that applies everywhere sees it.
 */
function ScopesField({ value, onChange, disabled }: { value: string; onChange: (v: string) => void; disabled: boolean }) {
  const { scopes, failed } = useScopes();
  const options = scopeOptions(scopes);
  if (failed || disabled)
    return (
      <Field label="Scopes (optional)" htmlFor="ob-scopes" hint="type:value, separated by spaces; with none, only access that applies everywhere sees it.">
        <Input id="ob-scopes" value={value} onChange={onChange} disabled={disabled} mono autoComplete="off" />
      </Field>
    );
  return (
    <Field label="Scopes (optional)" hint="With none, only access that applies everywhere sees it.">
      <PickSome label="Scopes" options={options} value={scopesOf(value)} onChange={(keys) => onChange(keys.join(", "))} empty="No scope values yet." moreTitle="Choose scopes" />
    </Field>
  );
}

/** How an agent connects: the way in, its framework (only if someone chose one) and its language or card. */
export function ConnectFields({ draft, set, off = false }: { draft: Draft; set: StepProps["set"]; off?: boolean }) {
  const frameworks = draft.connect === "sdk" ? FRAMEWORKS.filter((f) => !f.a2aOnly) : FRAMEWORKS;
  return (
    <>
      <Field label="Connects through" hint={MODE_META[draft.connect].blurb}>
        <Pick<AttachMode>
          size="md"
          aria-label="Connects through"
          value={draft.connect}
          disabled={off}
          onChange={(v) => set({ connect: v, framework: v === "sdk" && FRAMEWORKS.find((f) => f.id === draft.framework)?.a2aOnly ? "" : draft.framework })}
          options={(["sdk", "a2a"] as AttachMode[]).map((m) => ({ value: m, label: MODE_META[m].label }))}
        />
      </Field>
      <Field label="Framework">
        <Pick size="md" aria-label="Framework" value={draft.framework} onChange={(v) => set({ framework: v })} options={[{ value: "", label: "Not chosen" }, ...frameworks.map((f) => ({ value: f.id, label: f.label }))]} disabled={off} />
      </Field>
      {draft.connect === "sdk" ? (
        <Field label="SDK language">
          <Pick size="md" aria-label="SDK language" value={draft.language} onChange={(v) => set({ language: v })} options={LANGUAGES.map((l) => ({ value: l.id, label: l.label }))} disabled={off} />
        </Field>
      ) : (
        <Field label="Agent card URL (optional)" htmlFor="ob-card">
          <Input id="ob-card" value={draft.cardUrl} onChange={(v) => set({ cardUrl: v })} placeholder="https://…/.well-known/agent-card.json" mono disabled={off} />
        </Field>
      )}
    </>
  );
}

export function IdentityStep({ draft, set, choices, readOnly = false, editing = false }: StepProps) {
  const off = readOnly;
  const setIssuer = (uid: string | undefined, patch: Partial<Draft["issuers"][number]>) => set({ issuers: draft.issuers.map((x) => (x.uid === uid ? { ...x, ...patch } : x)) });
  const issuers = choices.issuers?.value ?? [];
  const blocked = noWorkers(choices.issuers);
  if (editing) return <EditIdentity draft={draft} set={set} readOnly={readOnly} />;
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Field label="Name" htmlFor="ob-name">
        <Input id="ob-name" value={draft.name} onChange={(v) => set({ name: v })} autoComplete="off" disabled={off} />
      </Field>
      {draft.kind === "agent" ? (
        <Field label="Id" htmlFor="ob-id" hint="Taken from the name unless you type one; it never changes.">
          <Input id="ob-id" value={draft.id} onChange={(v) => set({ id: v })} placeholder={agentId(draft) || "from the name"} mono autoComplete="off" disabled={off} />
        </Field>
      ) : (
        <Field label="Id" hint="The service gives an application its id when it is registered.">
          <Input value="" placeholder="app-…" disabled mono />
        </Field>
      )}
      <Field label="Owner" htmlFor="ob-owner" hint="The person who answers for it; also the use case's owner.">
        <Input id="ob-owner" value={draft.owner} onChange={(v) => set({ owner: v })} autoComplete="off" disabled={off} />
      </Field>
      {draft.kind === "agent" && (
        <Field label="Team (optional)" htmlFor="ob-team">
          <Input id="ob-team" value={draft.team} onChange={(v) => set({ team: v })} autoComplete="off" disabled={off} />
        </Field>
      )}
      <div className="md:col-span-2">
        <ScopesField value={draft.scopes} onChange={(v) => set({ scopes: v })} disabled={off} />
      </div>
      {draft.kind === "agent" && (
        <>
          <ConnectFields draft={draft} set={set} off={off} />
        </>
      )}
      <div className="flex flex-col gap-3 border-t border-line pt-4 md:col-span-2" data-part="placement">
        <span className="text-[12.5px] font-semibold text-fg">Placement</span>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Risk tier" hint="High runs only on the high-risk replicas; changing it later needs a new approval.">
            <Pick<RiskTier> size="md" aria-label="Risk tier" value={draft.riskTier} onChange={(v) => set({ riskTier: v })} options={TIERS} disabled={off} />
          </Field>
          <Field label="Allowed environments" hint="None ticked: any. Checked on calls that carry a platform token; a key's environment is not verified.">
            <div className="flex flex-wrap gap-x-5 gap-y-1.5 pt-1">
              {ENVIRONMENTS.map((e) => (
                <Checkbox
                  key={e.value}
                  label={e.label}
                  checked={draft.environments.includes(e.value)}
                  disabled={off}
                  onChange={() => set({ environments: draft.environments.includes(e.value) ? draft.environments.filter((x) => x !== e.value) : [...draft.environments, e.value] })}
                />
              ))}
            </div>
          </Field>
        </div>
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[12px] font-medium text-fg">Worker identities (optional)</span>
            <span className="text-[11.5px] text-faint">one per worker; none means it calls with its key</span>
            <span className="grow" />
            <Button size="sm" variant="solid" tone="neutral" disabled={off || Boolean(blocked)} onClick={() => set({ issuers: [...draft.issuers, { uid: newUid(), issuer: issuers.length === 1 ? issuers[0].id : "", subject: "", label: "", environment: "" }] })}>
              Add a worker
            </Button>
          </div>
          {blocked && !off && <p className="text-[12px] text-dim">{blocked}</p>}
          {draft.issuers.map((x, i) => (
            <div key={x.uid ?? `worker-${i}`} className="grid gap-3 rounded-md border border-line bg-canvas px-3 py-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
              <Field label={`Worker ${i + 1}: issuer`}>
                <Pick
                  size="md"
                  aria-label={`Worker ${i + 1} issuer`}
                  value={x.issuer}
                  onChange={(v) => setIssuer(x.uid, { issuer: v })}
                  options={[{ value: "", label: "Pick an issuer" }, ...issuers.map((s) => ({ value: s.id, label: s.name })), ...(x.issuer && !issuers.some((s) => s.id === x.issuer) ? [{ value: x.issuer, label: `${x.issuer} (not registered)` }] : [])]}
                  disabled={off}
                />
              </Field>
              <Field label="Token subject" htmlFor={`ob-iss-${i}`}>
                <Input id={`ob-iss-${i}`} value={x.subject} onChange={(v) => setIssuer(x.uid, { subject: v })} mono autoComplete="off" disabled={off} placeholder="system:serviceaccount:team:worker" />
              </Field>
              <Field label="Label" htmlFor={`ob-iss-label-${i}`}>
                <Input id={`ob-iss-label-${i}`} value={x.label} onChange={(v) => setIssuer(x.uid, { label: v })} autoComplete="off" disabled={off} />
              </Field>
              <Field label="Issued in">
                <Pick<"" | Environment>
                  size="md"
                  aria-label={`Worker ${i + 1} environment`}
                  value={x.environment}
                  onChange={(v) => setIssuer(x.uid, { environment: v })}
                  options={[{ value: "", label: "any (not verified)" }, { value: "high", label: "high-risk" }, { value: "low", label: "low-risk" }]}
                  disabled={off}
                />
              </Field>
              <Button size="sm" variant="solid" tone="err" disabled={off} onClick={() => set({ issuers: draft.issuers.filter((y) => y.uid !== x.uid) })}>
                Remove worker
              </Button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * The identity step while editing a waiting record: the name (an application's PATCH takes it; an agent's does not) and
 * the id, both from the record, and one line for the rest, which the edit neither shows nor sends.
 */
function EditIdentity({ draft, set, readOnly }: Pick<StepProps, "draft" | "set" | "readOnly">) {
  const agent = draft.kind === "agent";
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Field label="Name" htmlFor="ob-name" hint={agent ? "An agent's name is set at registration." : undefined}>
        <Input id="ob-name" value={draft.name} onChange={(v) => set({ name: v })} autoComplete="off" disabled={readOnly || agent} />
      </Field>
      <Field label="Id" htmlFor="ob-id">
        <Input id="ob-id" value={draft.id} onChange={() => undefined} mono disabled />
      </Field>
      <p className="text-[12px] text-dim md:col-span-2" data-edit-kept>
        {EDIT_KEPT_LINE}
      </p>
    </div>
  );
}

/* ═══════════════════ 3 use case ═══════════════════ */

export function UseCaseStep({ draft, set, choices, tried, readOnly = false, editing = false }: StepProps) {
  // A registered use case is offered only when the service's own dry run takes one by id; else its sentence says why.
  const joinOff = choices.bundle === undefined ? "being checked" : choices.bundle.join;
  if (editing) {
    // The ceiling is the workload's policy as well: locked with it once the workload is approved.
    const ceilingOff = readOnly || choices.edit?.workloadWaiting === false;
    const ceiling = (
      <Field label="Most sensitive data it handles" hint="Only models cleared for this data are offered.">
        <Pick<DataClass> size="md" aria-label="Most sensitive data it handles" value={draft.ceiling} onChange={(v) => set({ ceiling: v })} options={DATA_CLASSES.map((c) => ({ value: c, label: c }))} disabled={ceilingOff} />
      </Field>
    );
    if (!choices.edit?.useCase)
      return (
        <div className="flex flex-col gap-3">
          {ceiling}
          <p className="text-[12px] text-dim" data-edit-kept>
            {EDIT_USE_CASE_LINE}
          </p>
        </div>
      );
    // The workload's own use case waits for approval too: it is edited here and sent through its own PATCH (RW-81).
    return (
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Use case name" htmlFor="ob-uc">
            <Input id="ob-uc" value={draft.useCaseName} onChange={(v) => set({ useCaseName: v })} autoComplete="off" disabled={readOnly} />
          </Field>
          {ceiling}
          <div className="md:col-span-2">
            <Field label="How much it may do on its own" hint="Its approval is refused while a control the level asks for is missing.">
              <Pick size="md" aria-label="How much it may do on its own" value={draft.autonomy} onChange={(v) => set({ autonomy: v, ...(draft.kind === "agent" ? { gateAt: gateFor(v) } : {}) })} options={[{ value: "", label: "Not set" }, ...TIER_CHOICES.map((t) => ({ value: t.value, label: AUTONOMY_WORDS[t.value] ?? t.label }))]} disabled={readOnly} />
            </Field>
          </div>
        </div>
        <GatesEditor gates={draft.gates} onChange={(gates) => set({ gates })} showErrors={tried} disabled={readOnly} />
        <p className="text-[12px] text-dim" data-edit-sent>
          {EDIT_USE_CASE_SENT_LINE}
        </p>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <Loaded read={choices.useCases} what="the registered use cases">
        {(cases) => cases.length > 0 && (
          <Field label="Use case" hint={joinOff && cases.length ? `Joining an existing use case: ${choices.bundle ? offLine(choices.bundle, joinOff) : joinOff}.` : undefined}>
            <Pick
              size="md"
              aria-label="Use case"
              value={draft.useCase}
              disabled={readOnly}
              onChange={(v) => {
                const u = cases.find((c) => c.id === v);
                set({ useCase: v, ...(u ? { ceiling: ceilingOf(u.data_classes) ?? draft.ceiling, autonomy: u.autonomy, gates: gatesFromWire(u.gates) } : draft.useCase !== v ? { autonomy: "", gates: [] } : {}) });
              }}
              options={[
                { value: NEW_USE_CASE, label: "Create a new use case" },
                ...(joinOff ? [] : cases.map((c) => ({ value: c.id, label: `${c.name} (${c.state.replace("_", " ")})` }))),
              ]}
            />
          </Field>
        )}
      </Loaded>
      {draft.useCase === NEW_USE_CASE ? (
        <>
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Use case name" htmlFor="ob-uc" hint="Left blank, it takes the workload's name.">
              <Input id="ob-uc" value={draft.useCaseName} onChange={(v) => set({ useCaseName: v })} placeholder={draft.name || ""} autoComplete="off" disabled={readOnly} />
            </Field>
            <Field label="Most sensitive data it handles" hint="Only models cleared for this data are offered.">
              <Pick<DataClass> size="md" aria-label="Most sensitive data it handles" value={draft.ceiling} onChange={(v) => set({ ceiling: v })} options={DATA_CLASSES.map((c) => ({ value: c, label: c }))} disabled={readOnly} />
            </Field>
            <div className="md:col-span-2">
              <Field label="How much it may do on its own" hint="Its approval is refused while a control the level asks for is missing.">
                <Pick size="md" aria-label="How much it may do on its own" value={draft.autonomy} onChange={(v) => set({ autonomy: v, ...(draft.kind === "agent" ? { gateAt: gateFor(v) } : {}) })} options={[{ value: "", label: "Not set" }, ...TIER_CHOICES.map((t) => ({ value: t.value, label: AUTONOMY_WORDS[t.value] ?? t.label }))]} disabled={readOnly} />
              </Field>
            </div>
          </div>
          <GatesEditor gates={draft.gates} onChange={(gates) => set({ gates })} showErrors={tried} disabled={readOnly} />
        </>
      ) : (
        <p className="text-[12px] text-dim">
          Most sensitive data: {draft.ceiling}; how much it may do on its own: {draft.autonomy ? (AUTONOMY_WORDS[draft.autonomy] ?? tierLabel(draft.autonomy)) : "not set"}, as the use case records them.
        </p>
      )}
    </div>
  );
}

/* ═══════════════════ 4 models ═══════════════════ */

const price = (m: CatalogueModel) => (m.price_in === null || m.price_out === null ? "no price set" : `$${m.price_in} in · $${m.price_out} out per million tokens`);

export function ModelsStep({ draft, set, choices, readOnly = false }: StepProps) {
  // An agent with no allow-list may name any model offered: the picker can only show a list, so it is locked (V2-01).
  if (choices.kept?.includes("models"))
    return (
      <div className="flex flex-col gap-1.5" data-edit-kept>
        <p className="text-[12px] text-dim">{KEPT_LINE.models}</p>
        <p className="text-[12px] text-fg">
          Default <Mono className="text-[11px]">{draft.models[0] || "the deployment's"}</Mono> · fallbacks <Mono className="text-[11px]">{draft.fallbacks.join(", ") || "none"}</Mono>
        </p>
      </div>
    );
  // A fallback is one of the agent's other models: dropping a model or making it the default takes it out of the fallbacks.
  const toggle = (id: string) =>
    draft.models.includes(id) ? set({ models: draft.models.filter((x) => x !== id), fallbacks: draft.fallbacks.filter((x) => x !== id) }) : set({ models: [...draft.models, id] });
  const first = (id: string) => set({ models: [id, ...draft.models.filter((x) => x !== id)], fallbacks: draft.fallbacks.filter((x) => x !== id) });
  const fallback = (id: string) => set({ fallbacks: draft.fallbacks.includes(id) ? draft.fallbacks.filter((x) => x !== id) : [...draft.fallbacks, id] });
  return (
    <Loaded read={choices.models} what="the model catalogue">
      {(models) =>
        models.length === 0 ? (
          <p className="text-[12px] text-warn">The catalogue offers no model yet: offer one under Models and cost.</p>
        ) : (
          <div className="flex flex-col gap-2">
            <span className="text-[11.5px] text-faint">
              {choices.kept?.includes("model") ? `${KEPT_LINE.model} ` : "In order; the first is the default. "}Only models cleared for {draft.ceiling} data can be picked.{draft.kind === "agent" ? " A fallback is tried when the default's endpoint fails." : ""}
            </span>
            <div className="flex flex-col divide-y divide-line rounded-md border border-line">
              {models.map((m) => {
                const at = draft.models.indexOf(m.id);
                const cleared = m.cleared_for.includes(draft.ceiling);
                // A model the service would refuse by name is shown disabled with its reason (it can still be dropped if picked).
                const refused = Boolean(m.withdrawn);
                return (
                  <div key={m.id} className="flex flex-wrap items-center gap-3 px-3 py-2">
                    <Checkbox checked={at >= 0} onChange={() => toggle(m.id)} disabled={readOnly || ((!cleared || refused) && at < 0)} aria-label={`Allow ${m.label}`} />
                    <span className="flex min-w-0 grow flex-col">
                      <span className="text-[12.5px] text-fg">
                        {m.label}
                        {at === 0 && <span className="ml-2 text-[11px] text-ok">default</span>}
                        {at > 0 && <span className="ml-2 text-[11px] text-faint">{at + 1}</span>}
                      </span>
                      <span className="text-[11px] text-faint">
                        cleared for {m.cleared_for.join(", ") || "nothing"}
                        {!cleared && <span className="text-warn"> · not cleared for {draft.ceiling}</span>}
                        {refused && <span className="text-err"> · refused by the service: {m.withdrawn}</span>} · {price(m)}
                      </span>
                    </span>
                    {at > 0 && draft.kind === "agent" && (
                      <span className="flex items-center gap-2 text-[12px] text-mist">
                        <Checkbox checked={draft.fallbacks.includes(m.id)} onChange={() => fallback(m.id)} aria-label={`Fall back to ${m.label}`} disabled={readOnly} />
                        {draft.fallbacks.includes(m.id) ? `fallback ${draft.fallbacks.indexOf(m.id) + 1}` : "fallback"}
                      </span>
                    )}
                    {at > 0 && (
                      <Button size="sm" variant="solid" tone="neutral" onClick={() => first(m.id)} disabled={readOnly}>
                        Make default
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )
      }
    </Loaded>
  );
}

/* ═══════════════════ 5a tools (agents) ═══════════════════ */

const GATE_AT: { value: GateAt; label: string }[] = [
  { value: "", label: "never" },
  { value: "read", label: "read and above" },
  { value: "write", label: "write and above" },
  { value: "risky", label: "risky and above" },
  { value: "destructive", label: "destructive only" },
];

export function ToolsStep({ draft, set, choices, readOnly = false }: StepProps) {
  const waits = useWaits("go_live", "loosen", "policy", "lockdown", "platform_admin");
  const toggle = (name: string) => set({ grants: draft.grants.includes(name) ? draft.grants.filter((g) => g !== name) : [...draft.grants, name] });
  return (
    <div className="flex flex-col gap-4">
      <Field label="A person approves tool calls at" hint={choices.kept?.includes("gate_at") ? KEPT_LINE.gate_at : waits === false ? "Answered by a platform admin." : "Answered by a platform admin who did not propose this agent."}>
        <Pick<GateAt> size="md" aria-label="Gate at" value={draft.gateAt} onChange={(v) => set({ gateAt: v })} options={GATE_AT} disabled={readOnly || Boolean(choices.kept?.includes("gate_at"))} />
      </Field>
      <Loaded read={choices.tools} what="the tools on offer">
        {(tools) => {
          const servers = [...new Map(tools.map((t) => [t.server, t.label])).entries()];
          if (!tools.length) return <p className="text-[12px] text-faint">No tool is on offer yet: the agent starts with none.</p>;
          return (
            <div className={`grid gap-px overflow-hidden rounded-md border border-line bg-line ${servers.length > 1 ? "sm:grid-cols-2 xl:grid-cols-3" : ""}`}>
              {servers.map(([server, label]) => (
                <div key={server} className="flex flex-col bg-surface">
                  <span className="flex items-center gap-2 border-b border-line px-3 py-1.5">
                    <span className="min-w-0 truncate text-[11.5px] font-semibold text-fg">{label}</span>
                    {server !== label && <Mono className="shrink-0 text-[10px] text-ghost">{server}</Mono>}
                  </span>
                  {tools
                    .filter((t) => t.server === server)
                    .map((t) => (
                      <label key={t.name} className="flex cursor-pointer items-start gap-2 border-b border-line px-3 py-1.5 last:border-0 hover:bg-raise/40">
                        <input type="checkbox" checked={draft.grants.includes(t.name)} onChange={() => toggle(t.name)} disabled={readOnly} className="mt-0.5 accent-[var(--t-fg)]" aria-label={`Grant ${t.name}`} />
                        <span className="flex min-w-0 flex-col">
                          <span className="flex items-center gap-1.5">
                            <Mono className="text-[11px] text-fg">{t.tool}</Mono>
                            <Tag tone={t.risk === "read" ? "ok" : t.risk === "destructive" ? "err" : "warn"}>{t.risk}</Tag>
                          </span>
                          <span className="line-clamp-1 text-[10.5px] text-ghost">{t.description}</span>
                        </span>
                      </label>
                    ))}
                </div>
              ))}
            </div>
          );
        }}
      </Loaded>
    </div>
  );
}

/* ═══════════════════ 5b system prompt (applications) ═══════════════════ */

export function PromptStep({ draft, set, choices, readOnly = false, editing = false }: StepProps) {
  const rag = draft.stores.length > 0;
  // An application's class does not change on an edit: a chatbot takes no store, and a RAG app keeps at least one.
  const storeLocked = (s: string) => editing && (!rag || (draft.stores.length === 1 && draft.stores.includes(s)));
  return (
    <div className="flex flex-col gap-4">
      <Loaded read={choices.stores} what="the knowledge stores">
        {(stores) =>
          stores.length ? (
            <Field label="Knowledge stores (optional)" hint={editing ? "An edit keeps the application's class: a chatbot takes no store, a RAG app keeps one." : "Picking one makes it a RAG app, which answers from the stores instead of a held prompt."}>
              <div className="flex flex-wrap gap-x-5 gap-y-1.5 pt-1">
                {stores.map((s) => (
                  <Checkbox key={s} label={s} checked={draft.stores.includes(s)} disabled={readOnly || storeLocked(s)} onChange={() => set({ stores: draft.stores.includes(s) ? draft.stores.filter((x) => x !== s) : [...draft.stores, s] })} />
                ))}
              </div>
            </Field>
          ) : null
        }
      </Loaded>
      {!rag && (
        <>
          <Field label="System prompt (optional)" htmlFor="ob-prompt" hint="Put first on every call; a reply that repeats it is withheld. Every change is a signed version.">
            <Textarea id="ob-prompt" value={draft.systemPrompt} onChange={(v) => set({ systemPrompt: v })} rows={8} disabled={readOnly} />
          </Field>
          <Field label="Answers in the console's chat">
            <Pick size="md" aria-label="Answers in the console's chat" disabled={readOnly} value={draft.answers} onChange={(v) => set({ answers: v })} options={[{ value: "text" as const, label: "Text" }, { value: "blocks" as const, label: "Text and blocks" }]} />
          </Field>
        </>
      )}
    </div>
  );
}

/* ═══════════════════ 6 screening ═══════════════════ */

/**
 * The screening step. Whether the service takes monitor mode for this draft is its own dry run's answer on "Next" (a
 * refusal of `policy.screening_mode` is shown here in its words), not a separate check per change.
 */
export function ScreeningStep({ draft, set, choices, readOnly = false }: StepProps) {
  return (
    <div className="flex flex-col gap-4">
      {draft.kind === "agent" ? (
        <Loaded read={choices.presets} what="the screening presets">
          {(presets) => (
            <Field label="Screening preset" hint={draft.preset ? presetHint(Object.keys(presets.find((p) => p.name === draft.preset)?.screening ?? {})) : "Every control blocks what it catches."}>
              <Pick size="md" aria-label="Screening preset" disabled={readOnly} value={draft.preset} onChange={(v) => set({ preset: v })} options={[{ value: "", label: "Standard" }, ...presets.map((p) => ({ value: p.name, label: p.label }))]} />
            </Field>
          )}
        </Loaded>
      ) : (
        <p className="text-[12px] text-dim">Presets soften an agent&apos;s controls; an application is screened by the deployment&apos;s controls.</p>
      )}
      <RadioCards<ScreeningMode | "">
        readOnly={readOnly}
        label="How Saros applies its content and risk rules"
        value={draft.screeningMode}
        onPick={(screeningMode) => set({ screeningMode })}
        cards={(["monitor", "enforce"] as const).map((m) => ({ value: m, title: MODE_LABEL[m], line: MODE_SAYS[m] }))}
      />
      <p className="text-[12px] text-dim">This is what you ask for; you can leave it open. The person who approves it chooses. <AlwaysApplies /></p>
      <ScreeningDown child={false} />
      {draft.kind === "application" && <AppGateAt support={choices.appGateAt} value={draft.gateAt} onChange={(v) => set({ gateAt: v })} readOnly={readOnly} />}
    </div>
  );
}

/**
 * An application's approval threshold (O-32), offered only once the service's dry run took it; until then one line in
 * the service's words. Not asked for a person who may not submit, so nothing is shown to them.
 */
function AppGateAt({ support, value, onChange, readOnly }: { support: Choices["appGateAt"]; value: GateAt; onChange: (v: GateAt) => void; readOnly: boolean }) {
  if (support === undefined) return null;
  if (support === "checking") return <p className="text-[12px] text-dim">Checking whether the service takes an approval threshold for an application…</p>;
  if (!support.taken) return <p className="text-[12px] text-dim">No approval threshold for the application is offered: {support.reason}</p>;
  return (
    <Field label="A person approves the application's actions at" hint="Sent only when set; the use case's gates still apply.">
      <Pick<GateAt> size="md" aria-label="Application gate at" value={value} onChange={onChange} options={GATE_AT} disabled={readOnly} />
    </Field>
  );
}

/* ═══════════════════ 7 limits ═══════════════════ */

/** The daily limit the service will fill in for this record; null when it has no default or the record is approved already. */
export const defaultDayLimit = (c: Choices): number | null => (c.edit && !c.edit.workloadWaiting ? null : (c.dayLimit?.value ?? null));

export function LimitsStep({ draft, set, choices, readOnly = false, perRun = true }: StepProps & { /** Off where the request takes no caps for one run. */ perRun?: boolean }) {
  const free = unpriced(draft, choices.models?.value ?? null);
  const spending = draft.kind === "agent" ? draft.costPerDay.trim() !== "" : draft.budget.trim() !== "";
  // What the service fills in when nothing is typed: shown in the box, and sent only once the person changes it.
  const filled = defaultDayLimit(choices);
  const [touched, setTouched] = useState(false);
  const own = draft.kind === "agent" ? draft.costPerDay : draft.budget;
  const byDefault = filled !== null && own.trim() === "";
  const shown = byDefault && !touched ? String(filled) : own;
  const daily = byDefault ? `$${filled} a day is filled in by default; change it if you need to.` : "";
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Requests a minute" htmlFor="ob-rpm">
          <Input id="ob-rpm" value={draft.rpm} onChange={(v) => set({ rpm: v })} placeholder="no limit" mono disabled={readOnly} />
        </Field>
        {draft.kind === "agent" ? (
          <>
            <Field label="Tokens a day" htmlFor="ob-tokens">
              <Input id="ob-tokens" value={draft.tokensPerDay} onChange={(v) => set({ tokensPerDay: v })} placeholder="no limit" mono disabled={readOnly} />
            </Field>
            <Field label="Dollars a day" htmlFor="ob-cost" hint={daily || "Over the last 24 hours of its calls."}>
              <Input id="ob-cost" value={shown} onChange={(v) => (setTouched(true), set({ costPerDay: v }))} placeholder={filled === null ? "no limit" : String(filled)} mono disabled={readOnly} />
            </Field>
          </>
        ) : (
          <>
            <Field label="Budget (USD)" htmlFor="ob-budget" hint={daily || undefined}>
              <Input id="ob-budget" value={shown} onChange={(v) => (setTouched(true), set({ budget: v, ...(byDefault && !touched ? { budgetPeriod: "day" as const } : {}) }))} placeholder={filled === null ? "none" : String(filled)} mono disabled={readOnly} />
            </Field>
            <Field label="Per" hint="UTC calendar periods; a week starts Monday.">
              <Pick size="md" aria-label="Budget period" disabled={readOnly} value={byDefault && !touched ? "day" : draft.budgetPeriod} onChange={(v) => set({ budgetPeriod: v, ...(byDefault && !touched ? { budget: String(filled) } : {}) })} options={[{ value: "day" as const, label: "day" }, { value: "week" as const, label: "week" }, { value: "month" as const, label: "month" }]} />
            </Field>
          </>
        )}
      </div>
      {spending && free.length > 0 && <p className="text-[12px] text-warn">With a spending limit, calls on models with no price set are refused: {free.join(", ")}.</p>}
      {perRun && draft.kind === "agent" && (
        <div className="grid gap-4 sm:grid-cols-4" data-per-run>
          <Field label="Steps a run" htmlFor="ob-run-steps">
            <Input id="ob-run-steps" value={draft.runSteps} onChange={(v) => set({ runSteps: v })} placeholder="no cap" mono disabled={readOnly} />
          </Field>
          <Field label="Seconds a run" htmlFor="ob-run-seconds">
            <Input id="ob-run-seconds" value={draft.runSeconds} onChange={(v) => set({ runSeconds: v })} placeholder="no cap" mono disabled={readOnly} />
          </Field>
          <Field label="Dollars a run" htmlFor="ob-run-cost">
            <Input id="ob-run-cost" value={draft.runCost} onChange={(v) => set({ runCost: v })} placeholder="no cap" mono disabled={readOnly} />
          </Field>
          <Field label="At a cap">
            <Pick size="md" aria-label="At a cap" disabled={readOnly} value={draft.runAction} onChange={(v) => set({ runAction: v })} options={RUN_ACTIONS} />
          </Field>
        </div>
      )}
    </div>
  );
}
