"use client";
import { RUNS_HIDDEN } from "@/lib/runs-hidden";
import { useWaits, waitsWords } from "@/lib/use-waits";
import { BlockAsk } from "./apps/unblock";
import { RunLimitLine } from "./apps/run-limit-line";
import { dailyLimitOf, setElsewhere, type DailyLimit } from "@/lib/daily-limit";
import { errorText, request } from "@/lib/api/client";
import { Failure } from "./pending";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useMachineOrigin, useSession } from "@/lib/use-session";
import { machineAddress, machineLine } from "@/lib/site";
import { Button, IconButton, Mono, Status, TableScroll, Tag, useGate } from "./ui";
import { Pick, PickMany } from "./select";
import { Code, CopyButton } from "./code";
import { DrillModal } from "./drill";
import { Choice, ScreeningProfile } from "./screening-profile";
import { ApproveDialog } from "./apps/rule-mode";
import { TryPolicy } from "./try-policy";
import { toolChangesIn } from "@/lib/tool-changes";
import { useMayApprove } from "@/lib/may-answer";
import { modeName, ruleModeOf } from "@/lib/rule-mode";
import type { ScreeningMode } from "@/lib/api/security-ui";
import { DiagnoseBlocks } from "./diagnose-blocks";
import { ReplyScreening } from "./reply-screening";
import { GateApprovers } from "./gate-approvers";
import { ChangeLink, OpenChanges, ProposalNote } from "./policy";
import {
  A2A_STEPS,
  PATHS,
  readA2AOrigin,
  FRAMEWORK_BY_ID,
  LANGUAGES,
  MODE_META,
  RECORDED,
  SHOWN_ON,
  SNIPPETS,
  type AgentLimits,
  type AttachMode,
  type AttachedAgent,
  type AttachedRow,
  type SnippetLanguage,
} from "@/lib/attached";
import { approveAttached, attachableTools, listAttached, setAttachedPolicy, type AttachedList, type AttachedPatch } from "@/lib/api/l2";
import { proposePolicyChange, type PolicyChange } from "@/lib/api/l9";
import { RetireDialog } from "./apps/retire";
import { attachedSplit, effectiveAt, effectiveProblem, proposedLine } from "@/lib/policy";
import { limitsRead, movedTo, nowOf } from "@/lib/limits-page";
import { GATE_OPTIONS, LIMITS, limitProblem, limitWords, modelOptions, modelWords, routingProblem, type Catalogue } from "@/lib/agent-policy-view";
import { waits } from "@/components/inbox/waiting";
import { setBlock } from "@/lib/waiting";

/**
 * Third-party agents: how one attaches, and which ones have.
 *
 * The manual (the Python and TypeScript SDKs, or the gateway and broker
 * route for an agent whose code cannot change) sits behind "Show the code",
 * so the panel opens on the registry. A row's policy opens in a dialog over
 * it (AgentPolicyEditor, also opened from the agent's own record). Attaching
 * is the onboarding wizard's (/onboarding), which shows the new agent's key
 * once with the snippet to paste. The registry is every attached agent with
 * its approval, its policy and its activity.
 *
 * An attachment waits for a second person's approval before its key works.
 * Until then its policy editor saves every field at once (and whoever saves
 * it cannot approve it); after approval the grants, the gate, routing and
 * limits go to review as a policy change, and so does screening (with the
 * injection alias, which only the screening section writes). The block
 * still saves at once.
 */

const MODES: AttachMode[] = ["sdk", "a2a"];

/** What the editor's own Save carries: the gate, the tools, routing and limits. Screening and the sections below it save on their own. */
interface PolicyDraft {
  grants: string[];
  gate_at: AttachedAgent["gate_at"];
  secret_name: string;
  model: string;
  models: string[];
  fallbacks: string[];
  limits: AgentLimits;
}

/** A limit as typed: null is Saros's default. */
type LimitText = Record<keyof AgentLimits, string | null>;

const draftOf = (a: AttachedAgent): PolicyDraft => ({
  grants: a.grants,
  gate_at: a.gate_at,
  secret_name: a.secret_name ?? "",
  model: a.model ?? "",
  models: a.models ?? [],
  fallbacks: a.fallbacks ?? [],
  limits: a.limits ?? {},
});
const limitTextOf = (l: AgentLimits = {}): LimitText =>
  Object.fromEntries(LIMITS.map(({ name }) => [name, typeof l[name] === "number" ? String(l[name]) : null])) as LimitText;

/** The limits a typed set means: a valid number for each limit set, nothing for the default or a number not yet valid. */
function limitsOf(text: LimitText): AgentLimits {
  const out: AgentLimits = {};
  for (const { name, whole } of LIMITS) {
    const t = text[name];
    if (t !== null && !limitProblem(t, whole)) out[name] = Number(t);
  }
  return out;
}

const fieldLabel = "text-[11.5px] font-medium text-dim";

/**
 * The agent asks for `auto` or a tier and the platform picks: the default, what it may name, what is tried when a
 * model fails, and its limits. Every model is picked from the deployment's offer (GET /api/config); a name the
 * deployment no longer offers stays, marked, so a save never drops it unseen.
 */
function ModelRouting({ draft, onChange, catalogue, catalogueError, limitText, onLimitText, restrict, onRestrict, daily, onDaily, unread }: {
  /** Its stored limits can't be read: a save sets them again. */
  unread: boolean;
  /** The daily limit, when it stands under Run limits: shown here, changed there. */
  daily: DailyLimit | null;
  onDaily: () => void;
  draft: PolicyDraft;
  /** "Only these" chosen for the models it may name (an empty list means any offered). */
  restrict: boolean;
  onRestrict: (r: boolean) => void;
  onChange: (update: (d: PolicyDraft) => PolicyDraft) => void;
  /** null while it is read. */
  catalogue: Catalogue | null;
  /** Why the deployment's models were not read: the pickers are then off, saying so. */
  catalogueError: string;
  limitText: LimitText;
  onLimitText: (t: LimitText) => void;
}) {
  const stored = [draft.model, ...draft.models, ...draft.fallbacks];
  // Unread, the agent's own choices stay shown as they are, never as "none" or the deployment's default.
  const offered = catalogue ? modelOptions(catalogue, stored) : [...new Set(stored.filter(Boolean))].map((m) => ({ value: m, label: m }));
  // With an allow-list, the default and the fallbacks come from it (the service refuses any other).
  const allowed = draft.models.length ? offered.filter((o) => draft.models.includes(o.value)) : offered;
  const off = !catalogue;
  const why = catalogueError ? "The models could not be read, so routing cannot be changed here." : "";
  const problem = routingProblem(draft);
  const moveFallback = (i: number, by: number) =>
    onChange((d) => {
      const f = [...d.fallbacks];
      const [x] = f.splice(i, 1);
      f.splice(i + by, 0, x);
      return { ...d, fallbacks: f };
    });
  const fallbackChoices = allowed.filter((o) => !draft.fallbacks.includes(o.value));
  return (
    <section aria-label="Models and limits" className="flex flex-col gap-3 rounded-sm border border-line">
      <div className="flex flex-wrap items-baseline gap-x-3 border-b border-line bg-raise/55 px-3 py-2">
        <span className="text-[12.5px] font-semibold text-fg">Models and limits</span>
        <span className="text-[11.5px] text-dim">
          The agent asks for <Mono className="text-[10.5px]">auto</Mono> or a tier; the platform picks the model.
        </span>
      </div>
      {catalogueError && (
        <div className="px-3">
          <Failure inline what="The models and tiers could not be read" message={catalogueError} />
        </div>
      )}
      <div className="grid gap-x-5 gap-y-4 px-3 md:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <span className={fieldLabel}>Default model</span>
          <Pick
            value={draft.model}
            onChange={(v) => onChange((d) => ({ ...d, model: v }))}
            options={[{ value: "", label: "The deployment's default" }, ...allowed]}
            loading={!catalogue && !catalogueError}
            disabled={Boolean(catalogueError)}
            aria-label="Default model"
          />
          {why && <span className="text-[11px] text-dim">{why}</span>}
        </div>
        <div className="flex flex-col gap-1.5">
          <span className={fieldLabel}>Models it may name</span>
          <span className="flex flex-wrap items-center gap-2">
            <Choice
              label="Models it may name"
              value={restrict ? "only" : "any"}
              disabled={off}
              options={[
                { value: "any", label: "Any offered" },
                { value: "only", label: "Only these" },
              ]}
              onChange={(v) => {
                onRestrict(v === "only");
                if (v === "any") onChange((d) => ({ ...d, models: [] }));
              }}
            />
            {restrict && (
              <span className="min-w-[200px] grow">
                <PickMany values={draft.models} onChange={(v) => onChange((d) => ({ ...d, models: v }))} options={offered} placeholder="Pick one or more" disabled={off} aria-label="Models it may name" />
              </span>
            )}
          </span>
          {restrict && !draft.models.length && <span className="text-[11px] text-warn">Pick at least one, or choose Any offered.</span>}
          {why && <span className="text-[11px] text-dim">{why}</span>}
        </div>
        <div className="flex flex-col gap-1.5 md:col-span-2">
          <span className={fieldLabel}>If a model fails, try in order</span>
          {draft.fallbacks.length === 0 && <span className="text-[12.5px] text-fg">Nothing else: the call fails.</span>}
          {draft.fallbacks.length > 0 && (
            <ol className="m-0 flex list-none flex-col gap-1 p-0" aria-label="Fallbacks in order">
              {draft.fallbacks.map((f, i) => (
                <li key={f} className="flex items-center gap-2 rounded-md border border-line px-2 py-1">
                  <span className="tnum w-4 text-right text-[11.5px] text-dim">{i + 1}</span>
                  <span className="min-w-0 grow truncate text-[12.5px] text-fg">{modelWords(f, catalogue)}</span>
                  {i > 0 && (
                    <IconButton size="sm" label={`Try ${f} earlier`} disabled={off} onClick={() => moveFallback(i, -1)}>
                      &uarr;
                    </IconButton>
                  )}
                  {i < draft.fallbacks.length - 1 && (
                    <IconButton size="sm" label={`Try ${f} later`} disabled={off} onClick={() => moveFallback(i, 1)}>
                      &darr;
                    </IconButton>
                  )}
                  <IconButton size="sm" label={`Remove ${f}`} disabled={off} onClick={() => onChange((d) => ({ ...d, fallbacks: d.fallbacks.filter((x) => x !== f) }))}>
                    &times;
                  </IconButton>
                </li>
              ))}
            </ol>
          )}
          {why && <span className="text-[11px] text-dim">{why}</span>}
          {catalogue && fallbackChoices.length > 0 && (
            <span className="block w-full max-w-[320px]">
              <Pick value="" onChange={(v) => v && onChange((d) => ({ ...d, fallbacks: [...d.fallbacks, v] }))} options={[{ value: "", label: "Add a model or tier…" }, ...fallbackChoices]} aria-label="Add a fallback" />
            </span>
          )}
        </div>
        {problem && <span className="text-[11.5px] text-err md:col-span-2">{problem}</span>}
      </div>
      <div className="grid gap-x-5 gap-y-3 border-t border-line px-3 pt-3 pb-3 sm:grid-cols-3">
        {unread && <span role="alert" className="text-[11.5px] text-err sm:col-span-3">The stored limits can&apos;t be read, so its calls are refused. Saving sets them again.</span>}
        {LIMITS.map(({ name, label, whole }) => {
          const t = limitText[name];
          const bad = t === null ? "" : limitProblem(t, whole);
          return (
            <div key={name} className="flex flex-col gap-1.5" data-limit={name}>
              <span className={fieldLabel}>{label}</span>
              {name === "cost_per_day_usd" && daily ? (
                <RunLimitLine daily={daily} onChanged={onDaily} />
              ) : (
              <span className="flex flex-wrap items-center gap-2">
                <Choice
                  label={label}
                  value={t === null ? "none" : "set"}
                  options={[
                    { value: "none", label: "Saros's default" },
                    { value: "set", label: "Limit" },
                  ]}
                  onChange={(v) => onLimitText({ ...limitText, [name]: v === "none" ? null : (t ?? "") })}
                />
                {t !== null && (
                  <input
                    type="number"
                    inputMode={whole ? "numeric" : "decimal"}
                    min={whole ? 1 : 0.01}
                    step={whole ? 1 : 0.01}
                    value={t}
                    autoFocus={t === ""}
                    aria-label={`${label}, the limit`}
                    aria-invalid={Boolean(bad) || undefined}
                    onChange={(e) => onLimitText({ ...limitText, [name]: e.target.value })}
                    className={`focusable h-8 w-[110px] rounded-md border bg-surface px-2.5 font-mono text-[12px] text-fg ${bad ? "border-err" : "border-line-strong"}`}
                  />
                )}
              </span>
              )}
              {bad && <span className="text-[11px] text-err">{bad}</span>}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** Why the editor's Save cannot run now, said beside it; "" when it can. */
function draftProblem(d: PolicyDraft, text: LimitText, restrictEmpty: boolean): string {
  const limit = LIMITS.map(({ name, whole, label }) => (text[name] === null ? "" : limitProblem(text[name] ?? "", whole) && `${label}: ${limitProblem(text[name] ?? "", whole)}`)).find(Boolean);
  return limit || routingProblem(d) || (restrictEmpty ? "Pick the models it may name, or choose Any offered." : "");
}

/**
 * One attached agent's policy editor, in a modal: the gate and the tools granted, models and limits, then screening
 * and the sections that save on their own. Before approval its Save sends every field at once (and whoever saves it
 * cannot approve it); after, the gate, grants, routing and limits go to review as a policy change.
 */
export function AgentPolicyEditor({ agent, onClose, onSaved }: { agent: AttachedRow; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const [draft, setDraft] = useState<PolicyDraft>(() => draftOf(agent));
  const [limitText, setLimitText] = useState<LimitText>(() => limitTextOf(agent.limits));
  const [restrict, setRestrict] = useState((agent.models ?? []).length > 0);
  const [catalogue, setCatalogue] = useState<Catalogue | null>(null);
  const [catalogueError, setCatalogueError] = useState("");
  const [registry, setRegistry] = useState<{ name: string; server: string; label: string; tool: string; description: string; risk: string }[] | null>(null);
  /** Why the tools on offer were not read; the grant list says so instead of "none on offer". */
  const [registryError, setRegistryError] = useState("");
  const [saving, setSaving] = useState(false);
  const [policyError, setPolicyError] = useState("");
  /** Why grants or the gate should change, and when: a policy change carries both. */
  const [reason, setReason] = useState("");
  const [effective, setEffective] = useState("");
  const [proposed, setProposed] = useState<PolicyChange | null>(null);
  const [proposals, setProposals] = useState(0);
  const [screeningDirty, setScreeningDirty] = useState(false);
  const onScreeningDirty = useCallback((d: boolean) => setScreeningDirty(d), []);
  const gate = useGate("configure");
  const waits = useWaits("policy", "loosen");
  const awaiting = agent.approval?.state !== "approved";
  const stated = dailyLimitOf((agent as AttachedRow & { daily_limit?: unknown }).daily_limit);
  const elsewhere = setElsewhere(stated) ? stated : null;

  useEffect(() => {
    let live = true;
    attachableTools()
      .then((t) => live && (setRegistry(t), setRegistryError("")))
      .catch((e) => live && setRegistryError((e as Error).message));
    request("/api/config")
      .then(async (r) => {
        const c = await r.json().catch(() => null);
        if (!r.ok || !c) throw new Error(r.ok ? "the answer could not be read" : errorText(c, r, "GET", "/api/config"));
        return c as { models?: { id: string }[]; class_defaults?: Record<string, string> };
      })
      .then((c) => {
        if (!live) return;
        setCatalogue({ models: (c.models ?? []).map((m) => m.id), tiers: c.class_defaults ?? {} });
        setCatalogueError("");
      })
      .catch((e) => live && setCatalogueError((e as Error).message));
    return () => {
      live = false;
    };
  }, []);

  const withLimits = { ...draft, limits: limitsOf(limitText) };
  // The injection alias is the screening section's: this Save never sends it, so it cannot undo what that section saved.
  const split = attachedSplit(agent, { ...withLimits, injection: agent.injection });
  const reviewing = !awaiting && Object.keys(split.reviewed).length > 0;
  const restrictEmpty = restrict && !draft.models.length;
  const blocked = draftProblem(withLimits, limitText, restrictEmpty) || effectiveProblem(effective);

  /** Refused because a limit moved since this opened: say which, read the agent again, and keep what was typed. */
  const refused = async (e: unknown) => {
    const moved = movedTo(e);
    if (!moved) return setPolicyError((e as Error).message);
    const limit = LIMITS.find(({ name }) => moved.field.endsWith(name));
    const now = nowOf(moved.now).value;
    setPolicyError(`Someone changed this policy's limits since you opened it.${limit ? ` ${limit.label} is now ${now === null ? "the default" : limitWords(limit.name, now)}.` : ""} Your numbers are kept: save again to replace them.`);
    await onSaved();
  };

  const savePolicy = async () => {
    setPolicyError("");
    if (awaiting) {
      const { grants, gate_at, model, models, fallbacks, limits } = withLimits;
      setSaving(true);
      try {
        await setAttachedPolicy({ id: agent.id, grants, gate_at, model, models, fallbacks, limits: limits as Record<string, number>, read: limitsRead(agent.limits as Record<string, unknown> | undefined) });
        await onSaved();
        onClose();
      } catch (e) {
        await refused(e);
      } finally {
        setSaving(false);
      }
      return;
    }
    const { reviewed: proposal, direct } = split;
    if (reviewing && !reason.trim()) return setPolicyError("Say why: the reason stays on the change.");
    setSaving(true);
    try {
      if (Object.keys(direct).length) {
        await setAttachedPolicy({ id: agent.id, ...(direct as Omit<AttachedPatch, "id">) });
        await onSaved();
      }
      if (!reviewing) return onClose();
      const made = await proposePolicyChange({ target: { kind: "attached", id: agent.id }, proposed: proposal, effective_at: effectiveAt(effective), reason: reason.trim(), ...("limits" in proposal ? { read: limitsRead(agent.limits as Record<string, unknown> | undefined) } : {}) });
      if (made.state === "applied") {
        // In force already: the record is read again and shows it.
        await onSaved();
        return onClose();
      }
      setProposed(made);
      // Proposed is not applied: the editor goes back to the rules as they stand, and the proposal waits above it.
      setDraft(draftOf(agent));
      setLimitText(limitTextOf(agent.limits));
      setRestrict((agent.models ?? []).length > 0);
      setReason("");
      setEffective("");
      setProposals((n) => n + 1);
      // The page behind says what waits.
      void onSaved();
    } catch (e) {
      await refused(e);
    } finally {
      setSaving(false);
    }
  };

  const servers = [...new Map((registry ?? []).map((t) => [t.server, t.label])).entries()];
  const toggle = (name: string) => setDraft((d) => ({ ...d, grants: d.grants.includes(name) ? d.grants.filter((g) => g !== name) : [...d.grants, name] }));

  return (
    <DrillModal
      title={`Policy for ${agent.name}`}
      subtitle={awaiting ? `Waiting for approval: saves at once${waits ? ", and whoever saves it cannot approve it" : ""}.` : waits === false ? "Changes apply at once." : `A tighter policy applies at once. Any other change ${waitsWords(waits)}.`}
      size="xl"
      onClose={() => {
        if (!saving) onClose();
      }}
    >
      <div className="flex flex-col gap-4 p-4">
        {!awaiting && <OpenChanges target={{ kind: "attached", id: agent.id }} tick={proposals} />}
        {proposed && (
          <ChangeLink id={proposed.id} className="focusable w-fit rounded-sm text-[11.5px] text-ok hover:underline">
            {proposedLine(proposed)}
          </ChangeLink>
        )}
        <section aria-label="Gate and tools" className="flex flex-col gap-3 rounded-sm border border-line">
          <div className="flex flex-wrap items-baseline gap-x-3 border-b border-line bg-raise/55 px-3 py-2">
            <span className="text-[12.5px] font-semibold text-fg">Gate and tools</span>
            <span className="text-[11.5px] text-dim">Starts with nothing granted; agent.invoke cannot be granted.</span>
          </div>
          <div className="flex flex-wrap items-center gap-3 px-3">
            <span className={fieldLabel}>A person approves calls at</span>
            <span className="block w-[200px]">
              <Pick value={draft.gate_at} onChange={(v) => setDraft((d) => ({ ...d, gate_at: v }))} options={GATE_OPTIONS} aria-label="Gate at" />
            </span>
          </div>
          <div className="grid items-start gap-2 px-3 pb-3 sm:grid-cols-2 xl:grid-cols-3">
            {servers.map(([server, label]) => (
              <div key={server} className="flex flex-col overflow-hidden rounded-sm border border-line">
                <span className="flex items-center gap-2 border-b border-line bg-raise/55 px-3 py-1.5">
                  <span className="min-w-0 truncate text-[11.5px] font-semibold text-fg">{label}</span>
                  <Mono className="shrink-0 text-[10px] text-faint">{server}</Mono>
                </span>
                {(registry ?? []).filter((t) => t.server === server).map((t) => (
                  <label key={t.name} className="flex cursor-pointer items-start gap-2 border-b border-line px-3 py-1.5 last:border-0 hover:bg-raise/40">
                    <input type="checkbox" checked={draft.grants.includes(t.name)} onChange={() => toggle(t.name)} className="mt-0.5 accent-[var(--t-fg)]" />
                    <span className="flex min-w-0 flex-col">
                      <span className="flex items-center gap-1.5">
                        <Mono className="text-[11px] text-fg">{t.tool}</Mono>
                        <Tag tone={t.risk === "read" ? "ok" : t.risk === "destructive" ? "err" : "warn"}>{t.risk}</Tag>
                      </span>
                      <span className="line-clamp-1 text-[10.5px] text-dim" title={t.description}>{t.description}</span>
                    </span>
                  </label>
                ))}
              </div>
            ))}
            {registryError ? (
              <span className="sm:col-span-2 xl:col-span-3"><Failure inline what="The tools on offer could not be read" message={registryError} /></span>
            ) : registry === null ? (
              <span className="text-[11.5px] text-faint">Reading the tools on offer…</span>
            ) : (
              registry.length === 0 && <span className="text-[11.5px] text-dim">No tool is on offer yet.</span>
            )}
          </div>
        </section>
        <ModelRouting draft={draft} onChange={setDraft} catalogue={catalogue} catalogueError={catalogueError} limitText={limitText} onLimitText={setLimitText} restrict={restrict} onRestrict={setRestrict} daily={awaiting ? null : elsewhere} onDaily={() => void onSaved()} unread={agent.limits_unread === true} />
        {!awaiting && <TryPolicy id={agent.id} proposed={split.reviewed} />}
        {reviewing && <ProposalNote reason={reason} onReason={setReason} effective={effective} onEffective={setEffective} />}
        <ScreeningProfile agent={agent} awaiting={awaiting} onSaved={onSaved} onDirty={onScreeningDirty} />
        <DiagnoseBlocks agent={agent} awaiting={awaiting} onSaved={onSaved} />
        <ReplyScreening agent={agent} awaiting={awaiting} onSaved={onSaved} />
        <GateApprovers agent={agent} awaiting={awaiting} onSaved={onSaved} />
        {/* Save submits the gate, tools, routing and limits: it stays in reach at the foot of the modal while they scroll. */}
        <div className="sticky bottom-0 z-[1] -mx-4 -mb-4 flex flex-wrap items-center justify-end gap-x-3 gap-y-1 border-t border-line bg-surface px-4 py-3">
          <span className="mr-auto min-w-0 basis-full text-[11.5px] sm:basis-auto">
            {/* A refused save, or why Save cannot run, is said here beside the button. */}
            {policyError ? (
              <span className="text-err">{policyError}</span>
            ) : blocked ? (
              <span className="text-err">{blocked}</span>
            ) : gate.off ? (
              <span className="text-dim">{gate.why}</span>
            ) : screeningDirty ? (
              <span className="text-warn">Screening has changes: save them in its section.</span>
            ) : (
              <span className="text-dim">Saves the gate, tools, models and limits.</span>
            )}
          </span>
          <Button size="sm" variant="solid" tone="neutral" disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" variant="solid" tone="ink" permission="configure" loading={saving} disabled={Boolean(blocked)} title={blocked || undefined} onClick={savePolicy}>
            {/* The service decides whether a change waits (a lower limit never does): the line at the top says the rule. */}
            Save
          </Button>
        </div>
      </div>
    </DrillModal>
  );
}

/** An approved agent's standing: how its content and risk rules apply. */
function RuleStatus({ a }: { a: AttachedRow }) {
  const rule = ruleModeOf(a);
  if (!rule) return <Status tone="ok">approved</Status>;
  return <Status tone={rule.mode === "enforce" ? "ok" : rule.mode === "monitor" ? "queue" : "warn"}>{modeName(rule.mode)}</Status>;
}

function ago(iso: string | null): string {
  if (!iso) return "never";
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const h = Math.round(mins / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

function money(n: number | null, runs: number): string {
  if (n === null) return "no price set";
  if (!runs) return "—";
  return n < 0.01 ? "<$0.01" : `$${n.toFixed(2)}`;
}

function host(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function Seg<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { id: T; label: string }[] }) {
  return (
    <div role="radiogroup" className="inline-flex items-center gap-px rounded-md border border-line bg-raise p-px">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={value === o.id}
          onClick={() => onChange(o.id)}
          className={`focusable cursor-pointer rounded-sm px-2.5 py-1 text-[12px] whitespace-nowrap transition-colors duration-100 max-sm:py-[7px] ${
            value === o.id ? "bg-surface font-medium text-fg shadow-[var(--shadow-1)]" : "text-faint hover:text-dim"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** In place of a snippet that names a door, where the deployment names no machine origin (or the session is still read). */
function NoMachineCode({ machine, consequence, className = "" }: { machine: string | null | undefined; consequence: string; className?: string }) {
  return (
    <p className={`px-4 py-3 text-[11.5px] leading-[1.55] ${machine === undefined ? "text-faint" : "text-warn"} ${className}`}>
      {machineLine(machine, "", consequence)}
    </p>
  );
}

type A2AOrigin = { origin: string | null; problem: string } | { failed: string } | null;

/**
 * The factory's own A2A card, and which setting its address comes from: A2A_PUBLIC_URL, the address peers reach this
 * platform at and sign their requests for, when the backend names it; else the machine origin, said as such.
 */
function CardLine({ a2a, machine }: { a2a: A2AOrigin; machine: string | null | undefined }) {
  const mono = "text-[10.5px]";
  if (!a2a || machine === undefined) return <>Reading the card address&hellip;</>;
  if ("origin" in a2a && a2a.origin) {
    return (
      <>
        The platform&rsquo;s card: <Mono className={mono}>{a2a.origin + PATHS.card}</Mono>.
      </>
    );
  }
  // The platform's own reason when A2A_PUBLIC_URL is not set: the card is not served until it is.
  const why = "failed" in a2a ? `whether A2A_PUBLIC_URL is set could not be read: ${a2a.failed}` : a2a.problem || "A2A_PUBLIC_URL is not set, so no card is served";
  if (machine) {
    return (
      <>
        The platform&rsquo;s card: <Mono className={mono}>{machine + PATHS.card}</Mono>; {why}.
      </>
    );
  }
  return <>No peer address is set (A2A_PUBLIC_URL or PUBLIC_API_URL).</>;
}

/* ═══════════════════ the panel body ═══════════════════ */

/**
 * Every attached agent: the way in (the code, folded away), then the register with each agent's approval, policy and
 * activity. One agent's own record (Apps and agents, its Policy and prompts tab) draws apps/agent-policy.tsx instead.
 */
export function AttachedAgents({ onLoaded }: { onLoaded?: (agents: AttachedAgent[], store: string) => void }) {
  const [agents, setAgents] = useState<AttachedAgent[] | null>(null);
  const [store, setStore] = useState("");
  /** Why the register's read failed, when it did: shown in place of the register and its counts. */
  const [unread, setUnread] = useState("");
  const [mode, setMode] = useState<AttachMode>("sdk");
  const [language, setLanguage] = useState<SnippetLanguage>("python");
  const { session } = useSession();
  /** The install line, the snippets and the setup steps are folded away until asked for. */
  const [code, setCode] = useState(false);
  /** The origin the agent calls the platform at (the session's machineOrigin), never the console's own. */
  const machine = useMachineOrigin();
  const unreachable = "an attached agent cannot reach the platform";
  /** Where peers reach this platform over A2A (A2A_PUBLIC_URL), as `GET /api/a2a` answers it; read when the code is first shown. */
  const [a2a, setA2a] = useState<A2AOrigin>(null);

  const [error, setError] = useState("");
  /** The agent whose retirement is asked (the register's retire door: a reason and a replacement). */
  const [confirming, setConfirming] = useState("");
  const [unblocking, setUnblocking] = useState("");
  const [editing, setEditing] = useState("");
  const [saving, setSaving] = useState(false);

  const shown = (d: Pick<AttachedList, "agents" | "store">) => {
    // Every row is as the door answers it: its activity is what the backend measured from the run record.
    const list = d.agents as AttachedAgent[];
    setAgents(list);
    setStore(d.store);
    onLoaded?.(list, d.store);
  };
  const load = () =>
    listAttached()
      .then((d) => {
        setUnread("");
        shown(d);
      })
      // A refusal is shown as the failure it is, never as an empty register.
      .catch((e) => {
        setUnread((e as Error).message);
        shown({ agents: [], store: "" });
      });
  useEffect(() => {
    if (!code || a2a) return;
    readA2AOrigin()
      .then(setA2a)
      .catch((e) => setA2a({ failed: (e as Error).message }));
  }, [code, a2a]);
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Block and unblock save at once; a refusal stays on the page. */
  const patch = async (id: string, body: Omit<AttachedPatch, "id">, why = ""): Promise<boolean> => {
    setSaving(true);
    setError("");
    try {
      if (typeof body.blocked === "boolean") waits(await setBlock("agent", id, body.blocked, why));
      else await setAttachedPolicy({ id, ...body });
      await load();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setSaving(false);
    }
  };

  const awaiting = (a: AttachedRow) => a.approval?.state !== "approved";
  /** Why this person may not approve an agent, in the service's words; "" when they may. */
  const barredFrom = useMayApprove("workload", (agents ?? []).some(awaiting), agents);

  /** The agent whose approval dialog is open: the approver chooses how its rules apply there. */
  const [approving, setApproving] = useState<AttachedRow | null>(null);
  const approve = async (a: AttachedRow, mode: ScreeningMode) => {
    setError("");
    await approveAttached(a.id, a.policy_digest ?? a.approval?.digest ?? "", mode, dailyLimitOf((a as AttachedRow & { daily_limit?: unknown }).daily_limit)?.amount_usd, toolChangesIn(a));
    await load();
  };

  /* The snippet names a placeholder agent and key: an agent's own id and key are shown once, by the onboarding wizard. */
  const ctx = useMemo(() => ({ agent: "my-agent", key: "", origin: machine ?? "" }), [machine]);



  /** The agent whose policy editor is open. */
  const policyAgent = editing ? (agents ?? []).find((x) => x.id === editing) ?? null : null;

  const counts = {
    total: agents?.length ?? 0,
    sdk: agents?.filter((a) => a.mode === "sdk").length ?? 0,
    a2a: agents?.filter((a) => a.mode === "a2a").length ?? 0,
  };

  return (
    <div className="flex flex-col">
      {approving && <ApproveDialog app={approving.id} name={approving.name || approving.id} asked={ruleModeOf(approving)?.mode ?? null} changes={toolChangesIn(approving)} line="Approved exactly as its policy stands now; its key works from then." onApprove={(m) => approve(approving, m)} onClose={() => setApproving(null)} />}
      {/* ── the way in ── */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-4 py-2.5">
        <Seg value={mode} onChange={setMode} options={MODES.map((m) => ({ id: m, label: MODE_META[m].label }))} />
        <span className="min-w-0 max-w-[62ch] text-[11px] leading-[1.5] text-faint">{MODE_META[mode].blurb}</span>
        <span className="grow" />
        <span className="tnum whitespace-nowrap text-[10.5px] text-ghost">
          {unread ? "" : agents ? `${counts.total} attached · ${counts.sdk} over the SDK · ${counts.a2a} over A2A` : "reading the registry…"}
        </span>
        <Button size="sm" variant="solid" tone="neutral" onClick={() => setCode(!code)}>
          {code ? "Hide the code" : "Show the code"}
        </Button>
        <Button size="sm" variant="solid" tone="ink" permission="configure" disabled={store === "db unreachable"} href="/workloads?onboard=1&kind=agent">
          Onboard an agent
        </Button>
      </div>

      {/* Approve and Block refuse here. */}
      {error && <p className="border-b border-line px-4 py-2 text-[11px] text-err">{error}</p>}

      {!code ? null : mode === "sdk" ? (
        <div className="grid gap-px bg-line lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
          <div className="flex min-w-0 flex-col bg-surface">
            <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-2">
              <Seg value={language} onChange={setLanguage} options={LANGUAGES.map((l) => ({ id: l.id, label: l.label }))} />
              <Mono className="min-w-0 truncate text-[10.5px] text-faint">{LANGUAGES.find((l) => l.id === language)?.install}</Mono>
              <span className="grow" />
              {machine && <CopyButton text={SNIPPETS[language](ctx)} />}
            </div>
            {machine ? <Code text={SNIPPETS[language](ctx)} lang={language} /> : <NoMachineCode machine={machine} consequence={unreachable} />}
            {machine && (
              <span className="border-t border-line px-4 py-2.5 text-[11px] leading-[1.55] text-faint">
                Runs open at <Mono className="text-[10.5px]">{machineAddress(machine, PATHS.ingest)}</Mono>.
              </span>
            )}
          </div>
          <div className="flex min-w-0 flex-col bg-surface">
            <span className="border-b border-line px-4 py-2 text-[10.5px] text-ghost">What the factory records</span>
            {RECORDED.map((r) => (
              <span key={r.kind} className="flex items-start gap-3 border-b border-line px-4 py-2">
                <Mono className="w-[168px] shrink-0 pt-px text-[10.5px] text-fg">{r.kind}</Mono>
                <span className="min-w-0 grow text-[11px] leading-[1.5] text-faint">{r.what}</span>
              </span>
            ))}
            <span className="border-b border-line px-4 py-2 text-[10.5px] text-ghost">Where it then shows</span>
            {SHOWN_ON.map((s) => (
              <span key={s.page} className="flex items-start gap-3 border-b border-line px-4 py-2 last:border-0">
                <span className="w-[168px] shrink-0 text-[11.5px] text-fg">{s.page}</span>
                <span className="min-w-0 grow text-[11px] leading-[1.5] text-faint">{s.what}</span>
              </span>
            ))}
          </div>
        </div>
      ) : (
        <div className="grid gap-px bg-line lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
          <div className="flex min-w-0 flex-col bg-surface">
            {A2A_STEPS.map((s, i) => (
              <div key={s.title} className="flex flex-col border-b border-line last:border-0">
                <div className="flex items-start gap-3 px-4 pt-3 pb-2">
                  <span className="grid size-5 shrink-0 place-items-center rounded-sm bg-ink text-[10.5px] font-semibold text-on-ink">{i + 1}</span>
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-[12px] font-semibold text-fg">{s.title}</span>
                    <span className="max-w-[78ch] text-[11px] leading-[1.55] text-faint">{s.body}</span>
                  </span>
                  <span className="grow" />
                  {s.snippet && (machine || !s.machine) && <CopyButton text={s.snippet(ctx)} />}
                </div>
                {s.snippet && (machine || !s.machine) && <Code text={s.snippet(ctx)} lang={s.lang ?? "http"} className="border-t border-line bg-raise/40" />}
                {s.snippet && s.machine && !machine && <NoMachineCode machine={machine} consequence={unreachable} className="border-t border-line" />}
              </div>
            ))}
          </div>
          <div className="flex min-w-0 flex-col bg-surface">
            <span className="border-b border-line px-4 py-2 text-[10.5px] text-ghost">Checked at the gateway and the broker</span>
            {[
              { k: "Capability", v: "an ungranted tool is refused, and the refusal recorded" },
              { k: "Scope", v: "the argument values a granted tool may be called with" },
              { k: "Taint", v: "after untrusted output, no outside-acting tool runs in that run" },
              { k: "Gates", v: "a call at or above the gate risk waits for a person" },
              { k: "Injection", v: "where the screener answers, prompts are screened before they reach the model" },
              { k: "Stop", v: "a stopped run's next call is refused" },
              { k: "Cost", v: "every completion priced; a model with no price shows unpriced" },
            ].map((r) => (
              <span key={r.k} className="flex items-start gap-3 border-b border-line px-4 py-2">
                <span className="w-[92px] shrink-0 text-[11.5px] text-fg">{r.k}</span>
                <span className="min-w-0 grow text-[11px] leading-[1.5] text-faint">{r.v}</span>
              </span>
            ))}
            <span className="px-4 py-2.5 text-[11px] leading-[1.55] text-faint">
              <CardLine a2a={a2a} machine={machine} />
            </span>
          </div>
        </div>
      )}


      {/* ── the registry: it fits its panel at 1280 px and up, long text wrapping and each row's actions stacking ── */}
      <TableScroll stack stickyFirst className={`af-list ${code ? "border-t border-line" : ""}`}>
        <table className="w-full border-collapse text-[11.5px]">
          <thead>
            <tr className="border-b border-line text-left align-bottom text-[10.5px] text-faint">
              <th className="py-2 pr-2 pl-4 font-medium">Agent</th>
              <th className="px-2 py-2 font-medium">Attached over</th>
              <th className="px-2 py-2 font-medium">Enforcement</th>
              <th className="px-2 py-2 font-medium">Owner</th>
              <th className="px-2 py-2 font-medium">Last seen</th>
              <th className="px-2 py-2 text-right font-medium">Runs 30d</th>
              <th className="px-2 py-2 text-right font-medium">Cost 30d</th>
              <th className="px-2 py-2 text-right font-medium">Denials</th>
              <th className="px-2 py-2 text-right font-medium">Gates</th>
              <th className="px-2 py-2 text-right font-medium">p50</th>
              <th className="py-2 pr-4 pl-2 sm:right-0 sm:z-[3] sm:shadow-[inset_1px_0_0_var(--color-line)]"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {(agents ?? []).map((a) => {
              const fw = FRAMEWORK_BY_ID.get(a.framework)?.label ?? a.framework;
              const lang = LANGUAGES.find((l) => l.id === a.language)?.label;
              return (
                <tr key={a.id} className="border-b border-line last:border-0">
                  <td data-label="" className="py-2.5 pr-2 pl-4 align-top">
                    <span className="flex max-w-[200px] min-w-[104px] flex-col max-sm:max-w-none">
                      <span className="text-[12px] break-words text-fg">{a.name}</span>
                      <span className="font-mono text-[10px] break-all text-faint" title={a.id}>{a.id}</span>
                      <span className="font-mono text-[10px] text-faint">key {a.key_prefix}…</span>
                    </span>
                  </td>
                  <td className="max-w-[160px] px-2 py-2.5 align-top max-sm:max-w-none">
                    <span className="flex flex-col gap-1">
                      <span className="flex flex-wrap items-center gap-1.5">
                        {a.mode === "sdk" ? <Tag tone="run" solid>SDK</Tag> : <Tag tone="queue" solid>Gateway</Tag>}
                        <span className="text-[11px] text-fg">{fw}</span>
                      </span>
                      <span className="block max-w-[150px] font-mono text-[10px] leading-[1.45] break-words text-ghost">
                        {a.mode === "sdk" ? `${lang ? `${lang} SDK` : "SDK"} · gateway + broker` : a.card_url ? host(a.card_url) : "gateway + broker"}
                      </span>
                    </span>
                  </td>
                  <td className="px-2 py-2.5 align-top">
                    <span className="whitespace-nowrap">{a.blocked ? <Status tone="err">blocked</Status> : awaiting(a) ? <Status tone="warn">awaiting approval</Status> : <RuleStatus a={a} />}</span>
                    <span className="mt-0.5 block max-w-[190px] min-w-[120px] text-[10px] leading-[1.45] text-ghost">
                      {a.blocked
                        ? "every door refuses"
                        : `${awaiting(a) ? "key refused until approved · " : ""}${a.model ? `routes to ${a.model} · ` : ""}${MODE_META[a.mode].enforcement} · ${a.grants.length} tool${a.grants.length === 1 ? "" : "s"} · gate ${a.gate_at || "never"}`}
                    </span>
                  </td>
                  <td className="px-2 py-2.5 align-top text-[11.5px] break-words">{a.owner || <span className="text-ghost">unowned</span>}</td>
                  <td className="px-2 py-2.5 align-top text-[11px] text-faint">
                    {a.last_seen ? <span className="whitespace-nowrap">{ago(a.last_seen)}</span> : <span className="text-ghost">{a.runs_hidden ? RUNS_HIDDEN : "awaiting first run"}</span>}
                  </td>
                  {a.runs_hidden ? (
                    <td colSpan={5} className="px-2 py-2.5 text-right align-top text-[11.5px] text-faint">{RUNS_HIDDEN}</td>
                  ) : (
                    <>
                      <td className="tnum px-2 py-2.5 text-right align-top whitespace-nowrap">{a.runs30d || <span className="text-ghost">0</span>}</td>
                      <td className="tnum px-2 py-2.5 text-right align-top whitespace-nowrap">{money(a.cost30d, a.runs30d)}</td>
                      <td className="tnum px-2 py-2.5 text-right align-top">{a.denials30d ? <span className="text-warn">{a.denials30d}</span> : <span className="text-ghost">0</span>}</td>
                      <td className="tnum px-2 py-2.5 text-right align-top">{a.gates30d === null ? <span className="text-ghost">—</span> : a.gates30d}</td>
                      <td className="tnum px-2 py-2.5 text-right align-top whitespace-nowrap text-faint">{a.p50ms === null ? <span className="text-ghost">—</span> : a.p50ms >= 1000 ? `${(a.p50ms / 1000).toFixed(1)} s` : `${a.p50ms} ms`}</td>
                    </>
                  )}
                  {/* Held at the right edge while the row scrolls under it, painted solid; the buttons stack so it stays narrow. */}
                  <td className="py-2.5 pr-4 pl-2 text-right align-top sm:sticky sm:right-0 sm:z-[1] sm:bg-surface sm:shadow-[inset_1px_0_0_var(--color-line)]">
                    {unblocking === a.id && <BlockAsk name={a.name} blocked={Boolean(a.blocked)} busy={saving} onGo={(reason) => void patch(a.id, { blocked: !a.blocked }, reason).then(() => setUnblocking(""))} onClose={() => setUnblocking("")} />}
                    {confirming === a.id && (
                      <RetireDialog
                        id={a.id}
                        name={a.name || a.id}
                        kind="agent"
                        onClose={() => setConfirming("")}
                        onDone={() => {
                          setConfirming("");
                          void load();
                        }}
                      />
                    )}
                    <span className="ml-auto grid w-max grid-cols-1 gap-1.5 2xl:grid-cols-2 max-sm:ml-0 max-sm:flex max-sm:flex-wrap max-sm:pt-1 [&>*]:justify-center">
                      {awaiting(a) && (
                        <Button
                          size="sm"
                          variant="solid"
                          tone="ok"
                          permission="configure"
                          onClick={() => setApproving(a)}
                          disabled={saving || Boolean(barredFrom(a.id))}
                          title={barredFrom(a.id) || "Approve the agent exactly as its policy stands now; its key works from then"}
                        >
                          Approve
                        </Button>
                      )}
                      <Button size="sm" variant="solid" tone="neutral" permission="configure" onClick={() => setEditing(a.id)} disabled={store === "db unreachable"}>
                        Policy
                      </Button>
                      <Button size="sm" variant="solid" tone={a.blocked ? "ok" : "warn"} permission="configure" onClick={() => setUnblocking(a.id)} disabled={store === "db unreachable" || saving}>
                        {a.blocked ? "Unblock" : "Block"}
                      </Button>
                      <Button size="sm" variant="solid" tone="err" permission="configure" onClick={() => setConfirming(a.id)} disabled={store === "db unreachable"}>
                        Retire
                      </Button>
                    </span>
                  </td>
                </tr>
              );
            })}
            {agents && agents.length === 0 && (
              <tr>
                <td colSpan={11} className="px-4 py-3 text-[11.5px] text-faint">{unread ? <Failure what="The third-party agents could not be read" message={unread} /> : "No third-party agent is attached."}</td>
              </tr>
            )}
            {!agents && (
              <tr>
                <td colSpan={11} className="px-4 py-3 text-[11.5px] text-faint">Reading the registry…</td>
              </tr>
            )}
          </tbody>
        </table>
      </TableScroll>
      {/* The policy editor opens over the panel; a refusal is said inside it. */}
      {policyAgent && <AgentPolicyEditor key={policyAgent.id} agent={policyAgent} onClose={() => setEditing("")} onSaved={load} />}
      {store === "db unreachable" && (
        <p className="border-t border-line px-4 py-2 text-[10.5px] text-warn">The registry database is unreachable; attaching is disabled until it answers.</p>
      )}
    </div>
  );
}
