/**
 * The approval inbox, as data: the service's inbox item with the facts it carries in `detail`, the answered listing,
 * and the filters, order and batches the page draws. Pure: nothing here reads the network (lib/api/approvals-ui.ts does).
 *
 * Who may answer is the service's reading alone (`can_answer`, `why_not`, `nobody_can_answer`, `nobody_why` from
 * `GET /api/inbox`); the console computes no eligibility of its own. The answer path checks everything again, and its
 * refusal is what the dialog shows.
 */
import type { Permission } from "@/lib/permissions";
import type { Resource } from "@/components/shell/resource";
import type { PinnedTool } from "@/lib/api/l6";
import { withheldText } from "@/lib/gates";
import { RUNS_HIDDEN } from "@/lib/runs-hidden";
import { timesHere } from "@/lib/when";
import { riskPrefill, toolHints, type RiskDecision, type RiskTool } from "@/lib/mcp-registry";

/** Every kind of item the inbox lists, in the service's words. */
export const KINDS = [
  "run_gate",
  "budget_hold",
  "approval_request",
  "workload_budget_hold",
  "attachment",
  "policy_change",
  "use_case",
  "use_case_binding",
  "tool_server",
  "tool_gateway",
  "peer",
  "model_connection",
  "workload",
  "grant",
  "sso_app",
  "authz_catalogue",
  "gate",
  "onboarding_bundle",
  "add_request",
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
  attachment: "New agent",
  policy_change: "Policy change",
  use_case: "Use case",
  use_case_binding: "Use case binding",
  tool_server: "Tool server",
  tool_gateway: "Tool gateway",
  peer: "Peer",
  model_connection: "Model connection",
  workload: "Workload approval",
  grant: "Access grant",
  sso_app: "Sign-in app change",
  authz_catalogue: "Authorization catalogue",
  gate: "Application gate",
  onboarding_bundle: "Onboarding bundle",
  add_request: "New app or agent",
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

/** A hold's title is what the app was told, with its times in UTC: here in the reader's own time zone, like the times beside it. */
const heldTitle = (kind: string, title: string, at: string): string => (kind.endsWith("budget_hold") ? timesHere(title, at) : title);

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
  /** The service's reading that they may refuse it even where they may not approve: their own sign-in request. */
  can_refuse?: boolean;
  /** The service's reading that refusing it is all that is left: it doesn't show what it changes, or is out of date. It waits for you. */
  only_refuse?: boolean;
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
  /** The decisions whose answer keeps a note (approvals/inbox.py `keeps_note`); a note on any other is refused with 400. Empty when not served. */
  keeps_note: string[];
  detail: Record<string, unknown>;
  /** Whose it is and what was used are left out: the reader neither sees the app's runs nor may answer it. */
  runs_hidden?: boolean;
}

/** One answered item: who answered, how, when. */
export interface AnsweredItem {
  /** The listing's kind: `run_gate`, `gate`, `budget_hold` (a workload's limit), `grant`, `routing` or `policy_change`. */
  kind: string;
  id: string;
  /** The workload it belongs to; "" for a platform request. */
  subject: string;
  title: string;
  outcome: string;
  tone: "ok" | "err" | "warn";
  by: string;
  at: string;
  note: string;
  /** The answer was a platform admin's override of a named workload role. */
  override: boolean;
  /** The digest the answer was given on (the run's, the request's, the change's id). */
  digest: string;
  /** The run a run gate's answer belongs to; "" for other kinds. */
  run: string;
  /** How it was answered, in the service's word (`via`); "" when the service sent none. */
  via: string;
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

/** Who asked for an item; hidden from who may not answer it and sees none of the app's runs. */
export const askedBy = (i: Pick<InboxItem, "asked_by" | "runs_hidden">): string => personLabel(i.asked_by) || (i.runs_hidden ? RUNS_HIDDEN : "not recorded");

/* ═══════════════════ reading the service's fields ═══════════════════ */

type Raw = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const objOf = (v: unknown): Raw => (v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : {});
const enc = encodeURIComponent;

/** The permission each kind's answer needs, for a service item that does not name it. */
const PERMISSION_OF: Record<string, Permission> = {
  attachment: "configure",
  policy_change: "configure",
  tool_server: "configure",
  tool_gateway: "configure",
  model_connection: "configure",
  workload: "configure",
  grant: "iam",
  // RW-101: an SSO app change is a reviewed change through the same request path grants use.
  sso_app: "iam",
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
  sso_app: ["approve", "reject"],
  routing: ["approve", "reject"],
  dataset: ["approve"],
  add_request: ["approve", "reject"],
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
      // A run gate whose content is withheld from this reader comes titled with the marker (approvals builds it with `str()`).
      title: withheldText(r.title) ?? (heldTitle(kind, str(r.title), str(r.asked_at) || str(created.at)) || str(r.summary) || id),
      asked_by: personOf(r.asked_by ?? created.by),
      asked_at: str(r.asked_at) || str(created.at) || null,
      deadline: str(r.deadline) || null,
      state: str(r.state),
      can_answer: typeof r.can_answer === "boolean" ? r.can_answer : null,
      can_refuse: r.can_refuse === true,
      only_refuse: r.only_refuse === true,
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
      keeps_note: arr(r.keeps_note).map(str).filter(Boolean),
      detail: objOf(r.detail),
      ...(r.runs_hidden === true ? { runs_hidden: true } : {}),
    };
  });
}

/* ═══════════════════ answered ═══════════════════ */

/** How the service marks an answer a platform admin gave past a named workload role (contracts/16 section 11.10). */
export const OVERRIDE = "platform_admin_override";

/** Whether answering this waiting item would be recorded as a platform-admin override: the service's `answers_as`, or `answered_as` where it names it on the item. */
export const answersAsOverride = (i: Pick<InboxItem, "answers_as" | "answered_as">): boolean => i.answers_as === OVERRIDE || i.answered_as === OVERRIDE;

/** How an answered item's kind reads: the listing's `budget_hold` is a workload's limit (an approval request), `gate` an application gate. */
export function answeredKindLabel(k: string): string {
  return k === "budget_hold" ? KIND_LABEL.workload_budget_hold : kindLabel(k);
}

/** An answered item as `GET /api/inbox?state=answered` serves it (approvals/answered.py `_item`), read defensively. */
export function answeredOf(raw: unknown[]): AnsweredItem[] {
  return raw.map(objOf).map((r) => {
    const st = str(r.state);
    const approved = typeof r.approved === "boolean" ? r.approved : null;
    const outcome =
      st === "expired" ? "Expired" : st === "withdrawn" ? "Withdrawn by the workload" : approved === true ? "Approved" : approved === false ? "Refused" : "Answered";
    const by = personOf(r.answered_by);
    return {
      kind: str(r.kind),
      id: str(r.id),
      subject: str(r.workload),
      title: withheldText(r.title) ?? (heldTitle(str(r.kind), str(r.title), str(r.answered_at)) || str(r.id)),
      outcome,
      tone: st === "expired" || approved === false ? ("err" as const) : st === "withdrawn" ? ("warn" as const) : ("ok" as const),
      by: personLabel(by),
      at: str(r.answered_at),
      note: str(r.note),
      override: str(r.answered_as) === OVERRIDE,
      digest: str(r.digest),
      run: str(r.run),
      via: str(r.via),
    };
  });
}

/**
 * How an answer was given, from the service's `via` (approvals/answered.py): a request is answered in the console, through
 * a signed link, by its deadline, or withdrawn by its workload; a run gate is `link`, or `person` for every other answer
 * (the service does not tell the console, a resume or a deadline apart there, so neither does this line). The previous
 * console's words (`inbox`, `resume`, `timeout`, `journal`) are kept for answers recorded with them. A word this console
 * does not know is shown as the service sent it; no `via` is "not recorded", never a guess.
 */
const VIA: Record<string, string> = {
  console: "In the console",
  inbox: "In the console",
  resume: "By resuming the run",
  link: "Through a signed link",
  deadline: "By timeout, nobody answered",
  timeout: "By timeout, nobody answered",
  workload: "Withdrawn by the workload",
  journal: "Read back from the journal",
  person: "Not through a link",
};

export function viaLabel(via: string | null | undefined): string {
  const v = (via ?? "").trim();
  if (!v) return "not recorded";
  return VIA[v] ?? v.replace(/_/g, " ");
}

/* ═══════════════════ decided budget holds ═══════════════════ */

/**
 * A run's budget hold once decided, as `GET /api/budget/holds?state=continued|stopped` serves it (budgets/paused.py
 * `_view`): continued under a new ceiling, or stopped, by whom, when, and why. The service takes no `state=decided`
 * (only waiting, continued, stopped), so the two decided states are read apart and shown together.
 */
export interface DecidedHold {
  id: string;
  run: string;
  /** The agent's name, else its id. */
  agent: string;
  /** The budget reached: `run` (its own), `deployment` or `use_case` (shared budgets that no longer exist: only in history). */
  scope: string;
  /** The use case, for a budget one had before those were removed. */
  key: string;
  limit: number | null;
  used: number | null;
  /** `continued` or `stopped`, as served. */
  state: string;
  /** The new ceiling a continued hold was given; null when the service did not record one. */
  raised_to: number | null;
  by: string;
  byTeam: string;
  at: string;
  /** The reason given with the decision. */
  reason: string;
  /** Why the run paused, in the service's sentence. */
  paused_because: string;
  paused_at: string;
}

export const HOLDS_CONTINUED_PATH = "/api/budget/holds?state=continued";
export const HOLDS_STOPPED_PATH = "/api/budget/holds?state=stopped";

const numOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** One `GET /api/budget/holds?state=` body as decided holds. A body without a `holds` list is a failed read (it throws), never "none". */
export function decidedHoldsOf(body: unknown): DecidedHold[] {
  const b = objOf(body);
  if (!Array.isArray(b.holds)) throw new Error("GET /api/budget/holds answered without a holds list");
  return b.holds.map(objOf).map((h) => {
    const by = objOf(h.decided_by);
    return {
      id: str(h.id),
      run: str(h.run),
      agent: str(h.agent_name) || str(h.agent),
      scope: str(h.scope),
      key: str(h.key),
      limit: numOrNull(h.limit),
      used: numOrNull(h.used),
      state: str(h.state),
      raised_to: numOrNull(h.raised_to),
      by: personLabel(personOf(h.decided_by)),
      byTeam: str(by.team),
      at: str(h.decided_at),
      reason: str(h.reason),
      paused_because: str(h.paused_because),
      paused_at: str(h.paused_at),
    };
  });
}

/** The continued and the stopped holds as one list, the latest decision first. */
export function joinDecided(continued: readonly DecidedHold[], stopped: readonly DecidedHold[]): DecidedHold[] {
  return [...continued, ...stopped].sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0) || a.id.localeCompare(b.id));
}

/**
 * Two reads shown as one. There is data only when both succeeded; a read that failed, or is not served, is what shows
 * (its error), never half a list or an empty one. Try again asks both again.
 */
export function bothReads<A, B, T>(a: Resource<A>, b: Resource<B>, join: (a: A, b: B) => T): Resource<T> {
  const reload = () => {
    a.reload();
    b.reload();
  };
  const refreshing = a.refreshing || b.refreshing;
  const off = [a, b].find((r) => r.status === "unavailable");
  if (off) return { status: "unavailable", data: undefined, error: off.error, scoped: null, refreshing, retryAt: null, reload };
  const failed = [a, b].find((r) => r.status === "error");
  if (failed) return { status: "error", data: undefined, error: failed.error, stale: false, scoped: null, refreshing, retryAt: failed.retryAt ?? null, reload };
  if (a.status !== "ready" || b.status !== "ready" || a.data === undefined || b.data === undefined) return { status: "loading", data: undefined, error: null, scoped: null, refreshing, reload };
  return { status: "ready", data: join(a.data, b.data), error: null, scoped: null, refreshing, retryAt: null, reload };
}

/** The decided holds the Answered view shows: decided within the window (`from`, ms), of the kind picked (a run's budget hold), matching the search. */
export function decidedHoldsShown(holds: readonly DecidedHold[], from: number, kind: string, term: string): DecidedHold[] {
  if (kind && kind !== "budget_hold") return [];
  const t = term.trim().toLowerCase();
  return holds.filter((h) => (Date.parse(h.at) || 0) >= from && (!t || [h.agent, h.run, h.id, h.by, h.reason, KIND_LABEL.budget_hold].some((x) => x.toLowerCase().includes(t))));
}

/** Dollars to the millionth the service records, never in scientific notation (as components/budget-holds-parts.tsx `budgetDollars` writes them). */
export function holdDollars(n: number): string {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: Math.abs(n) < 1 ? 6 : 2 });
}

/** The budget a hold reached, in words. */
export function holdBudget(h: Pick<DecidedHold, "scope" | "key">): string {
  if (h.scope === "run") return "Its own budget";
  if (h.scope === "deployment") return "The whole-Saros budget (since removed)";
  if (h.scope === "use_case") return `The budget of use case ${h.key || "not named"} (since removed)`;
  return "A budget the service does not name";
}

/** What was spent against the budget reached, or "not recorded". */
export function holdSpent(h: Pick<DecidedHold, "used" | "limit">): string {
  if (h.used === null || h.limit === null) return "not recorded";
  return `${holdDollars(h.used)} of ${holdDollars(h.limit)} spent`;
}

/**
 * A decided hold's outcome: Continued (with the new ceiling: the run's own budget raised, or, for a period budget, how far
 * this run may go on while the budget itself stays as it is) or Stopped. A ceiling the service did not record is said so.
 */
export function holdOutcome(h: Pick<DecidedHold, "state" | "raised_to" | "scope">): { tone: "ok" | "err" | "warn"; label: string; ceiling: string } {
  if (h.state === "stopped") return { tone: "err", label: "Stopped", ceiling: "" };
  if (h.state !== "continued") return { tone: "warn", label: h.state ? h.state.charAt(0).toUpperCase() + h.state.slice(1) : "not recorded", ceiling: "" };
  if (h.raised_to === null) return { tone: "ok", label: "Continued", ceiling: "New ceiling not recorded" };
  const to = holdDollars(h.raised_to);
  const ceiling = h.scope === "run" ? `Budget raised to ${to}` : h.scope === "deployment" || h.scope === "use_case" ? `May go on until ${to} is spent in the period` : `New ceiling ${to}`;
  return { tone: "ok", label: "Continued", ceiling };
}

/** One gate on a run's approval path (`GET /api/inbox?run=<id>`), in journal order: what it asked and its answer, or none while it waits. */
export interface PathGate {
  node: string;
  opened_at: string;
  asks: string;
  seq: number;
  answer: AnsweredItem | null;
}

export interface RunPath {
  run: string;
  workload: string;
  digest: string;
  state: string;
  gates: PathGate[];
}

/** A run's approval path as the service serves it; the gates keep the service's order (journal sequence). */
export function runPathOf(body: unknown): RunPath {
  const b = objOf(body);
  return {
    run: str(b.run),
    workload: str(b.workload),
    digest: str(b.digest),
    state: str(b.state),
    gates: arr(b.gates)
      .map(objOf)
      .map((g) => ({ node: str(g.node), opened_at: str(g.opened_at), asks: str(g.asks), seq: typeof g.seq === "number" ? g.seq : 0, answer: g.answer ? answeredOf([g.answer])[0] : null })),
  };
}

/* ═══════════════════ filters, order, batches ═══════════════════ */

export type View = "mine" | "others" | "overdue" | "answered" | "exceptions";

/** The two views of what still waits. */
export type Waiting = "mine" | "others";

/**
 * Which waiting view an item belongs to: yours to answer (including "not known", so nothing you may answer is hidden
 * from you; the service decides when you answer) and one you can only refuse, or waiting on others (you may not, with the reason).
 */
export function viewOf(i: Pick<InboxItem, "can_answer" | "only_refuse">): Waiting {
  return i.can_answer === false && i.only_refuse !== true ? "others" : "mine";
}

/** Whether a waiting item's deadline has passed: a deadline the service did not send, or one that does not parse, is never overdue. */
export function isOverdue(i: Pick<InboxItem, "deadline">, now: number): boolean {
  const t = i.deadline ? Date.parse(i.deadline) : NaN;
  return !Number.isNaN(t) && t <= now;
}

/**
 * The Overdue chip's figure: how many waiting items are overdue, from a read that succeeded. Undefined (no figure) while
 * the inbox is unread or after a failed read (`failure` from the read, `error` thrown), so a failure never shows as zero.
 */
export function overdueFigure(read: { failure: string; items: readonly Pick<InboxItem, "deadline">[] } | null, error: string, now: number): number | undefined {
  if (!read || error || read.failure) return undefined;
  return read.items.filter((i) => isOverdue(i, now)).length;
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
const ALONE: ReadonlySet<string> = new Set(["budget_hold", "workload_budget_hold", "tool_server", "tool_gateway", "workload", "attachment", "add_request"]);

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
 * The calls a batch answer takes: one per kind, each with at most `BATCH_MAX` ids. The note goes only with a kind
 * whose items keep a note for this decision (each item's `keeps_note`); elsewhere the service would refuse it (400).
 */
export function batchCalls(items: readonly InboxItem[], decision: "approve" | "reject", note: string): BatchCall[] {
  const byKind = new Map<Kind, string[]>();
  for (const i of items) byKind.set(i.kind, [...(byKind.get(i.kind) ?? []), i.id]);
  const calls: BatchCall[] = [];
  for (const [kind, ids] of byKind) {
    const kept = items.filter((i) => i.kind === kind).every((i) => keepsNote(i, decision)) ? note : "";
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
    if (isOverdue(i, now)) overdue++;
    else if (!Number.isNaN(t) && t - now <= 3_600_000) soon++;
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
      if (i.detail.target_kind === "spend_restart" && i.detail.target_id) return `/workloads/${encodeURIComponent(String(i.detail.target_id))}?tab=policy#daily-limit`;
      return TARGET_PAGE[String(i.detail.target_kind ?? "")] ?? "/policy";
    case "use_case":
    case "use_case_binding":
      return "/workloads#use-cases";
    case "tool_server":
    case "tool_gateway":
      return "/configuration?tab=tools";
    case "peer":
      // The peer's own row on the sources tab (components/peers.tsx renders `id="peer-<id>"`).
      return `/configuration?tab=sources#peer-${id}`;
    case "model_connection":
      // The connections panel on the providers tab (components/configuration.tsx `Panel id="model-connections"`).
      return "/configuration?tab=providers#model-connections";
    case "approval_request":
    case "workload_budget_hold":
    case "routing":
      return workload;
    case "grant":
      return "/access/users";
    case "sso_app":
      // Access, where the sign-in apps are kept (access-ui's own apps page is not in this tree yet).
      return "/access/sign-in";
    case "dataset":
      return "/datasets";
    default:
      return "/approvals";
  }
}

/** Whether answering `i` with `decision` keeps a note: the service's own `keeps_note` list for the item, never a table here. */
export function keepsNote(i: Pick<InboxItem, "keeps_note">, decision: string): boolean {
  return i.keeps_note.includes(decision);
}

/** Whether a refusal of this kind needs its reason (a policy change), may give one (a model connection), or takes none. */
export function refusalReason(kind: string): "required" | "optional" | "none" {
  return kind === "policy_change" ? "required" : kind === "model_connection" ? "optional" : "none";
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
  // A tool gateway is approved at the digest the approver reviewed (RW-60), as an agent or application is at its policy's.
  if (i.kind === "tool_gateway") return typeof i.detail.digest === "string" ? i.detail.digest : "";
  if (i.kind !== "attachment" && i.kind !== "workload") return "";
  const d = i.detail.digest ?? i.detail.policy_digest;
  return typeof d === "string" ? d : "";
}

/* ═══════════════════ a tool server's approval ═══════════════════ */

/** The kinds approved with the digest the approver reviewed, refused with 409 when it changed: tool servers and tool gateways (RW-60). */
export const DIGEST_BOUND: ReadonlySet<string> = new Set(["tool_server", "tool_gateway"]);

/** Whether a tool server's credentials wait for a platform admin: the item's served `state`. */
export const credentialsWaiting = (i: Pick<InboxItem, "kind" | "state">): boolean => i.kind === "tool_server" && i.state === "credentials_waiting";

/**
 * What a tool server's approval binds to: the registration digest (address, headers, gateway) always, read from
 * `GET /api/mcp` when its dialog opens (the inbox item does not carry it) and laid on the item as
 * `detail.registration_digest`; and the pin's digest (`detail.pin_digest`) when the list itself is approved, never while
 * its credentials wait. The service refuses with 409 when either no longer matches, so nothing is approved that was not
 * reviewed. Null when the registration digest was not read.
 */
export function toolBindingOf(i: Pick<InboxItem, "kind" | "state" | "detail">): { registration_digest: string; digest?: string } | null {
  if (i.kind !== "tool_server") return null;
  const registration = str(i.detail.registration_digest);
  if (!registration) return null;
  const pin = credentialsWaiting(i) ? "" : str(i.detail.pin_digest);
  return { registration_digest: registration, ...(pin ? { digest: pin } : {}) };
}

/** A tool's annotations (the server's hints) in words, as the tool server's page shows them. */
function hintsOf(t: Raw): string[] {
  return toolHints({ annotations: objOf(t.hints) as PinnedTool["annotations"], risk_from_hints: str(t.risk_from_hints) || undefined }).hints;
}

/**
 * The pinned tools a tool-server item carries, as rows of the one risk table (components/tool-servers.tsx `RiskTable`),
 * or null when the item carries no list (its credentials wait first, or it was not served). Approving a pinned list
 * without it would drop each tool's risk and outbound mark.
 */
export function pinnedToolsOf(i: Pick<InboxItem, "kind" | "state" | "detail">): RiskTool[] | null {
  if (i.kind !== "tool_server" || credentialsWaiting(i) || !Array.isArray(i.detail.tools)) return null;
  return (i.detail.tools as unknown[]).map(objOf).map((t) => ({ name: str(t.name), description: str(t.title) || str(t.description), risk: str(t.risk), risk_from_hints: str(t.risk_from_hints), outbound: t.outbound === true, hints: hintsOf(t) }));
}

/** The decision to start from (lib/mcp-registry `riskPrefill`): the risks set for this pin, the tools marked now or at the last approval, the data class. */
export function toolPrefill(i: Pick<InboxItem, "kind" | "state" | "detail">): RiskDecision {
  const last = objOf(i.detail.last_approval);
  return riskPrefill(pinnedToolsOf(i) ?? [], str(i.detail.max_data_class), arr(last.outbound).map(str));
}

/* ═══════════════════ who may answer, as the service says ═══════════════════ */

/** The line under "Who may answer": a headline in a tone, and the person's own reason when nobody can answer. */
export interface Answerable {
  tone: "ok" | "warn" | "err" | "neutral";
  head: string;
  /** The person's own reason (`why_not`), shown as a second line when the headline is "Nobody can answer this" or "This can only be refused". */
  own: string;
}

/**
 * The service's reading in words. "Nobody can answer this" keeps the person's own `why_not` as a second line (the run's
 * starter still reads that they started it). A reading the service did not send is said so, never taken as yes.
 */
export function answerable(i: Pick<InboxItem, "can_answer" | "why_not" | "nobody_can_answer" | "only_refuse">): Answerable {
  if (i.only_refuse === true) return { tone: "warn", head: "This can only be refused", own: (i.why_not ?? "").replace(/^./, (c) => c.toUpperCase()) };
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

/**
 * A registered gate's name on an application gate: a request opened with `gate` carries `subject: {use_case, gate}`
 * (api/approvals.md 10.29), served in the item's `detail.subject`. "" when the request names no registered gate.
 */
export function gateName(detail: Record<string, unknown>): string {
  const s = objOf(detail.subject);
  const gate = str(s.gate);
  if (!gate) return "";
  const uc = str(s.use_case);
  return uc ? `gate ${gate} of ${uc}` : `gate ${gate}`;
}

/** A person, or list of people, from an item's detail in one short label each. */
export function peopleOf(v: unknown): string[] {
  return (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]).map((x) => personLabel(personOf(x)) || (typeof x === "string" ? x : "")).filter(Boolean);
}
