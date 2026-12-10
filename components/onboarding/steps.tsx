"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button, Mono, Tag } from "../ui";
import { Checkbox, Field, Input, Textarea } from "../forms";
import { Pick } from "../select";
import { Failure } from "../pending";
import { TIER_CHOICES } from "../use-cases-dialog";
import { GatesEditor } from "./gates";
import { DATA_CLASSES, type DataClass } from "@/lib/api/pending";
import { FRAMEWORKS, LANGUAGES, MODE_META, type AttachMode } from "@/lib/attached";
import { agentId, ceilingOf, NEW_USE_CASE, presetHint, unpriced, type Draft, type GateAt, type Kind, type ScreeningMode } from "@/components/onboarding/logic";
import { planBundle, type BundleSupport, type Preset, type Read, type Tool } from "@/lib/api/onboarding";
import type { CatalogueModel, Person, UseCaseChoice } from "@/components/onboarding/logic";

/** Everything the steps offer, each read on its own: null while it is being read. */
export interface Choices {
  models: Read<CatalogueModel[]> | null;
  useCases: Read<UseCaseChoice[]> | null;
  tools: Read<Tool[]> | null;
  presets: Read<Preset[]> | null;
  stores: Read<string[]> | null;
  secondPerson: Read<boolean> | null;
  people: Read<Person[]> | null;
  /** What the service's onboarding bundle takes; undefined while it is asked. */
  bundle: BundleSupport | undefined;
}

export interface StepProps {
  draft: Draft;
  set: (patch: Partial<Draft>) => void;
  choices: Choices;
  /** The person tried to go on: fields that still need an answer are marked. */
  tried: boolean;
}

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
function RadioCards<T extends string>({ label, value, onPick, cards }: { label: string; value: T; onPick: (v: T) => void; cards: Card<T>[] }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const move = (e: KeyboardEvent, from: number) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    for (let i = 1; i <= cards.length; i++) {
      const at = (from + step * i + cards.length * i) % cards.length;
      if (!cards[at].disabled) {
        onPick(cards[at].value);
        refs.current[at]?.focus();
        return;
      }
    }
  };
  return (
    <div role="radiogroup" aria-label={label} className="grid gap-3 md:grid-cols-2">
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
            tabIndex={on ? 0 : -1}
            disabled={c.disabled}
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

export function WhatStep({ draft, set }: StepProps) {
  return (
    <div className="flex flex-col gap-3">
      <RadioCards<Kind>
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

export function IdentityStep({ draft, set, choices }: StepProps) {
  const frameworks = draft.connect === "sdk" ? FRAMEWORKS.filter((f) => !f.a2aOnly) : FRAMEWORKS;
  const bundle = choices.bundle;
  /** Scopes are a bundle field: without the bundle, the field says why it cannot be set (an empty field is still submitted). */
  const scopesOff = bundle && !bundle.served ? bundle.reason : "";
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Field label="Name" htmlFor="ob-name">
        <Input id="ob-name" value={draft.name} onChange={(v) => set({ name: v })} autoComplete="off" />
      </Field>
      {draft.kind === "agent" ? (
        <Field label="Id" htmlFor="ob-id" hint="Taken from the name unless you type one; it never changes.">
          <Input id="ob-id" value={draft.id} onChange={(v) => set({ id: v })} placeholder={agentId(draft) || "from the name"} mono autoComplete="off" />
        </Field>
      ) : (
        <Field label="Id" hint="The service gives an application its id when it is registered.">
          <Input value="" placeholder="app-…" disabled mono />
        </Field>
      )}
      <Field label="Owner" htmlFor="ob-owner" hint="The person who answers for it; also the use case's owner.">
        <Input id="ob-owner" value={draft.owner} onChange={(v) => set({ owner: v })} autoComplete="off" />
      </Field>
      {draft.kind === "agent" && (
        <Field label="Team (optional)" htmlFor="ob-team">
          <Input id="ob-team" value={draft.team} onChange={(v) => set({ team: v })} autoComplete="off" />
        </Field>
      )}
      <div className="md:col-span-2">
        <Field
          label="Scopes (optional)"
          htmlFor="ob-scopes"
          hint={scopesOff && !draft.scopes.trim() ? `Scopes are ${scopesOff}.` : "type:value, e.g. business_unit:motion region:eu; with none, only global grants see it."}
          error={scopesOff && draft.scopes.trim() ? `Scopes are ${scopesOff}; clear them to submit.` : undefined}
        >
          <Input id="ob-scopes" value={draft.scopes} onChange={(v) => set({ scopes: v })} disabled={Boolean(scopesOff) && !draft.scopes.trim()} mono autoComplete="off" />
        </Field>
      </div>
      {draft.kind === "agent" && (
        <>
          <Field label="Connects through" hint={MODE_META[draft.connect].blurb}>
            <Pick<AttachMode>
              size="md"
              aria-label="Connects through"
              value={draft.connect}
              onChange={(v) => set({ connect: v, framework: v === "sdk" && FRAMEWORKS.find((f) => f.id === draft.framework)?.a2aOnly ? "langgraph" : draft.framework })}
              options={(["sdk", "a2a"] as AttachMode[]).map((m) => ({ value: m, label: MODE_META[m].label }))}
            />
          </Field>
          <Field label="Framework">
            <Pick size="md" aria-label="Framework" value={draft.framework} onChange={(v) => set({ framework: v })} options={frameworks.map((f) => ({ value: f.id, label: f.label }))} />
          </Field>
          {draft.connect === "sdk" ? (
            <Field label="SDK language">
              <Pick size="md" aria-label="SDK language" value={draft.language} onChange={(v) => set({ language: v })} options={LANGUAGES.map((l) => ({ value: l.id, label: l.label }))} />
            </Field>
          ) : (
            <Field label="Agent card URL (optional)" htmlFor="ob-card">
              <Input id="ob-card" value={draft.cardUrl} onChange={(v) => set({ cardUrl: v })} placeholder="https://…/.well-known/agent-card.json" mono />
            </Field>
          )}
        </>
      )}
      {bundle?.riskTier && (
        <p className="text-[11.5px] text-faint md:col-span-2" title={bundle.riskTier}>
          Risk tier: {offLine(bundle, bundle.riskTier)}.
        </p>
      )}
    </div>
  );
}

/* ═══════════════════ 3 use case ═══════════════════ */

export function UseCaseStep({ draft, set, choices, tried }: StepProps) {
  // A registered use case is offered only when the service's own dry run takes one by id; else its sentence says why.
  const joinOff = choices.bundle === undefined ? "being checked" : choices.bundle.join;
  return (
    <div className="flex flex-col gap-4">
      <Loaded read={choices.useCases} what="the registered use cases">
        {(cases) => (
          <Field label="Use case" hint={joinOff && cases.length ? `Joining an existing use case: ${choices.bundle ? offLine(choices.bundle, joinOff) : joinOff}.` : undefined}>
            <Pick
              size="md"
              aria-label="Use case"
              value={draft.useCase}
              onChange={(v) => {
                const u = cases.find((c) => c.id === v);
                set({ useCase: v, ...(u ? { ceiling: ceilingOf(u.data_classes) ?? draft.ceiling, autonomy: u.autonomy } : {}) });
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
              <Input id="ob-uc" value={draft.useCaseName} onChange={(v) => set({ useCaseName: v })} placeholder={draft.name || ""} autoComplete="off" />
            </Field>
            <Field label="Data-class ceiling" hint="The most sensitive data it handles; models must be cleared for it.">
              <Pick<DataClass> size="md" aria-label="Data-class ceiling" value={draft.ceiling} onChange={(v) => set({ ceiling: v })} options={DATA_CLASSES.map((c) => ({ value: c, label: c }))} />
            </Field>
            <div className="md:col-span-2">
              <Field label="Autonomy level" hint={TIER_CHOICES.find((t) => t.value === draft.autonomy)?.means || "How much it may do without a person."}>
                <Pick size="md" aria-label="Autonomy level" value={draft.autonomy} onChange={(v) => set({ autonomy: v })} options={[{ value: "", label: "Choose a level" }, ...TIER_CHOICES.map((t) => ({ value: t.value, label: t.label }))]} />
              </Field>
            </div>
          </div>
          <GatesEditor gates={draft.gates} onChange={(gates) => set({ gates })} showErrors={tried} />
        </>
      ) : (
        <p className="text-[12px] text-dim">
          Ceiling <Mono className="text-[11px]">{draft.ceiling}</Mono> and autonomy <Mono className="text-[11px]">{draft.autonomy || "not set"}</Mono>, as the use case records them.
        </p>
      )}
    </div>
  );
}

/* ═══════════════════ 4 models ═══════════════════ */

const price = (m: CatalogueModel) => (m.price_in === null || m.price_out === null ? "no price set" : `$${m.price_in} in · $${m.price_out} out per million tokens`);

export function ModelsStep({ draft, set, choices }: StepProps) {
  // A fallback is one of the agent's other models: dropping a model or making it the default takes it out of the fallbacks.
  const toggle = (id: string) =>
    draft.models.includes(id) ? set({ models: draft.models.filter((x) => x !== id), fallbacks: draft.fallbacks.filter((x) => x !== id) }) : set({ models: [...draft.models, id] });
  const first = (id: string) => set({ models: [id, ...draft.models.filter((x) => x !== id)], fallbacks: draft.fallbacks.filter((x) => x !== id) });
  const fallback = (id: string) => set({ fallbacks: draft.fallbacks.includes(id) ? draft.fallbacks.filter((x) => x !== id) : [...draft.fallbacks, id] });
  return (
    <Loaded read={choices.models} what="the model catalogue">
      {(models) =>
        models.length === 0 ? (
          <p className="text-[12px] text-warn">The catalogue offers no model yet: offer one under Configuration, Models.</p>
        ) : (
          <div className="flex flex-col gap-2">
            <span className="text-[11.5px] text-faint">
              In order; the first is the default. Only models cleared for {draft.ceiling} data can be picked.{draft.kind === "agent" ? " A fallback is tried when the default's endpoint fails." : ""}
            </span>
            <div className="flex flex-col divide-y divide-line rounded-md border border-line">
              {models.map((m) => {
                const at = draft.models.indexOf(m.id);
                const cleared = m.cleared_for.includes(draft.ceiling);
                return (
                  <div key={m.id} className="flex flex-wrap items-center gap-3 px-3 py-2">
                    <Checkbox checked={at >= 0} onChange={() => toggle(m.id)} disabled={!cleared && at < 0} aria-label={`Allow ${m.label}`} />
                    <span className="flex min-w-0 grow flex-col">
                      <span className="text-[12.5px] text-fg">
                        {m.label}
                        {at === 0 && <span className="ml-2 text-[11px] text-ok">default</span>}
                        {at > 0 && <span className="ml-2 text-[11px] text-faint">{at + 1}</span>}
                      </span>
                      <span className="text-[11px] text-faint">
                        cleared for {m.cleared_for.join(", ") || "nothing"}
                        {!cleared && <span className="text-warn"> · not cleared for {draft.ceiling}</span>} · {price(m)}
                      </span>
                    </span>
                    {at > 0 && draft.kind === "agent" && (
                      <span className="flex items-center gap-2 text-[12px] text-mist">
                        <Checkbox checked={draft.fallbacks.includes(m.id)} onChange={() => fallback(m.id)} aria-label={`Fall back to ${m.label}`} />
                        {draft.fallbacks.includes(m.id) ? `fallback ${draft.fallbacks.indexOf(m.id) + 1}` : "fallback"}
                      </span>
                    )}
                    {at > 0 && (
                      <Button size="sm" variant="solid" tone="neutral" onClick={() => first(m.id)}>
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

export function ToolsStep({ draft, set, choices }: StepProps) {
  const toggle = (name: string) => set({ grants: draft.grants.includes(name) ? draft.grants.filter((g) => g !== name) : [...draft.grants, name] });
  return (
    <div className="flex flex-col gap-4">
      <Field label="A person approves tool calls at" hint="Answered by a platform admin who did not propose this agent.">
        <Pick<GateAt> size="md" aria-label="Gate at" value={draft.gateAt} onChange={(v) => set({ gateAt: v })} options={GATE_AT} />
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
                    <Mono className="shrink-0 text-[10px] text-ghost">{server}</Mono>
                  </span>
                  {tools
                    .filter((t) => t.server === server)
                    .map((t) => (
                      <label key={t.name} className="flex cursor-pointer items-start gap-2 border-b border-line px-3 py-1.5 last:border-0 hover:bg-raise/40">
                        <input type="checkbox" checked={draft.grants.includes(t.name)} onChange={() => toggle(t.name)} className="mt-0.5 accent-[var(--t-fg)]" aria-label={`Grant ${t.name}`} />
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

export function PromptStep({ draft, set, choices }: StepProps) {
  const rag = draft.stores.length > 0;
  return (
    <div className="flex flex-col gap-4">
      <Loaded read={choices.stores} what="the knowledge stores">
        {(stores) =>
          stores.length ? (
            <Field label="Knowledge stores (optional)" hint="Picking one makes it a RAG app, which answers from the stores instead of a held prompt.">
              <div className="flex flex-wrap gap-x-5 gap-y-1.5 pt-1">
                {stores.map((s) => (
                  <Checkbox key={s} label={s} checked={draft.stores.includes(s)} onChange={() => set({ stores: draft.stores.includes(s) ? draft.stores.filter((x) => x !== s) : [...draft.stores, s] })} />
                ))}
              </div>
            </Field>
          ) : null
        }
      </Loaded>
      {!rag && (
        <>
          <Field label="System prompt (optional)" htmlFor="ob-prompt" hint="Put first on every call; a reply that repeats it is withheld. Every change is a signed version.">
            <Textarea id="ob-prompt" value={draft.systemPrompt} onChange={(v) => set({ systemPrompt: v })} rows={8} />
          </Field>
          <Field label="Answers in the console's chat">
            <Pick size="md" aria-label="Answers in the console's chat" value={draft.answers} onChange={(v) => set({ answers: v })} options={[{ value: "text" as const, label: "Text" }, { value: "blocks" as const, label: "Text and blocks" }]} />
          </Field>
        </>
      )}
    </div>
  );
}

/* ═══════════════════ 6 screening ═══════════════════ */

/**
 * Whether the service refuses monitor mode for this draft, from its own dry run of the bundle with monitor chosen: the
 * service's sentence when it does, "" when it takes it or cannot say (the bundle not served, or another problem first).
 */
function useMonitorRefusal(draft: Draft, choices: Choices): string {
  const [refusal, setRefusal] = useState("");
  const served = choices.bundle?.served === true;
  const key = JSON.stringify({ ...draft, screeningMode: "monitor" });
  useEffect(() => {
    if (!served) return;
    let live = true;
    planBundle(JSON.parse(key) as Draft, choices.presets?.value ?? [], "wizard-monitor-check", "screening")
      .then((p) => live && setRefusal(p.problems.find((x) => x.field === "policy.screening_mode")?.error ?? ""))
      .catch(() => live && setRefusal(""));
    return () => {
      live = false;
    };
  }, [served, key, choices.presets]);
  return served ? refusal : "";
}

export function ScreeningStep({ draft, set, choices }: StepProps) {
  const pick = (screeningMode: ScreeningMode) => set({ screeningMode });
  const refusal = useMonitorRefusal(draft, choices);
  return (
    <div className="flex flex-col gap-4">
      {draft.kind === "agent" ? (
        <Loaded read={choices.presets} what="the screening presets">
          {(presets) => (
            <Field label="Screening preset" hint={draft.preset ? presetHint(Object.keys(presets.find((p) => p.name === draft.preset)?.screening ?? {})) : "Every control blocks what it catches; child safety always blocks."}>
              <Pick size="md" aria-label="Screening preset" value={draft.preset} onChange={(v) => set({ preset: v })} options={[{ value: "", label: "Standard" }, ...presets.map((p) => ({ value: p.name, label: p.label }))]} />
            </Field>
          )}
        </Loaded>
      ) : (
        <p className="text-[12px] text-dim">Presets soften an agent&apos;s controls; an application is screened by the deployment&apos;s controls.</p>
      )}
      <RadioCards<ScreeningMode>
        label="Screening mode"
        value={draft.screeningMode}
        onPick={pick}
        cards={[
          { value: "enforce", title: "Enforce", line: "A verdict that blocks stops the call." },
          { value: "monitor", title: "Monitor", line: "Blocks become flags; the call goes on.", disabled: Boolean(refusal) && draft.screeningMode !== "monitor", why: refusal || undefined },
        ]}
      />
      {refusal ? (
        <p className="text-[12px] text-err" role="alert" title={refusal}>
          Monitor is not available for this {draft.kind === "agent" ? "agent" : "application"} on this service yet; the service refuses it.
        </p>
      ) : (
        <p className="text-[12px] text-dim">Monitor never stops detection: every verdict is still screened, logged and alerted, and child safety still blocks.</p>
      )}
    </div>
  );
}

/* ═══════════════════ 7 limits ═══════════════════ */

export function LimitsStep({ draft, set, choices }: StepProps) {
  const free = unpriced(draft, choices.models?.value ?? null);
  const spending = draft.kind === "agent" ? draft.costPerDay.trim() !== "" : draft.budget.trim() !== "";
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Requests a minute" htmlFor="ob-rpm">
          <Input id="ob-rpm" value={draft.rpm} onChange={(v) => set({ rpm: v })} placeholder="no limit" mono />
        </Field>
        {draft.kind === "agent" ? (
          <>
            <Field label="Tokens a day" htmlFor="ob-tokens">
              <Input id="ob-tokens" value={draft.tokensPerDay} onChange={(v) => set({ tokensPerDay: v })} placeholder="no limit" mono />
            </Field>
            <Field label="Dollars a day" htmlFor="ob-cost" hint="Over the last 24 hours of its calls.">
              <Input id="ob-cost" value={draft.costPerDay} onChange={(v) => set({ costPerDay: v })} placeholder="no limit" mono />
            </Field>
          </>
        ) : (
          <>
            <Field label="Budget (USD)" htmlFor="ob-budget">
              <Input id="ob-budget" value={draft.budget} onChange={(v) => set({ budget: v })} placeholder="none" mono />
            </Field>
            <Field label="Per" hint="UTC calendar periods; a week starts Monday.">
              <Pick size="md" aria-label="Budget period" value={draft.budgetPeriod} onChange={(v) => set({ budgetPeriod: v })} options={[{ value: "day" as const, label: "day" }, { value: "week" as const, label: "week" }, { value: "month" as const, label: "month" }]} />
            </Field>
          </>
        )}
      </div>
      {spending && free.length > 0 && <p className="text-[12px] text-warn">With a spending limit, calls on models with no price set are refused: {free.join(", ")}.</p>}
    </div>
  );
}
