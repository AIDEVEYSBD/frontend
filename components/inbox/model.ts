/**
 * The approval inbox, as data: the service's inbox item, the facts each surface's own list adds, and the filters,
 * order and batches the page draws. Pure: nothing here reads the network (lib/api/approvals-ui.ts does).
 *
 * Who may answer is the service's reading alone (`can_answer`, `why_not`, `nobody_can_answer`, `nobody_why` from
 * `GET /api/inbox`); the console computes no eligibility of its own. The answer path checks everything again, and its
 * refusal is what the dialog shows.
 */
import type { Permission } from "@/lib/permissions";

/** Every kind of item the inbox lists, in the service's words. */
export const KINDS = [
  "run_gate",
  "budget_hold",
  "approval_request",
  "workload_budget_hold",
  "attachment",
  "policy_change",
  "use_case",
  "tool_server",
  "peer",
  "model_connection",
  "workload",
  "grant",
  "authz_catalogue",
  "gate",
  "onboarding_bundle",
  "routing",
  "dataset",
] as const;
export type Kind = (typeof KINDS)[number];

/** What a person sees for each kind, singular. */
export const KIND_LABEL: Record<Kind, string> = {
  run_gate: "Run gate",
  budget_hold: "Budget hold",
  approval_request: "Application gate",
  workload_budget_hold: "Workload budget hold",
  attachment: "Agent attachment",
  policy_change: "Policy change",
  use_case: "Use case",
  tool_server: "Tool server",
  peer: "Peer",
  model_connection: "Model connection",
  workload: "Workload approval",
  grant: "Access grant",
  authz_catalogue: "Authorization catalogue",
  gate: "Application gate",
  onboarding_bundle: "Onboarding bundle",
  routing: "Routing notice",
  dataset: "Dataset version",
};

/** A kind's label; a kind this console does not know yet is shown in the service's own word. */
export function kindLabel(k: string): string {
  return (KIND_LABEL as Record<string, string>)[k] ?? k.replace(/_/g, " ");
}

export interface PersonRef {
  sub?: string;
  email?: string;
  name?: string;
}

/** One waiting item, in the shape of the service's `InboxItem`. */
export interface InboxItem {
  kind: Kind;
  id: string;
  subject: { type: string; id: string; name: string };
  title: string;
  asked_by: PersonRef | null;
  asked_at: string | null;
  deadline: string | null;
  state: string;
  /** The service's reading: yes, no (with `why_not`), or null when the service did not say. */
  can_answer: boolean | null;
  why_not: string | null;
  nobody_can_answer: boolean | null;
  nobody_why: string | null;
  permission: Permission;
  decisions: string[];
  answer_path: string;
  source_path: string;
  changes_requested: { by: PersonRef; at: string; note: string }[];
  /** `platform_admin_override` when a platform admin answered past a named workload role (contracts/16 section 11.10). */
  answered_as: string | null;
  /** How your answer would be recorded, read before answering (`platform_admin_override` or null; approvals' inbox). */
  answers_as: string | null;
  detail: Record<string, unknown>;
}

/** One answered item: who answered, how, when. */
export interface AnsweredItem {
  kind: Kind;
  id: string;
  subject: string;
  title: string;
  outcome: string;
  tone: "ok" | "err" | "warn";
  by: string;
  at: string;
  note: string;
  /** The answer was a platform admin's override of a named workload role. */
  override: boolean;
}

/* ═══════════════════ reading people ═══════════════════ */

const lower = (s: string | undefined | null): string => (s ?? "").trim().toLowerCase();

/** The email inside a signature such as "Name <person@example.com>", or the text itself when it is an address. */
export function emailOf(signed: string | null | undefined): string {
  const s = (signed ?? "").trim();
  const open = s.lastIndexOf("<");
  if (s.endsWith(">") && open >= 0) return lower(s.slice(open + 1, -1));
  return s.includes("@") ? lower(s) : "";
}

/** The name in a signature, or the text itself. */
export function nameOf(signed: string | null | undefined): string {
  const s = (signed ?? "").trim();
  const open = s.lastIndexOf("<");
  return s.endsWith(">") && open > 0 ? s.slice(0, open).trim() : s;
}

/** A person read from any of the forms the services use: a signature string, an email, or `{sub, email, name}`. */
export function personOf(v: unknown): PersonRef | null {
  if (typeof v === "string") {
    if (!v.trim()) return null;
    const email = emailOf(v);
    return { email, name: nameOf(v) || email };
  }
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    // A service may send its signature ("Name <email>") as the name: keep the name, and take the email from it when none is given.
    const signed = str(o.name);
    const p: PersonRef = { sub: str(o.sub), email: lower(str(o.email)) || emailOf(signed), name: nameOf(signed) };
    return p.sub || p.email || p.name ? p : null;
  }
  return null;
}

/** A person as one short label. */
export function personLabel(p: PersonRef | null | undefined): string {
  if (!p) return "";
  return p.name || p.email || p.sub || "";
}

/* ═══════════════════ the facts the lists add ═══════════════════ */

type Raw = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const objOf = (v: unknown): Raw => (v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : {});
const enc = encodeURIComponent;

/**
 * What one surface's own list says about a waiting item that the service's inbox item does not carry yet: who asked
 * (where the inbox names nobody) and the facts a person approves. Never who may answer: that is the service's alone.
 * Each list stays read only until the inbox carries the same facts (patch requests in lib/api/approvals-ui.ts).
 */
export interface ListedFacts {
  kind: Kind;
  id: string;
  asked_by: PersonRef | null;
  detail: Raw;
}

/** Run gates from `GET /api/approvals` (`pending`): the node and shape (the full gate record goes to the gate dialog). */
export function gateFacts(pending: unknown[]): ListedFacts[] {
  return pending.map(objOf).map((g) => ({ kind: "run_gate", id: str(g.run), asked_by: personOf(g.started_by), detail: { shape: str(g.shape) || "decision", approvers: arr(g.approvers).map(str).filter(Boolean), node: str(g.node) } }));
}

/** Budget holds from `GET /api/budget/holds` that wait: the run, the measure and the ceiling. */
export function holdFacts(list: unknown[]): ListedFacts[] {
  return list
    .map(objOf)
    .filter((h) => str(h.state) === "waiting")
    .map((h) => ({ kind: "budget_hold", id: str(h.id), asked_by: personOf(h.owner), detail: { run: str(h.run), measure: str(h.measure), limit: h.limit, used: h.used } }));
}

/**
 * An attached agent's gate rules in a short line each: the risk that stops a call, who answers, and the condition
 * when there is one ("risky and above · platform_admin"). A rule without a risk is left out: the service refuses one.
 */
export function gateRules(gates: unknown[]): string[] {
  return gates
    .map(objOf)
    .filter((g) => str(g.at_or_above))
    .map((g) => [`${str(g.at_or_above)} and above`, arr(g.approvers).map(str).filter(Boolean).join(" or "), str(g.when) && `when ${str(g.when)}`].filter(Boolean).join(" · "));
}

/** Attached agents awaiting their first approval, from `GET /api/attached`: the digest, mode, tools, gate rules and owner. */
export function attachmentFacts(agents: unknown[]): ListedFacts[] {
  return agents
    .map(objOf)
    .filter((a) => str(objOf(a.approval).state) === "awaiting")
    .map((a) => {
      const approval = objOf(a.approval);
      const proposed = arr(approval.proposed_by).map(personOf).filter((p): p is PersonRef => p !== null);
      const detail = { digest: str(approval.digest), grants: arr(a.grants).map(str).filter(Boolean), gates: gateRules(arr(a.gates)), mode: str(a.mode), owner: str(a.owner) };
      return { kind: "attachment", id: str(a.id), asked_by: personOf(a.attached_by) ?? proposed[0] ?? null, detail };
    });
}

/** Pending policy changes from `GET /api/policy/changes`: what changes, why, when it takes effect, and what it targets. */
export function policyChangeFacts(changes: unknown[]): ListedFacts[] {
  return changes
    .map(objOf)
    .filter((c) => str(c.state) === "pending")
    .map((c) => {
      const target = objOf(c.target);
      const summary = arr(objOf(c.diff).summary).map(str).filter(Boolean);
      return { kind: "policy_change", id: str(c.id), asked_by: personOf(c.proposed_by), detail: { summary, reason: str(c.reason), effective_at: str(c.effective_at) || null, target_kind: str(target.kind), target_id: str(target.id) } };
    });
}

/** Use cases awaiting approval, from `GET /api/use-cases`: workload, autonomy, data classes, gates, accountable owner. */
export function useCaseFacts(cases: unknown[]): ListedFacts[] {
  return cases
    .map(objOf)
    .filter((u) => str(u.state) === "awaiting_approval")
    .map((u) => ({
      kind: "use_case",
      id: str(u.id),
      asked_by: personOf(u.registered_by),
      detail: { workload: str(u.workload), autonomy: str(u.autonomy), data_classes: arr(u.data_classes).map(str), gates: arr(u.gates).length, owner: personLabel(personOf(u.owner)) },
    }));
}

/**
 * Tool servers waiting for a person, from `GET /api/mcp` (pending, changed, or credentials not yet cleared): the pinned
 * tools with each risk, outbound mark and hint, the data class and the last approval's outbound marks, which the
 * approval binds (without them an approval would drop each tool's risk).
 */
export function toolServerFacts(servers: unknown[]): ListedFacts[] {
  return servers
    .map(objOf)
    .filter((t) => ["pending", "changed"].includes(str(t.status)) || t.credentials_waiting === true)
    .map((t) => {
      const pin = objOf(t.pin);
      const last = objOf(arr(t.approvals).slice(-1)[0]);
      return {
        kind: "tool_server",
        id: str(t.id),
        asked_by: personOf(t.added_by),
        detail: {
          url: str(t.url),
          credentials: arr(t.credentials).map(str),
          credentials_waiting: t.credentials_waiting === true,
          registration_digest: str(t.registration_digest),
          digest: str(pin.digest),
          tools: arr(pin.tools)
            .map(objOf)
            .map((x) => ({ name: str(x.name), description: str(x.description), risk: str(x.risk), risk_from_hints: str(x.risk_from_hints), outbound: x.outbound === true })),
          max_data_class: str(t.max_data_class),
          last_outbound: arr(last.outbound).map(str).filter(Boolean),
          note: str(objOf(t.last_scan).note),
        },
      };
    });
}

/** Peers waiting for a person, from `GET /api/peers`: the address, the pinned card's digest and the last fetch error. */
export function peerFacts(peers: unknown[]): ListedFacts[] {
  return peers
    .map(objOf)
    .filter((x) => ["pending", "changed"].includes(str(x.status)))
    .map((x) => {
      const fetch = objOf(x.last_fetch);
      return { kind: "peer", id: str(x.id), asked_by: personOf(x.added_by), detail: { url: str(x.url), digest: str(objOf(x.card).digest), fetch_error: fetch.ok === false ? str(fetch.error) : "" } };
    });
}

/** Model connections proposed, or proposed for removal, from `GET /api/models/connections`: kind, address, project, models. */
export function connectionFacts(connections: unknown[]): ListedFacts[] {
  return connections
    .map(objOf)
    .filter((c) => ["proposed", "removal_proposed"].includes(str(c.state)))
    .map((c) => ({
      kind: "model_connection",
      id: str(c.id),
      asked_by: personOf(str(c.state) === "removal_proposed" ? c.removal_proposed_by : c.proposed_by),
      detail: { kind: str(c.kind), base_url: str(c.base_url), models: arr(c.model_names).map(str), project: str(c.project), location: str(c.location) },
    }));
}

/** A person named in a workload's `approval.proposed_by`: an email, or a subject id. */
function proposerOf(v: unknown): PersonRef | null {
  if (typeof v === "string" && v.trim() && !v.includes("@") && !v.includes("<")) return { sub: v.trim() };
  return personOf(v);
}

/** Workloads waiting for approval of their digest, from `GET /api/workloads/register?state=proposed`: owner, team, proposers, the digest approved before. */
export function workloadFacts(workloads: unknown[]): ListedFacts[] {
  return workloads
    .map(objOf)
    .filter((w) => str(w.state) === "proposed" && str(objOf(w.approval).state) !== "approved")
    .map((w) => {
      const proposed = arr(objOf(w.approval).proposed_by).map(proposerOf).filter((p): p is PersonRef => p !== null);
      return {
        kind: "workload",
        id: str(w.id),
        asked_by: proposed[0] ?? null,
        detail: { digest: str(w.policy_digest), workload_kind: str(w.kind), approved_digest: str(w.approved_digest), owner: personLabel(personOf(w.owner)), team: str(w.team), proposed_by: proposed.map(personLabel) },
      };
    });
}

/**
 * Waiting run-less approval requests from `GET /api/approvals/requests`: the shape's fields, items and verdicts and the
 * evidence a workload sent, which an application gate's dialog needs to take an answer in its shape. The asker is the
 * workload itself.
 */
export function requestFacts(requests: unknown[]): ListedFacts[] {
  return requests
    .map(objOf)
    .filter((r) => str(r.state) === "waiting")
    .map((r) => {
      const w = objOf(r.workload);
      return {
        kind: str(r.kind) === "budget_hold" ? "workload_budget_hold" : "approval_request",
        id: str(r.id),
        asked_by: { name: `${str(w.kind) || "workload"} ${str(w.name) || str(w.id)}` },
        detail: {
          fields: arr(r.fields),
          items: arr(r.items),
          verdicts: arr(r.verdicts),
          transitions: objOf(r.transitions),
          evidence: objOf(r.evidence),
          on_timeout: str(r.on_timeout),
          ...(r.stage ? { stage: str(r.stage) } : {}),
          ...(Array.isArray(r.recipients) ? { recipients: arr(r.recipients) } : {}),
          ...(r.requested_for ? { requested_for: r.requested_for } : {}),
        },
      };
    });
}

/** The permission each kind's answer needs, for a service item that does not name it. */
const PERMISSION_OF: Record<string, Permission> = {
  attachment: "configure",
  policy_change: "configure",
  tool_server: "configure",
  model_connection: "configure",
  workload: "configure",
  grant: "iam",
  authz_catalogue: "iam",
};

/** The decisions each kind takes (api/approvals.md section 4, contracts/16 section 4), for a service item that does not list them; any other kind is offered approve only. */
const DECISIONS_OF: Partial<Record<Kind, string[]>> = {
  run_gate: ["approve", "reject"],
  approval_request: ["approve", "reject"],
  budget_hold: ["continue", "stop"],
  workload_budget_hold: ["raise", "keep", "stop"],
  policy_change: ["approve", "reject"],
  model_connection: ["approve", "reject"],
  grant: ["approve", "reject"],
  routing: ["approve", "reject"],
  dataset: ["approve", "reject"],
};

/**
 * Items from the service's `GET /api/inbox`, read defensively: the published inbox item shape, with the contract's
 * alternative names (`workload`, `created.by`, `created.at`) accepted where the first are missing. `can_answer` is the
 * service's own reading; anything it does not say stays unknown, never yes.
 */
export function serviceItems(raw: unknown[]): InboxItem[] {
  return raw.map(objOf).map((r) => {
    const kind = str(r.kind) as Kind;
    const id = str(r.id);
    const subject = objOf(r.subject);
    const workload = objOf(r.workload);
    const created = objOf(r.created);
    const sid = str(subject.id) || str(workload.id);
    const decisions = arr(r.decisions).map(str).filter(Boolean);
    return {
      kind,
      id,
      subject: { type: str(subject.type) || (str(workload.id) ? "workload" : kind), id: sid, name: str(subject.name) || str(workload.name) || sid },
      title: str(r.title) || str(r.summary) || id,
      asked_by: personOf(r.asked_by ?? created.by),
      asked_at: str(r.asked_at) || str(created.at) || null,
      deadline: str(r.deadline) || null,
      state: str(r.state),
      can_answer: typeof r.can_answer === "boolean" ? r.can_answer : null,
      why_not: str(r.why_not) || null,
      nobody_can_answer: typeof r.nobody_can_answer === "boolean" ? r.nobody_can_answer : null,
      nobody_why: str(r.nobody_why) || null,
      permission: (str(r.permission) || PERMISSION_OF[kind] || "approve") as Permission,
      decisions: decisions.length ? decisions : (DECISIONS_OF[kind] ?? ["approve"]),
      answer_path: str(r.answer_path) || `/api/inbox/${enc(kind)}/${enc(id)}/answer`,
      source_path: str(r.source_path),
      changes_requested: arr(r.changes_requested)
        .map(objOf)
        .map((c) => ({ by: personOf(c.by) ?? {}, at: str(c.at), note: str(c.note) })),
      answered_as: str(r.answered_as) || null,
      answers_as: str(r.answers_as) || null,
      detail: objOf(r.detail),
    };
  });
}

/**
 * The service's items, each with the facts its surface's own list adds laid underneath (the service's detail wins
 * where both say something), and the list's asker where the service names none. Who may answer, the decisions and
 * the answer path stay the service's.
 */
export function withFacts(served: readonly InboxItem[], listed: readonly ListedFacts[]): InboxItem[] {
  const by = new Map(listed.map((l) => [`${l.kind}:${l.id}`, l]));
  return served.map((i) => {
    // `workload` and `attachment` name the same approval of an agent: the attachment list's facts serve either.
    const l = by.get(`${i.kind}:${i.id}`) ?? (i.kind === "workload" ? by.get(`attachment:${i.id}`) : i.kind === "attachment" ? by.get(`workload:${i.id}`) : undefined);
    return l ? { ...i, asked_by: i.asked_by ?? l.asked_by, detail: { ...l.detail, ...i.detail } } : i;
  });
}

/* ═══════════════════ answered ═══════════════════ */

/** How the service marks an answer a platform admin gave past a named workload role (contracts/16 section 11.10). */
export const OVERRIDE = "platform_admin_override";

/** Whether answering this waiting item would be recorded as a platform-admin override: the service's `answers_as`, or `answered_as` where it names it on the item. */
export const answersAsOverride = (i: Pick<InboxItem, "answers_as" | "answered_as">): boolean => i.answers_as === OVERRIDE || i.answered_as === OVERRIDE;

/** Recently answered items across the lists, newest first. Each list keeps only what it keeps: the gates' last 100 decisions, the rest their current rows. */
export function answeredItems(src: {
  closed?: unknown[];
  holds?: unknown[];
  agents?: unknown[];
  changes?: unknown[];
  cases?: unknown[];
  servers?: unknown[];
  peers?: unknown[];
  connections?: unknown[];
  requests?: unknown[];
}): AnsweredItem[] {
  const out: (Omit<AnsweredItem, "override"> & { override?: boolean })[] = [];
  const overridden = (...v: unknown[]): boolean => v.some((x) => str(x) === OVERRIDE);
  for (const v of src.closed ?? []) {
    const d = objOf(v);
    const aborted = d.aborted === true;
    const approved = d.approved === true;
    const shape = str(d.shape);
    out.push({
      kind: "run_gate",
      id: str(d.run),
      subject: str(d.agent),
      title: str(d.node) ? `Gate at ${str(d.node)}` : "Gate",
      outcome: aborted ? "Aborted" : !approved ? "Refused" : shape === "form" ? "Submitted" : shape === "verdicts" ? "Verdicts recorded" : "Approved",
      tone: aborted || !approved ? "err" : "ok",
      by: str(d.by_name) || personLabel(personOf(d.by)),
      at: str(d.at),
      note: str(d.note),
      override: overridden(d.answered_as),
    });
  }
  for (const h of (src.holds ?? []).map(objOf)) {
    const st = str(h.state);
    if (st === "waiting" || !str(h.decided_at)) continue;
    out.push({
      kind: "budget_hold",
      id: str(h.id),
      subject: str(h.agent_name) || str(h.agent),
      title: `Run ${str(h.run)} at its budget`,
      outcome: st === "continued" ? "Continued" : st === "stopped" ? "Stopped" : st,
      tone: st === "continued" ? "ok" : "err",
      by: personLabel(personOf(h.decided_by)),
      at: str(h.decided_at),
      note: str(h.reason),
    });
  }
  for (const a of (src.agents ?? []).map(objOf)) {
    const ap = objOf(a.approval);
    if (str(ap.state) !== "approved" || !str(ap.at)) continue;
    out.push({ kind: "attachment", id: str(a.id), subject: str(a.name) || str(a.id), title: "Attachment", outcome: "Approved", tone: "ok", by: personLabel(personOf(ap.by)), at: str(ap.at), note: "" });
  }
  for (const c of (src.changes ?? []).map(objOf)) {
    const st = str(c.state);
    const tid = str(objOf(c.target).id);
    if (st === "rejected") out.push({ kind: "policy_change", id: str(c.id), subject: tid, title: "Policy change", outcome: "Rejected", tone: "err", by: nameOf(str(c.rejected_by)), at: str(c.rejected_at), note: str(c.reject_reason) });
    else if (["approved", "applied", "rolled_back", "failed"].includes(st) && str(c.approved_at))
      out.push({ kind: "policy_change", id: str(c.id), subject: tid, title: "Policy change", outcome: st === "approved" ? "Approved, not yet applied" : st === "applied" ? "Approved and applied" : st === "failed" ? "Approved, failed to apply" : "Approved, later rolled back", tone: st === "failed" ? "warn" : "ok", by: nameOf(str(c.approved_by)), at: str(c.approved_at), note: str(c.note) });
  }
  for (const u of (src.cases ?? []).map(objOf)) {
    if (str(u.state) !== "approved" || !str(u.approved_at)) continue;
    out.push({ kind: "use_case", id: str(u.id), subject: str(u.name), title: "Use case", outcome: "Approved", tone: "ok", by: personLabel(personOf(u.approved_by)), at: str(u.approved_at), note: "" });
  }
  for (const t of (src.servers ?? []).map(objOf)) {
    const cleared = objOf(t.credentials_approval);
    if (str(cleared.at)) out.push({ kind: "tool_server", id: str(t.id), subject: str(t.label) || str(t.id), title: "Tool server credentials", outcome: "Credentials cleared", tone: "ok", by: nameOf(str(cleared.by)), at: str(cleared.at), note: "" });
    for (const ap of arr(t.approvals).map(objOf)) out.push({ kind: "tool_server", id: str(t.id), subject: str(t.label) || str(t.id), title: "Tool server", outcome: "Approved", tone: "ok", by: nameOf(str(ap.by)), at: str(ap.at), note: "" });
  }
  for (const x of (src.peers ?? []).map(objOf)) {
    for (const ap of arr(x.approvals).map(objOf)) out.push({ kind: "peer", id: str(x.id), subject: str(x.label) || str(x.id), title: "Peer", outcome: "Approved", tone: "ok", by: nameOf(str(ap.by)), at: str(ap.at), note: "" });
  }
  for (const c of (src.connections ?? []).map(objOf)) {
    if (str(c.source) === "deployment") continue;
    if (str(c.state) === "rejected") out.push({ kind: "model_connection", id: str(c.id), subject: str(c.label), title: "Model connection", outcome: "Rejected", tone: "err", by: nameOf(str(c.rejected_by)), at: str(c.rejected_at), note: str(c.reason) });
    else if (str(c.approved_at)) out.push({ kind: "model_connection", id: str(c.id), subject: str(c.label), title: "Model connection", outcome: "Approved", tone: "ok", by: nameOf(str(c.approved_by)), at: str(c.approved_at), note: "" });
  }
  for (const r of (src.requests ?? []).map(objOf)) {
    const st = str(r.state);
    if (st === "waiting") continue;
    const hold = str(r.kind) === "budget_hold";
    const w = objOf(r.workload);
    const a = objOf(r.answer);
    const by = objOf(r.answered_by);
    const outcome =
      st === "expired" ? "Expired" : st === "withdrawn" ? "Withdrawn by the workload" : hold ? (str(a.decision) === "raise" ? "Limit raised" : "Limit kept") : r.approved === true ? "Approved" : r.approved === false ? (a.aborted === true ? "Aborted" : "Refused") : "Submitted";
    out.push({
      kind: hold ? "workload_budget_hold" : "approval_request",
      id: str(r.id),
      subject: str(w.name) || str(w.id),
      title: str(r.prompt),
      outcome,
      tone: st === "expired" || r.approved === false || (hold && str(a.decision) !== "raise") ? "err" : st === "withdrawn" ? "warn" : "ok",
      by: str(by.kind) === "deadline" ? "the deadline" : str(by.name) || str(by.email),
      at: str(r.answered_at) || str(objOf(arr(r.history).slice(-1)[0]).at),
      note: str(a.note) || str(a.reason),
      override: overridden(r.answered_as, by.answered_as),
    });
  }
  return out
    .filter((a) => a.at)
    .map((a) => ({ ...a, override: a.override === true }))
    .sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0));
}

/* ═══════════════════ filters, order, batches ═══════════════════ */

export type View = "mine" | "others" | "answered";

/**
 * Which waiting view an item belongs to: yours to answer (including "not known", so nothing you may answer is hidden
 * from you; the service decides when you answer), or waiting on others (you may not, with the reason).
 */
export function viewOf(i: Pick<InboxItem, "can_answer">): Exclude<View, "answered"> {
  return i.can_answer === false ? "others" : "mine";
}

/** Overdue first, then the nearest deadline, then the longest wait; kind and id keep the order total. */
export function byUrgency(a: InboxItem, b: InboxItem): number {
  const due = (i: InboxItem) => (i.deadline ? Date.parse(i.deadline) || Infinity : Infinity);
  const since = (i: InboxItem) => (i.asked_at ? Date.parse(i.asked_at) || Infinity : Infinity);
  return due(a) - due(b) || since(a) - since(b) || a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id);
}

/** Whether an item of kind `k` is shown under the filter `wanted`: `attachment` and `workload` name the same approval of an agent. */
export function sameKind(k: string, wanted: string): boolean {
  if (!wanted || k === wanted) return true;
  const agent = new Set(["attachment", "workload"]);
  return agent.has(k) && agent.has(wanted);
}

/** Whether an item matches a search: its kind, subject, title, id or who asked. */
export function matches(i: InboxItem, term: string): boolean {
  const t = term.trim().toLowerCase();
  if (!t) return true;
  return [kindLabel(i.kind), i.subject.name, i.subject.id, i.title, i.id, personLabel(i.asked_by), i.asked_by?.email ?? ""].some((x) => x.toLowerCase().includes(t));
}

/** `POST /api/inbox/answer-many` takes 1 to this many ids of one kind per call (contracts/16 section 7.6). */
export const BATCH_MAX = 50;

/**
 * Kinds never answered together: a budget hold takes a new limit, a tool server binds each tool's risk, and an agent's
 * or application's approval binds its policy digest, which `answer-many` (`{kind, ids, decision, note}`) cannot carry.
 */
const ALONE: ReadonlySet<string> = new Set(["budget_hold", "workload_budget_hold", "tool_server", "workload", "attachment"]);

/** The key an item is ticked and opened under. */
export const itemKey = (i: Pick<InboxItem, "kind" | "id">): string => `${i.kind}:${i.id}`;

/**
 * Whether ticked items can be answered together: at least two, each the service says is yours, each taking a plain yes
 * or no (a gate of the decision shape, never a kind in `ALONE`), and at least one of them opened in this selection, so
 * nobody approves a batch without having read one of its items (contracts/16 section 7.6).
 */
export function batchCheck(items: readonly InboxItem[], opened: ReadonlySet<string>): { ok: boolean; reason: string } {
  if (items.length < 2) return { ok: false, reason: "Tick at least two items to answer them together." };
  for (const i of items) {
    if (i.can_answer !== true) return { ok: false, reason: `${kindLabel(i.kind)} ${i.subject.name}: ${i.can_answer === false ? (i.why_not ?? "not yours to answer") : "the service did not say whether you may answer it; open it on its own"}.` };
    if ((i.kind === "run_gate" || i.kind === "approval_request") && i.detail.shape !== "decision") return { ok: false, reason: `${kindLabel(i.kind)} ${i.id} takes a ${String(i.detail.shape)} answer; open it on its own.` };
    if (ALONE.has(i.kind)) return { ok: false, reason: `A ${kindLabel(i.kind).toLowerCase()} is answered on its own.` };
  }
  if (!items.some((i) => opened.has(itemKey(i)))) return { ok: false, reason: "Open one of the ticked items first, to read what you approve." };
  return { ok: true, reason: "" };
}

/** Whether every ticked item takes a refusal (the service lists `reject` among its decisions). */
export function batchRejectable(items: readonly InboxItem[]): boolean {
  return items.length > 0 && items.every((i) => i.decisions.includes("reject"));
}

/** One `POST /api/inbox/answer-many` body. */
export interface BatchCall {
  kind: Kind;
  ids: string[];
  decision: "approve" | "reject";
  note: string;
}

/**
 * The calls a batch answer takes: one per kind, each with at most `BATCH_MAX` ids. An approval keeps the note only for
 * kinds whose path records one; a refusal sends it as its reason.
 */
export function batchCalls(items: readonly InboxItem[], decision: "approve" | "reject", note: string): BatchCall[] {
  const byKind = new Map<Kind, string[]>();
  for (const i of items) byKind.set(i.kind, [...(byKind.get(i.kind) ?? []), i.id]);
  const calls: BatchCall[] = [];
  for (const [kind, ids] of byKind) {
    const kept = decision === "reject" || carries(kind).note ? note : "";
    for (let n = 0; n < ids.length; n += BATCH_MAX) calls.push({ kind, ids: ids.slice(n, n + BATCH_MAX), decision, note: kept });
  }
  return calls;
}

/** Counts per view, for the chips and the figures. */
export function counts(items: readonly InboxItem[], now: number): { mine: number; others: number; overdue: number; soon: number } {
  let mine = 0, others = 0, overdue = 0, soon = 0;
  for (const i of items) {
    if (viewOf(i) === "mine") mine++;
    else others++;
    const t = i.deadline ? Date.parse(i.deadline) : NaN;
    if (!Number.isNaN(t)) {
      if (t <= now) overdue++;
      else if (t - now <= 3_600_000) soon++;
    }
  }
  return { mine, others, overdue, soon };
}

/** The page that manages each policy-change target (contracts/16 section 7: catalogue rules and models, controls, releases). */
const TARGET_PAGE: Record<string, string> = {
  catalogue_route: "/configuration?tab=models",
  catalogue_model: "/configuration?tab=models",
  control: "/guardrails",
  release: "/control",
};

/**
 * The console page where an item's subject is managed: the dialog's "Go to page". Routes follow the navigation
 * (`api/console-ia.md` section 3 and `components/shell/nav.ts`); every one is a page under `app/`.
 */
export function pageHref(i: Pick<InboxItem, "kind" | "id" | "detail" | "subject">): string {
  const id = encodeURIComponent(i.id);
  const workload = `/workloads/${encodeURIComponent(i.subject.id || i.id)}`;
  switch (i.kind) {
    case "run_gate":
      return `/runs?id=${id}`;
    case "budget_hold":
      return `/runs?id=${encodeURIComponent(String(i.detail.run ?? ""))}`;
    case "attachment":
    case "workload":
      return `/workloads/${id}`;
    case "policy_change":
      return TARGET_PAGE[String(i.detail.target_kind ?? "")] ?? "/policy";
    case "use_case":
      return "/workloads#use-cases";
    case "tool_server":
      return "/configuration?tab=tools";
    case "peer":
      return "/peers";
    case "model_connection":
      return "/configuration?tab=models";
    case "approval_request":
    case "workload_budget_hold":
    case "routing":
      return workload;
    case "grant":
      return "/access/grants";
    case "dataset":
      return "/datasets";
    default:
      return "/approvals";
  }
}

/**
 * The kinds whose answer path keeps a note with the answer: run gates and every stored approval request (application
 * gates, workload budget holds, grants, routing notices), and policy change approvals. Mirrors the service's dispatch
 * (`api/routes/approvals.py`) until the service states it per item (patch request to approvals).
 */
const KEEPS_NOTE: ReadonlySet<string> = new Set(["run_gate", "approval_request", "workload_budget_hold", "policy_change", "grant", "routing"]);

/**
 * What an answer carries beside the decision: a note with an approval, a reason with a refusal. The service's inbox
 * hands each answer to the surface's own path, which keeps a note only for the kinds above; a policy change refusal
 * needs a reason, and a model connection refusal may give one.
 */
export function carries(kind: Kind): { note: boolean; reason: "required" | "optional" | "none" } {
  const reason = kind === "policy_change" ? "required" : kind === "model_connection" ? "optional" : "none";
  return { note: KEEPS_NOTE.has(kind), reason };
}

/* ═══════════════════ what a row and a dialog say ═══════════════════ */

/**
 * Why nobody can answer, without the words the row already says: the service's sentence may open with "nobody can
 * answer this item:", which the line "Nobody can answer this" above it repeats.
 */
export function nobodyReason(why: string | null | undefined): string {
  const t = (why ?? "").trim().replace(/^nobody can answer [^:]{0,80}:\s*/i, "");
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : "";
}

/** The digest an approval of an agent or application binds to; empty when the item does not carry one. */
export function digestOf(i: Pick<InboxItem, "kind" | "detail">): string {
  if (i.kind !== "attachment" && i.kind !== "workload") return "";
  const d = i.detail.digest ?? i.detail.policy_digest;
  return typeof d === "string" ? d : "";
}

/* ═══════════════════ a tool server's approval ═══════════════════ */

/**
 * What a tool server's approval binds to, from the item shown: the registration digest (address, headers, gateway)
 * always, and the pinned list's digest when the list itself is approved (not while its credentials wait). The service
 * refuses with 409 when either no longer matches the server as stored, so nothing is approved that was not reviewed.
 * Null when the registration digest was not read.
 */
export function toolBindingOf(i: Pick<InboxItem, "kind" | "detail">): { registration_digest: string; digest?: string } | null {
  if (i.kind !== "tool_server") return null;
  const registration = str(i.detail.registration_digest);
  if (!registration) return null;
  const pin = i.detail.credentials_waiting === true ? "" : str(i.detail.digest);
  return { registration_digest: registration, ...(pin ? { digest: pin } : {}) };
}

export const TOOL_RISKS = ["read", "write", "risky", "destructive"] as const;
export const DATA_CLASSES = ["public", "internal", "confidential", "restricted"] as const;

export interface PinnedToolFact {
  name: string;
  description: string;
  /** The risk set for this pin; "" when none is set (the platform then counts the tool destructive). */
  risk: string;
  risk_from_hints: string;
  outbound: boolean;
}

/** What a platform admin decides when approving a pinned tool list: each tool's risk, the read tools that send data outside, the most sensitive class of data. */
export interface ToolDecision {
  risks: Record<string, string>;
  outbound: Record<string, boolean>;
  max_data_class: string;
}

/**
 * The pinned tools a tool-server item carries, or null when the item does not carry its list (the list could not be
 * read, or its credentials wait first). Approving a pinned list without it would drop each tool's risk and outbound mark.
 */
export function pinnedToolsOf(i: Pick<InboxItem, "kind" | "detail">): PinnedToolFact[] | null {
  if (i.kind !== "tool_server" || i.detail.credentials_waiting === true || !Array.isArray(i.detail.tools)) return null;
  return (i.detail.tools as unknown[]).map(objOf).map((t) => ({ name: str(t.name), description: str(t.description), risk: str(t.risk), risk_from_hints: str(t.risk_from_hints), outbound: t.outbound === true }));
}

/**
 * The decision to start from: each tool's risk as set for this pin (none is kept across a changed list, so a changed
 * tool starts unset, which counts as destructive), the tools marked as sending data outside now or at the last
 * approval, and the server's data class as it stands.
 */
export function toolPrefill(i: Pick<InboxItem, "kind" | "detail">): ToolDecision {
  const tools = pinnedToolsOf(i) ?? [];
  const before = new Set(Array.isArray(i.detail.last_outbound) ? (i.detail.last_outbound as unknown[]).map(str) : []);
  const cls = str(i.detail.max_data_class);
  return {
    risks: Object.fromEntries(tools.map((t) => [t.name, (TOOL_RISKS as readonly string[]).includes(t.risk) ? t.risk : ""])),
    outbound: Object.fromEntries(tools.map((t) => [t.name, t.outbound || before.has(t.name)])),
    max_data_class: (DATA_CLASSES as readonly string[]).includes(cls) ? cls : "public",
  };
}

/**
 * The approval body the tool server takes, as its own page sends it: the risks that are set, the data class, and the
 * read tools marked as sending data outside (a tool at write or above counts as sending already).
 */
export function toolApprovalBody(d: ToolDecision): { risks: Record<string, string>; max_data_class: string; outbound?: string[] } {
  const risks = Object.fromEntries(Object.entries(d.risks).filter(([, v]) => v));
  const outbound = Object.entries(d.outbound).filter(([name, on]) => on && risks[name] === "read").map(([name]) => name);
  return { risks, max_data_class: d.max_data_class, ...(outbound.length ? { outbound } : {}) };
}

/* ═══════════════════ who may answer, as the service says ═══════════════════ */

/** The line under "Who may answer": a headline in a tone, and the person's own reason when nobody can answer. */
export interface Answerable {
  tone: "ok" | "warn" | "err" | "neutral";
  head: string;
  /** The person's own reason (`why_not`), shown as a second line when the headline is "Nobody can answer this". */
  own: string;
}

/**
 * The service's reading in words. "Nobody can answer this" keeps the person's own `why_not` as a second line (the run's
 * starter still reads that they started it). A reading the service did not send is said so, never taken as yes.
 */
export function answerable(i: Pick<InboxItem, "can_answer" | "why_not" | "nobody_can_answer">): Answerable {
  if (i.nobody_can_answer === true) return { tone: "err", head: "Nobody can answer this", own: i.why_not ?? "" };
  if (i.can_answer === true) return { tone: "ok", head: "Yours to answer", own: "" };
  if (i.can_answer === false) return { tone: "warn", head: i.why_not || "Not yours to answer.", own: "" };
  return { tone: "neutral", head: "The service did not say whether you may answer; it checks when you do.", own: "" };
}

/** Whether the answer buttons are off: the service says you may not answer, or that nobody can. */
export function barred(i: Pick<InboxItem, "can_answer" | "nobody_can_answer">): boolean {
  return i.can_answer === false || i.nobody_can_answer === true;
}

/** An application gate's stage in words: an `output` stage is a release review of what the workload produced (RW-01). */
export function stageLabel(detail: Record<string, unknown>): string {
  return detail.stage === "output" ? "Output review: approving releases it to the recipients below" : detail.stage === "scope" ? "Scope decision" : "";
}

/** A person, or list of people, from an item's detail in one short label each. */
export function peopleOf(v: unknown): string[] {
  return (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]).map((x) => personLabel(personOf(x)) || (typeof x === "string" ? x : "")).filter(Boolean);
}
