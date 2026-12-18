"use client";

import { useState } from "react";
import {
  APPROVALS_PAGE,
  RULE_ACTION_LABEL,
  catalogueModelsOf,
  conditionWords,
  dryRunOf,
  failureLine,
  modelOffer,
  pendingAsSent,
  PENDING_CHANGES_PATH,
  pendingOfKind,
  pendingReadOf,
  type PendingRead,
  pendingWords,
  pricePerM,
  proposedRules,
  readOr,
  recommendationsOf,
  routingRulesOf,
  ruleChanges,
  ruleDraftOf,
  sentForApprovalOf,
  type CatalogueModel,
  type ConditionDraft,
  type DryRun,
  type PendingChange,
  type Recommendation,
  type RoutingRule,
  type RuleDraft,
  type SentForApproval,
} from "@/lib/api/security-ui";
import { DATA_CLASSES } from "@/lib/api/pending";
import { ApiError, sendJson } from "@/lib/api/shell";
import { useResource, type Resource } from "@/components/shell/resource";
import { DrillButton, DrillModal } from "../drill";
import { Checkbox, Field, Input } from "../forms";
import { Pick } from "../select";
import { Button, Mono, Tag } from "../ui";
import { ReadState } from "./area";
import { SentForApprovalLine, SentForApprovalModal } from "./sent-for-approval";

/**
 * Models and cost: the routing rules (catalogue, `GET /api/catalogue/rules`, contracts/16 §3) with an edit modal whose
 * change can be dry run over the calls already recorded before it is saved, the recommendations with an accept, and the
 * catalogue's models with whether calls may use each one now. A change answering 202 (`second_person_admin` on) shows
 * "sent for approval"; nothing applied. Changes still waiting for a second person are read from the policy changes on
 * every load, so they show after a reload too. A person without "configure" reads everything and changes nothing.
 */

const readRules = readOr(routingRulesOf, "GET /api/catalogue/rules", "a list of rules");
const readModels = readOr(catalogueModelsOf, "GET /api/catalogue", "a list of models");
const readRecommendations = readOr(recommendationsOf, "GET /api/catalogue/recommendations", "a list of recommendations");
const readPending = readOr(pendingReadOf, "GET /api/policy/changes", "a list of changes");

const failure = (e: unknown, door: string) => (e instanceof ApiError ? `${e.text} (${e.status || "no answer"} from ${door})` : (e as Error).message);

export function RoutingRules() {
  const r = useResource("/api/catalogue/rules", readRules);
  const pending = useResource(PENDING_CHANGES_PATH, readPending);
  const [editing, setEditing] = useState<RoutingRule | null>(null);
  const [sent, setSent] = useState<SentForApproval | null>(null);
  const [dry, setDry] = useState<DryRun | null>(null);
  const [dryError, setDryError] = useState("");
  const [trying, setTrying] = useState(false);
  const tryRules = async () => {
    if (!r.data) return;
    setTrying(true);
    setDryError("");
    try {
      setDry(await dryRunRules(r.data.rules));
    } catch (e) {
      setDryError(failure(e, "POST /api/catalogue/rules/dry-run"));
    } finally {
      setTrying(false);
    }
  };
  return (
    <section className="flex flex-col overflow-hidden rounded-md border border-line bg-surface" aria-label="Routing rules">
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-raise/55 px-4 py-2.5">
        <span className="text-[15px] font-semibold">Routing rules</span>
        <span className="text-[11px] text-faint">applied in order; the first whose conditions hold decides</span>
        <span className="grow" />
        <Button size="sm" variant="solid" tone="neutral" permission="configure" disabled={!r.data || trying} loading={trying} onClick={tryRules}>
          Dry run the rules in force
        </Button>
      </div>
      {sent && (
        <div className="border-b border-line px-4 py-2">
          <SentForApprovalLine sent={sent} what="The rule change" />
        </div>
      )}
      <PendingState resource={pending} kind="catalogue_route" />
      {r.status !== "ready" || !r.data ? <ReadState resource={r} what="The routing rules" rows={3} /> : <RulesList rules={r.data.rules} onEdit={setEditing} />}
      {dryError && <p className="border-t border-line px-4 py-2 text-[11.5px] text-err">{dryError}</p>}
      {dry && <DryRunResult dry={dry} />}
      {editing && r.data && (
        <RuleEditModal
          rule={editing}
          rules={r.data.rules}
          version={r.data.version}
          onClose={() => setEditing(null)}
          onDone={(s) => {
            setEditing(null);
            setSent(s);
            r.reload();
            pending.reload();
          }}
        />
      )}
    </section>
  );
}

/** Catalogue changes waiting for a second person, read afresh on each load: a request survives a reload, the 202 line does not. */
function PendingState({ resource, kind }: { resource: Resource<PendingRead>; kind: "catalogue_route" | "catalogue_model" }) {
  if (resource.status === "ready" && resource.data) {
    const mine = pendingOfKind(resource.data, kind);
    return (
      <>
        <PendingChanges changes={mine.changes} />
        {mine.unlisted > 0 && <p className="border-b border-line px-4 py-1.5 text-[11.5px] text-warn">{unlistedLine(mine.unlisted)}</p>}
      </>
    );
  }
  if (resource.status === "loading") return null;
  return <p className="border-b border-line px-4 py-2 text-[11.5px] text-err">Changes waiting for a second person could not be read: {resource.error ? failureLine(resource.error) : "no answer"}</p>;
}

/** What a section says when the service's list of pending changes was capped: never "none waiting" while some may be. */
export const unlistedLine = (n: number) => `${n} more pending change${n === 1 ? " is" : "s are"} not listed here; the Approvals page lists every one.`;

export function PendingChanges({ changes }: { changes: PendingChange[] }) {
  if (changes.length === 0) return null;
  return (
    <ul className="flex flex-col border-b border-line" aria-label="Awaiting a second person">
      {changes.map((c) => (
        <li key={c.id} className="flex flex-wrap items-center gap-2 px-4 py-1.5 text-[11.5px]" data-pending={c.id}>
          <span className="font-medium text-warn">Awaiting a second person</span>
          <span className="text-fg">{pendingWords(c)}</span>
          <span className="text-faint">
            proposed by {c.proposedBy || "not stated"}
            {c.proposedAt ? ` · ${c.proposedAt.slice(0, 16).replace("T", " ")}` : ""}
          </span>
          <span className="grow" />
          <DrillButton href={APPROVALS_PAGE} modal={(close) => <SentForApprovalModal sent={pendingAsSent(c)} what={pendingWords(c)} onClose={close} />}>
            Open the request
          </DrillButton>
        </li>
      ))}
    </ul>
  );
}

export function RulesList({ rules, onEdit }: { rules: RoutingRule[]; onEdit: (r: RoutingRule) => void }) {
  if (rules.length === 0) return <p className="px-4 py-3 text-[12px] text-dim">No rule with conditions: calls follow the scope routes.</p>;
  return (
    <ol className="flex flex-col">
      {rules.map((r) => (
        <li key={r.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-line px-4 py-2 last:border-0" data-rule={r.id}>
          <Mono className="tnum text-[11px] text-faint">{r.position}</Mono>
          <span className="min-w-0 grow basis-[260px] text-[12px] text-fg">
            {r.scope === "deployment" ? "Every workload" : r.scope}: when {conditionWords(r.conditions)}, {RULE_ACTION_LABEL[r.action] ?? r.action}
            {r.action === "route" && r.model ? (
              <>
                {" "}
                <Mono className="text-[11.5px]">{r.model}</Mono>
              </>
            ) : null}
          </span>
          {r.action !== "route" && <Tag tone="warn">refuses</Tag>}
          {r.reason && <span className="basis-full text-[11px] text-faint">{r.reason}</span>}
          <Button size="sm" variant="solid" tone="neutral" permission="configure" onClick={() => onEdit(r)}>
            Edit
          </Button>
        </li>
      ))}
    </ol>
  );
}

/** Ask what the given rule list, in the order given, would have done to the recorded calls. */
export async function dryRunRules(rules: RoutingRule[], days = 7): Promise<DryRun> {
  const body = await sendJson("POST", "/api/catalogue/rules/dry-run", {
    rules: rules.map(({ id, position, scope, conditions, action, model, reason }) => ({ id, position, scope, conditions, action, model, reason })),
    days,
  });
  const d = dryRunOf(body);
  if (!d) throw new Error("POST /api/catalogue/rules/dry-run answered without findings");
  return d;
}

export function DryRunResult({ dry }: { dry: DryRun }) {
  return (
    <div className="flex flex-col gap-1.5 border-t border-line px-4 py-3" data-dry-run="">
      <span className="text-[12px] text-fg">
        Over {dry.days ?? "?"} days: {dry.calls ?? "unknown"} calls, {dry.changed ?? "unknown"} would be routed differently.{" "}
        {dry.passes === true ? <span className="text-ok">No finding.</span> : dry.passes === false ? <span className="text-warn">{dry.findings.length} finding{dry.findings.length === 1 ? "" : "s"}.</span> : null}
      </span>
      {dry.findings.slice(0, 20).map((f, i) => (
        <span key={i} className="text-[11.5px] text-dim">
          <Mono className="text-[11px]">{f.finding.replace(/_/g, " ")}</Mono>
          {f.rule ? ` · rule ${f.rule}` : ""}
          {f.call ? ` · call ${f.call}` : ""} · {f.reason}
        </span>
      ))}
      {dry.untested.map((u, i) => (
        <span key={`u${i}`} className="text-[11.5px] text-warn" data-untested="">
          Not tested: {u}
        </span>
      ))}
    </div>
  );
}

/** Send a rule's edit with the catalogue version it was read at; a 202 is sent for approval. */
export async function saveRule(rule: RoutingRule, version: number | null, changes: Record<string, unknown>): Promise<SentForApproval | null> {
  const body = await sendJson("PATCH", `/api/catalogue/rules/${encodeURIComponent(rule.id)}`, { version, ...changes });
  return sentForApprovalOf(body);
}

function RuleEditModal({ rule, rules, version, onClose, onDone }: { rule: RoutingRule; rules: RoutingRule[]; version: number | null; onClose: () => void; onDone: (sent: SentForApproval | null) => void }) {
  const [draft, setDraft] = useState<RuleDraft>(() => ruleDraftOf(rule));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dry, setDry] = useState<DryRun | null>(null);
  const [trying, setTrying] = useState(false);
  const changes = ruleChanges(rule, draft);
  const edit = (patch: Partial<RuleDraft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setDry(null);
  };
  const save = async () => {
    setBusy(true);
    setError("");
    try {
      onDone(await saveRule(rule, version, changes));
    } catch (e) {
      setError(failure(e, `PATCH /api/catalogue/rules/${rule.id}`));
    } finally {
      setBusy(false);
    }
  };
  const tryEdit = async () => {
    setTrying(true);
    setError("");
    try {
      setDry(await dryRunRules(proposedRules(rules, rule.id, changes)));
    } catch (e) {
      setError(failure(e, "POST /api/catalogue/rules/dry-run"));
    } finally {
      setTrying(false);
    }
  };
  return (
    <DrillModal title={`Edit rule ${rule.id}`} subtitle={`${rule.scope === "deployment" ? "Every workload" : rule.scope}, position ${rule.position}`} size="lg" onClose={busy ? () => {} : onClose}>
      <RuleEditForm draft={draft} busy={busy} onEdit={edit} />
      {dry && <DryRunResult dry={dry} />}
      <div className="flex flex-col gap-2 border-t border-line px-4 py-3">
        {error && <p className="text-[11.5px] text-err">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="solid" tone="neutral" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button size="sm" variant="solid" tone="neutral" permission="configure" loading={trying} disabled={busy || Object.keys(changes).length === 0} onClick={tryEdit}>
            Dry run this change
          </Button>
          <Button size="sm" variant="solid" tone="ink" permission="configure" loading={busy} disabled={Object.keys(changes).length === 0} onClick={save}>
            Save
          </Button>
        </div>
      </div>
    </DrillModal>
  );
}

/** The edit form's fields: position, each condition, what the rule does and why. Apart from the modal so it renders on its own. */
export function RuleEditForm({ draft, busy, onEdit }: { draft: RuleDraft; busy: boolean; onEdit: (patch: Partial<RuleDraft>) => void }) {
  const c = draft.conditions;
  const cond = (patch: Partial<ConditionDraft>) => onEdit({ conditions: { ...c, ...patch } });
  return (
    <div className="grid grid-cols-1 gap-3 px-4 py-4 sm:grid-cols-2">
      <Field label="Position" hint="Rules apply lowest first.">
        <Input value={draft.position} onChange={(v) => onEdit({ position: v })} aria-label="Position" disabled={busy} mono />
      </Field>
      <Field label="Then">
        <Pick value={draft.action} onChange={(v) => onEdit({ action: v })} options={Object.entries(RULE_ACTION_LABEL).map(([value, label]) => ({ value, label }))} aria-label="Then" disabled={busy} />
      </Field>
      {draft.action === "route" && (
        <Field label="Model">
          <Input value={draft.model} onChange={(v) => onEdit({ model: v })} aria-label="Model" disabled={busy} mono />
        </Field>
      )}
      <Field label="Reason" hint="Shown with every call the rule decides.">
        <Input value={draft.reason} onChange={(v) => onEdit({ reason: v })} aria-label="Reason" disabled={busy} />
      </Field>
      <fieldset className="col-span-full flex flex-col gap-2 rounded-md border border-line px-3 py-2.5">
        <legend className="px-1 text-[11px] text-faint">When every condition set here holds</legend>
        <span className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px]">
          <span className="text-faint">Data class</span>
          {DATA_CLASSES.map((k) => (
            <Checkbox
              key={k}
              label={k}
              checked={c.data_class.includes(k)}
              disabled={busy}
              aria-label={`Data class ${k}`}
              onChange={(on) => cond({ data_class: on ? DATA_CLASSES.filter((x) => x === k || c.data_class.includes(x)) : c.data_class.filter((x) => x !== k) })}
            />
          ))}
        </span>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <Field label="Use case" hint="Comma-separated.">
            <Input value={c.use_case} onChange={(v) => cond({ use_case: v })} aria-label="Use case" disabled={busy} mono />
          </Field>
          <Field label="Task" hint="Comma-separated.">
            <Input value={c.task} onChange={(v) => cond({ task: v })} aria-label="Task" disabled={busy} mono />
          </Field>
          <Field label="Latency class" hint="Comma-separated.">
            <Input value={c.latency_class} onChange={(v) => cond({ latency_class: v })} aria-label="Latency class" disabled={busy} mono />
          </Field>
          <Field label="Missing auth tags" hint={'Tags, or "class" for the tag named like the data class.'}>
            <Input value={c.auth_tags_missing} onChange={(v) => cond({ auth_tags_missing: v })} aria-label="Missing auth tags" disabled={busy} mono />
          </Field>
          <Field label="Estimated cost at most (USD)">
            <Input value={c.est_cost_usd_max} onChange={(v) => cond({ est_cost_usd_max: v })} aria-label="Estimated cost at most" disabled={busy} mono />
          </Field>
          <Field label="Retrieval">
            <Pick
              value={c.retrieval}
              onChange={(v) => cond({ retrieval: v as ConditionDraft["retrieval"] })}
              options={[
                { value: "", label: "either" },
                { value: "yes", label: "with retrieval" },
                { value: "no", label: "without retrieval" },
              ]}
              aria-label="Retrieval"
              disabled={busy}
            />
          </Field>
        </div>
      </fieldset>
    </div>
  );
}

/* ═══════════════════ recommendations ═══════════════════ */

/** Accept a recommendation with the catalogue version it was read at: the rule changes (200), or the accept waits for a second person (202). */
export async function acceptRecommendation(id: string, version: number | null): Promise<{ sent: SentForApproval | null; to: string }> {
  const body = await sendJson("POST", `/api/catalogue/recommendations/${encodeURIComponent(id)}/accept`, { version });
  const sent = sentForApprovalOf(body);
  if (sent) return { sent, to: "" };
  const accepted = body && typeof body === "object" ? (body as { accepted?: { to?: unknown } }).accepted : undefined;
  if (!accepted || typeof accepted.to !== "string") throw new Error("POST /api/catalogue/recommendations/{id}/accept answered without the recommendation it applied");
  return { sent: null, to: accepted.to };
}

export function Recommendations() {
  // Computed from the recorded calls on each ask, so asked only when a person shows them, not on the page's first load.
  const [shown, setShown] = useState(false);
  const r = useResource(shown ? "/api/catalogue/recommendations" : null, readRecommendations);
  const [open, setOpen] = useState<Recommendation | null>(null);
  const [done, setDone] = useState<{ sent: SentForApproval | null; line: string } | null>(null);
  return (
    <section className="flex flex-col overflow-hidden rounded-md border border-line bg-surface" aria-label="Routing recommendations">
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-raise/55 px-4 py-2.5">
        <span className="text-[15px] font-semibold">Recommendations</span>
        <span className="text-[11px] text-faint">from recorded calls; nothing changes until a person accepts one</span>
        <span className="grow" />
        <Button size="sm" variant="solid" tone="neutral" onClick={() => setShown((x) => !x)} aria-expanded={shown}>
          {shown ? "Hide" : "Show recommendations"}
        </Button>
      </div>
      {done?.sent && (
        <div className="border-b border-line px-4 py-2">
          <SentForApprovalLine sent={done.sent} what="Accepting the recommendation" />
        </div>
      )}
      {done && !done.sent && <p className="border-b border-line px-4 py-2 text-[11.5px] text-ok">{done.line}</p>}
      {shown && (r.status !== "ready" || !r.data ? <ReadState resource={r} what="The recommendations" rows={2} /> : <RecommendationsList data={r.data} onOpen={setOpen} />)}
      {open && r.data && (
        <AcceptModal
          rec={open}
          version={r.data.version}
          onClose={() => setOpen(null)}
          onDone={(out) => {
            setOpen(null);
            setDone(out);
            r.reload();
          }}
        />
      )}
    </section>
  );
}

export function RecommendationsList({ data, onOpen }: { data: { days: number | null; recommendations: Recommendation[]; considered: number }; onOpen: (r: Recommendation) => void }) {
  if (data.recommendations.length === 0)
    return (
      <p className="px-4 py-3 text-[12px] text-dim">
        No recommendation over the last {data.days ?? "?"} days{data.considered ? `: ${data.considered} rule${data.considered === 1 ? "" : "s"} considered, none clearly better by the thresholds.` : "."}
      </p>
    );
  return (
    <ul className="flex flex-col">
      {data.recommendations.map((x) => (
        <li key={x.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-line px-4 py-2 last:border-0" data-recommendation={x.id}>
          <span className="min-w-0 grow basis-[260px] text-[12px] text-fg">{x.sentence || `Route ${x.rule} to ${x.to} instead of ${x.from}.`}</span>
          <Tag tone="neutral">{x.reason || "reason not stated"}</Tag>
          {x.notInEffect && <span className="basis-full text-[11px] text-warn">{x.notInEffect}</span>}
          <Button size="sm" variant="solid" tone="neutral" permission="configure" onClick={() => onOpen(x)}>
            Accept
          </Button>
        </li>
      ))}
    </ul>
  );
}

function AcceptModal({ rec, version, onClose, onDone }: { rec: Recommendation; version: number | null; onClose: () => void; onDone: (out: { sent: SentForApproval | null; line: string }) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const go = async () => {
    setBusy(true);
    setError("");
    try {
      const out = await acceptRecommendation(rec.id, version);
      onDone({ sent: out.sent, line: out.sent ? "" : `Accepted: ${rec.rule} now routes to ${out.to}.` });
    } catch (e) {
      setError(failure(e, `POST /api/catalogue/recommendations/${rec.id}/accept`));
    } finally {
      setBusy(false);
    }
  };
  return (
    <DrillModal title="Accept this recommendation?" subtitle={`${rec.rule}: ${rec.from} to ${rec.to}`} size="md" onClose={busy ? () => {} : onClose}>
      <div className="flex flex-col gap-3 px-4 py-4">
        <p className="text-[12px] text-fg">{rec.sentence}</p>
        {error && <p className="text-[11.5px] text-err">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="solid" tone="neutral" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button size="sm" variant="solid" tone="ink" permission="configure" loading={busy} onClick={go}>
            Accept
          </Button>
        </div>
      </div>
    </DrillModal>
  );
}

export function CatalogueModels() {
  const r = useResource("/api/catalogue", readModels);
  const pending = useResource(PENDING_CHANGES_PATH, readPending);
  // The clock "available until" is read against: taken once, when the panel mounts on the client.
  const [now] = useState(() => Date.now());
  return (
    <section className="flex flex-col overflow-hidden rounded-md border border-line bg-surface" aria-label="Catalogue models">
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-raise/55 px-4 py-2.5">
        <span className="text-[15px] font-semibold">Models in the catalogue</span>
        <span className="text-[11px] text-faint">what calls may use now</span>
      </div>
      <PendingState resource={pending} kind="catalogue_model" />
      {r.status !== "ready" || !r.data ? <ReadState resource={r} what="The catalogue" rows={3} /> : <CatalogueModelsList models={r.data.models} now={now} />}
    </section>
  );
}

const sentenceCase = (w: string): string => (w ? w[0].toUpperCase() + w.slice(1) : w);

/** A day as the rest of the console writes one ("24 Sep 2026"), in UTC; the stored text when it is not a date. */
function dayOf(iso: string): string {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? new Date(t).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }) : iso.slice(0, 10);
}

export function CatalogueModelsList({ models, now }: { models: CatalogueModel[]; now: number }) {
  if (models.length === 0) return <p className="px-4 py-3 text-[12px] text-dim">The catalogue lists no model.</p>;
  return (
    <div className="af-scroll-x af-stack">
      <table className="w-full min-w-[760px] border-collapse text-[12px]">
        <thead>
          <tr className="border-b border-line text-left text-[10.5px] text-faint">
            <th className="px-4 py-1.5 font-medium">Model</th>
            <th className="px-3 py-1.5 font-medium">Tier</th>
            <th className="px-3 py-1.5 font-medium">Price in / out</th>
            <th className="px-3 py-1.5 font-medium">Sent upstream as</th>
            <th className="px-3 py-1.5 font-medium">Available until</th>
            <th className="px-3 py-1.5 font-medium">Data terms</th>
            <th className="px-3 py-1.5 font-medium">Now</th>
          </tr>
        </thead>
        <tbody>
          {models.map((m) => {
            const offer = modelOffer(m, now);
            return (
              <tr key={m.id} className="border-b border-line align-top last:border-b-0" data-model={m.id}>
                <td className="px-4 py-2" data-label="Model">
                  <span className="text-fg">{m.label}</span>
                  {m.label !== m.id && (
                    <>
                      {" "}
                      <Mono className="text-[10.5px] text-faint">{m.id}</Mono>
                    </>
                  )}
                </td>
                <td className="px-3 py-2 text-dim" data-label="Tier">
                  {sentenceCase(m.tier ?? (m.kind === "embedding" ? "embedding" : "")) || "—"}
                </td>
                <td className="tnum px-3 py-2 whitespace-nowrap text-dim" data-label="Price">
                  {m.price_in === null && m.price_out === null ? <span className="text-warn">No price set</span> : `${pricePerM(m.price_in)} · ${pricePerM(m.price_out)}`}
                </td>
                <td className="px-3 py-2" data-label="Upstream">
                  {m.upstream_name ? <Mono className="text-[11px]">{m.upstream_name}</Mono> : <span className="text-faint">—</span>}
                </td>
                <td className="px-3 py-2 text-dim" data-label="Until">
                  {m.available_until ? dayOf(m.available_until) : <span className="text-faint" title="No end set">—</span>}
                </td>
                <td className="px-3 py-2 text-dim" data-label="Terms">
                  {m.data_terms_ref ?? <span className="text-faint" title="Not stated">—</span>}
                </td>
                <td className="px-3 py-2" data-label="Now">
                  <span className={offer.offered ? "text-fg" : "text-warn"}>{sentenceCase(offer.words)}</span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
