/**
 * The approval inbox, as data: one item shape over every approval surface, who may answer each item, and the
 * filters and order the page draws. Pure: nothing here reads the network (lib/api/approvals-ui.ts does).
 *
 * The item shape is the service's own `InboxItem` (`GET /api/inbox`), so the page reads the same thing whether the
 * service serves the inbox or the console assembles it from the existing lists. Two extensions: `can_answer` may be
 * null, "not known", when the console cannot tell (the service always says yes or no), and `reading_by` says whose
 * reading `can_answer` is.
 *
 * The console's reading of who may answer mirrors each surface's own rule (the permission its address needs, then
 * its second-person rule, with the deployment's `second_person` control where that surface reads it). It is a
 * reading only: the answer path checks everything itself, and its refusal is what the dialog shows.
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
  /** Yes, no (with `why_not`), or null when the console cannot tell. */
  can_answer: boolean | null;
  /** Whose reading `can_answer` is: the service's own (verified), or this console's from the lists (unverified). */
  reading_by: "service" | "console";
  why_not: string | null;
  nobody_can_answer: boolean | null;
  nobody_why: string | null;
  permission: Permission;
  decisions: string[];
  answer_path: string;
  source_path: string;
  changes_requested: { by: PersonRef; at: string; note: string }[];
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
}

/** The person looking, as the session names them. */
export interface Me {
  sub: string;
  email: string;
  roles: readonly string[];
  appRoles: readonly string[];
  groups: readonly string[];
  permissions: readonly string[];
}

/** The switches the rules read: the deployment's `second_person` control (null when not read), and the two-person flag the tool-server list carries. Peers are always two-person. */
export interface Switches {
  secondPerson: boolean | null;
  mcpTwoPerson: boolean;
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

/** Whether a recorded person is the person looking: the same subject, or the same email. */
export function isMe(p: PersonRef | null | undefined, me: Pick<Me, "sub" | "email"> | null): boolean {
  if (!p || !me) return false;
  if (p.sub && me.sub && p.sub === me.sub) return true;
  return Boolean(p.email && me.email && lower(p.email) === lower(me.email));
}

/** A person as one short label. */
export function personLabel(p: PersonRef | null | undefined): string {
  if (!p) return "";
  return p.name || p.email || p.sub || "";
}

/* ═══════════════════ who may answer ═══════════════════ */

export interface Reading {
  can: boolean | null;
  why: string | null;
}

const YES: Reading = { can: true, why: null };
const no = (why: string): Reading => ({ can: false, why });

/** The permission a surface's address needs, checked against the session. */
function holds(me: Me, permission: Permission): Reading {
  return me.permissions.includes(permission) ? YES : no(`You do not hold ${permission}.`);
}

const isAdmin = (me: Me): boolean => me.appRoles.includes("platform_admin") || me.roles.includes("platform_admin");

/** A run gate: approve; never the run's starter nor an author of its version; one of its approver roles, or a platform admin. No switch. */
export function gateReading(me: Me, g: { started_by: PersonRef | null; authors: PersonRef[]; approvers: readonly string[] }): Reading {
  const p = holds(me, "approve");
  if (!p.can) return p;
  if (isMe(g.started_by, me)) return no("You started this run, so a second person answers its gate.");
  if (g.authors.some((a) => isMe(a, me))) return no("You wrote or changed this agent's approved version, so a second person answers.");
  if (!g.approvers.length || isAdmin(me)) return YES;
  const mine = new Set([...me.roles, ...me.appRoles, ...me.groups]);
  return g.approvers.some((r) => mine.has(r)) ? YES : no(`It needs ${g.approvers.join(" or ")}.`);
}

/** A budget hold: approve; never the run's starter. No switch. */
export function holdReading(me: Me, h: { owner: PersonRef | null }): Reading {
  const p = holds(me, "approve");
  if (!p.can) return p;
  return isMe(h.owner, me) ? no("You started this run, so another person decides its budget hold.") : YES;
}

/**
 * An attachment, or an application waiting for approval: configure; not someone who attached or registered it or
 * changed its policy before approval, while `second_person` is on.
 */
export function attachmentReading(me: Me, a: { proposed_by: PersonRef[] }, s: Switches, what: "agent" | "application" = "agent"): Reading {
  const p = holds(me, "configure");
  if (!p.can) return p;
  if (!a.proposed_by.some((x) => isMe(x, me))) return YES;
  const on = s.secondPerson;
  if (on === false) return YES;
  const who = what === "application" ? "You registered this application or changed its policy" : "You attached this agent or changed its policy";
  if (on === null) return { can: null, why: `${who}; whether a second person must approve was not read.` };
  return no(`${who}, so a second person approves it.`);
}

/** A policy change: configure; not its proposer, nor (for an attached agent's policy) the person who attached the agent, while `second_person` is on. */
export function policyChangeReading(me: Me, c: { proposed_by: PersonRef | null; attached_by: PersonRef | null }, s: Switches): Reading {
  const p = holds(me, "configure");
  if (!p.can) return p;
  const proposer = isMe(c.proposed_by, me);
  const attacher = isMe(c.attached_by, me);
  if (!proposer && !attacher) return YES;
  const on = s.secondPerson;
  if (on === false) return YES;
  const who = proposer ? "You proposed this change" : "You attached this agent";
  if (on === null) return { can: null, why: `${who}; whether a second person must approve was not read.` };
  return no(proposer ? `${who}, so someone else approves it.` : `${who}, so someone else approves a change to its policy.`);
}

/**
 * A use case: approve; not the person who registered it nor its last editor, while `second_person` is on. The list
 * does not name the last editor, so for anyone else the reading is "not known" rather than yes.
 */
export function useCaseReading(me: Me, u: { registered_by: PersonRef | null }, s: Switches): Reading {
  const p = holds(me, "approve");
  if (!p.can) return p;
  const on = s.secondPerson;
  if (on === false) return YES;
  if (isMe(u.registered_by, me)) return on === null ? { can: null, why: "You registered this use case; whether a second person must approve was not read." } : no("You registered this use case, so a second person approves it.");
  return { can: null, why: "Unless you last edited it: the list does not name the last editor." };
}

/** A tool server: configure and the platform admin role; not its registrar while two-person approval is on; only a server with something to approve. */
export function toolServerReading(me: Me, t: { added_by: PersonRef | null; status: string; pinned: boolean; credentials_waiting: boolean }, s: Switches): Reading {
  const p = holds(me, "configure");
  if (!p.can) return p;
  if (!isAdmin(me)) return no("Only a platform admin approves a tool server.");
  if (s.mcpTwoPerson && isMe(t.added_by, me)) return no("You registered this tool server, so another platform admin approves it.");
  if (t.status === "refused") return no("The screener refused this server; it is fixed and rescanned before anyone approves it.");
  if (!t.pinned && !t.credentials_waiting) return no("It has no tool list to approve yet; rescan it first.");
  return YES;
}

/** A peer: approve; never its registrar; only a peer with a signed card pinned. */
export function peerReading(me: Me, x: { added_by: PersonRef | null; has_card: boolean; signed: boolean }): Reading {
  const p = holds(me, "approve");
  if (!p.can) return p;
  if (isMe(x.added_by, me)) return no("You registered this peer, so a second person approves it.");
  if (!x.has_card) return no("It has no agent card pinned yet; rescan it once it answers.");
  if (!x.signed) return no("Its agent card is not signed, so nothing it sends could be verified.");
  return YES;
}

/** A model connection: configure; not its proposer (or the proposer of its removal), while `second_person` is on. */
export function connectionReading(me: Me, c: { proposed_by: PersonRef | null }, s: Switches): Reading {
  const p = holds(me, "configure");
  if (!p.can) return p;
  if (!isMe(c.proposed_by, me)) return YES;
  const on = s.secondPerson;
  if (on === false) return YES;
  return on === null ? { can: null, why: "You proposed this; whether a second person must approve was not read." } : no("You proposed this, so another platform admin approves it.");
}

/* ═══════════════════ building items from the existing lists ═══════════════════ */

type Raw = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const objOf = (v: unknown): Raw => (v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : {});
const enc = encodeURIComponent;

function item(base: Omit<InboxItem, "can_answer" | "reading_by" | "why_not" | "nobody_can_answer" | "nobody_why" | "changes_requested" | "detail">, r: Reading, detail: Raw, by: InboxItem["reading_by"] = "console"): InboxItem {
  return { ...base, can_answer: r.can, reading_by: by, why_not: r.can ? null : r.why, nobody_can_answer: null, nobody_why: null, changes_requested: [], detail };
}

/** Run gates from `GET /api/approvals` (`pending`). */
export function gateItems(pending: unknown[], me: Me | null): InboxItem[] {
  return pending.map((v) => {
    const g = objOf(v);
    const authors = [...arr(g.authors), g.author].map(personOf).filter((p): p is PersonRef => p !== null);
    const approvers = arr(g.approvers).map(str).filter(Boolean);
    const started = personOf(g.started_by);
    const reading = me ? gateReading(me, { started_by: started, authors, approvers }) : { can: null, why: null };
    const run = str(g.run);
    return item(
      {
        kind: "run_gate",
        id: run,
        subject: { type: "agent", id: str(g.agent), name: str(g.agent) },
        title: str(g.asks) || `Paused at ${str(g.node)}`,
        asked_by: started,
        asked_at: str(g.waiting_since) || null,
        deadline: str(g.deadline) || null,
        state: "waiting",
        permission: "approve",
        decisions: str(g.shape) === "decision" ? ["approve", "reject"] : ["answer"],
        answer_path: `/api/approvals/${enc(run)}`,
        source_path: `/runs?id=${enc(run)}`,
      },
      reading,
      { shape: str(g.shape) || "decision", approvers, node: str(g.node) },
    );
  });
}

/** Budget holds from `GET /api/budget/holds` that wait. */
export function holdItems(list: unknown[], me: Me | null): InboxItem[] {
  return list
    .map(objOf)
    .filter((h) => str(h.state) === "waiting")
    .map((h) => {
      const owner = personOf(h.owner);
      return item(
        {
          kind: "budget_hold",
          id: str(h.id),
          subject: { type: "agent", id: str(h.agent), name: str(h.agent_name) || str(h.agent) },
          title: `Run ${str(h.run)} paused at its ${str(h.measure).replace(/_/g, " ")} ceiling`,
          asked_by: owner,
          asked_at: str(h.paused_at) || null,
          deadline: str(h.expires_at) || null,
          state: "waiting",
          permission: "approve",
          decisions: ["continue", "stop"],
          answer_path: `/api/budget/holds/${enc(str(h.id))}/decide`,
          source_path: `/runs?id=${enc(str(h.run))}`,
        },
        me ? holdReading(me, { owner }) : { can: null, why: null },
        { run: str(h.run), measure: str(h.measure), limit: h.limit, used: h.used },
      );
    });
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

/** Attached agents awaiting their first approval, from `GET /api/attached`. */
export function attachmentItems(agents: unknown[], me: Me | null, s: Switches): InboxItem[] {
  return agents
    .map(objOf)
    .filter((a) => str(objOf(a.approval).state) === "awaiting")
    .map((a) => {
      const approval = objOf(a.approval);
      const proposed = arr(approval.proposed_by).map(personOf).filter((p): p is PersonRef => p !== null);
      const by = personOf(a.attached_by) ?? proposed[0] ?? null;
      return item(
        {
          kind: "attachment",
          id: str(a.id),
          subject: { type: "workload", id: str(a.id), name: str(a.name) || str(a.id) },
          title: `Attach ${str(a.name) || str(a.id)} with its policy as shown`,
          asked_by: by,
          asked_at: str(a.created_at) || null,
          deadline: null,
          state: "awaiting",
          permission: "configure",
          decisions: ["approve"],
          answer_path: `/api/attached/${enc(str(a.id))}/approve`,
          source_path: `/api/attached`,
        },
        me ? attachmentReading(me, { proposed_by: proposed.length ? proposed : by ? [by] : [] }, s) : { can: null, why: null },
        { digest: str(approval.digest), grants: arr(a.grants).map(str).filter(Boolean), gates: gateRules(arr(a.gates)), mode: str(a.mode), owner: str(a.owner) },
      );
    });
}

/** Pending policy changes from `GET /api/policy/changes`; `attachers` maps an attached agent's id to who attached it. */
export function policyChangeItems(changes: unknown[], attachers: Record<string, PersonRef | null>, me: Me | null, s: Switches): InboxItem[] {
  return changes
    .map(objOf)
    .filter((c) => str(c.state) === "pending")
    .map((c) => {
      const target = objOf(c.target);
      const kind = str(target.kind);
      const tid = str(target.id);
      const proposer = personOf(c.proposed_by);
      const attacher = kind === "attached" ? (attachers[tid] ?? null) : null;
      const summary = arr(objOf(c.diff).summary).map(str).filter(Boolean);
      return item(
        {
          kind: "policy_change",
          id: str(c.id),
          subject: { type: kind === "attached" ? "workload" : kind, id: tid, name: tid || kind },
          title: `Policy change on ${tid || kind}${summary.length ? `: ${summary[0]}` : ""}`,
          asked_by: proposer,
          asked_at: str(c.proposed_at) || null,
          deadline: null,
          state: "pending",
          permission: "configure",
          decisions: ["approve", "reject"],
          answer_path: `/api/policy/changes/${enc(str(c.id))}/approve`,
          source_path: `/api/policy/changes/${enc(str(c.id))}`,
        },
        me ? policyChangeReading(me, { proposed_by: proposer, attached_by: attacher }, s) : { can: null, why: null },
        { summary, reason: str(c.reason), effective_at: str(c.effective_at) || null, target_kind: kind },
      );
    });
}

/** Use cases awaiting approval, from `GET /api/use-cases`. */
export function useCaseItems(cases: unknown[], me: Me | null, s: Switches): InboxItem[] {
  return cases
    .map(objOf)
    .filter((u) => str(u.state) === "awaiting_approval")
    .map((u) => {
      const by = personOf(u.registered_by);
      return item(
        {
          kind: "use_case",
          id: str(u.id),
          subject: { type: "use_case", id: str(u.id), name: str(u.name) || str(u.id) },
          title: `Approve use case ${str(u.name) || str(u.id)} for ${str(u.workload) || "its workload"}`,
          asked_by: by,
          asked_at: str(u.registered_at) || null,
          deadline: null,
          state: "awaiting_approval",
          permission: "approve",
          decisions: ["approve"],
          answer_path: `/api/use-cases/${enc(str(u.id))}`,
          source_path: `/api/use-cases`,
        },
        me ? useCaseReading(me, { registered_by: by }, s) : { can: null, why: null },
        { workload: str(u.workload), autonomy: str(u.autonomy), data_classes: arr(u.data_classes).map(str), gates: arr(u.gates).length, owner: personLabel(personOf(u.owner)) },
      );
    });
}

/** Tool servers waiting for a person, from `GET /api/mcp`: pending, changed, or with credentials not yet cleared. */
export function toolServerItems(servers: unknown[], me: Me | null, s: Switches): InboxItem[] {
  return servers
    .map(objOf)
    .filter((t) => ["pending", "changed"].includes(str(t.status)) || t.credentials_waiting === true)
    .map((t) => {
      const by = personOf(t.added_by);
      const pin = objOf(t.pin);
      const tools = arr(pin.tools).map(objOf);
      const waiting = t.credentials_waiting === true;
      const last = objOf(arr(t.approvals).slice(-1)[0]);
      return item(
        {
          kind: "tool_server",
          id: str(t.id),
          subject: { type: "tool_server", id: str(t.id), name: str(t.label) || str(t.id) },
          title: waiting
            ? `Clear the credentials of tool server ${str(t.label) || str(t.id)}`
            : str(t.status) === "changed"
              ? `Approve the changed tool list of ${str(t.label) || str(t.id)}`
              : `Approve tool server ${str(t.label) || str(t.id)}`,
          asked_by: by,
          asked_at: str(t.added_at) || null,
          deadline: null,
          state: str(t.status),
          permission: "configure",
          decisions: ["approve"],
          answer_path: `/api/mcp/${enc(str(t.id))}/approve`,
          source_path: `/api/mcp`,
        },
        me ? toolServerReading(me, { added_by: by, status: str(t.status), pinned: tools.length > 0 || Boolean(pin.digest), credentials_waiting: waiting }, s) : { can: null, why: null },
        {
          url: str(t.url),
          credentials: arr(t.credentials).map(str),
          credentials_waiting: waiting,
          digest: str(pin.digest),
          tools: tools.map((x) => ({ name: str(x.name), description: str(x.description), risk: str(x.risk), risk_from_hints: str(x.risk_from_hints), outbound: x.outbound === true })),
          max_data_class: str(t.max_data_class),
          last_outbound: arr(last.outbound).map(str).filter(Boolean),
          note: str(objOf(t.last_scan).note),
        },
      );
    });
}

/** Peers waiting for a person, from `GET /api/peers`. */
export function peerItems(peers: unknown[], me: Me | null): InboxItem[] {
  return peers
    .map(objOf)
    .filter((x) => ["pending", "changed"].includes(str(x.status)))
    .map((x) => {
      const by = personOf(x.added_by);
      const card = objOf(x.card);
      const fetch = objOf(x.last_fetch);
      return item(
        {
          kind: "peer",
          id: str(x.id),
          subject: { type: "peer", id: str(x.id), name: str(x.label) || str(x.id) },
          title: str(x.status) === "changed" ? `Approve the changed agent card of ${str(x.label) || str(x.id)}` : `Approve peer ${str(x.label) || str(x.id)}`,
          asked_by: by,
          asked_at: str(x.added_at) || null,
          deadline: null,
          state: str(x.status),
          permission: "approve",
          decisions: ["approve"],
          answer_path: `/api/peers/${enc(str(x.id))}/approve`,
          source_path: `/api/peers`,
        },
        me ? peerReading(me, { added_by: by, has_card: x.card !== null && x.card !== undefined, signed: x.signed_by !== null && x.signed_by !== undefined }) : { can: null, why: null },
        { url: str(x.url), digest: str(card.digest), fetch_error: fetch.ok === false ? str(fetch.error) : "" },
      );
    });
}

/** Model connections proposed, or proposed for removal, from `GET /api/models/connections`. */
export function connectionItems(connections: unknown[], me: Me | null, s: Switches): InboxItem[] {
  return connections
    .map(objOf)
    .filter((c) => ["proposed", "removal_proposed"].includes(str(c.state)))
    .map((c) => {
      const removal = str(c.state) === "removal_proposed";
      const by = personOf(removal ? c.removal_proposed_by : c.proposed_by);
      return item(
        {
          kind: "model_connection",
          id: str(c.id),
          subject: { type: "model_connection", id: str(c.id), name: str(c.label) || str(c.id) },
          title: removal ? `Remove model connection ${str(c.label) || str(c.id)}` : `Add model connection ${str(c.label) || str(c.id)}`,
          asked_by: by,
          asked_at: str(removal ? c.removal_proposed_at : c.proposed_at) || null,
          deadline: null,
          state: str(c.state),
          permission: "configure",
          decisions: ["approve", "reject"],
          answer_path: `/api/models/connections/${enc(str(c.id))}/approve`,
          source_path: `/api/models/connections`,
        },
        me ? connectionReading(me, { proposed_by: by }, s) : { can: null, why: null },
        { kind: str(c.kind), base_url: str(c.base_url), models: arr(c.model_names).map(str), project: str(c.project), location: str(c.location) },
      );
    });
}

/** A person named in a workload's `approval.proposed_by`: an email, or a subject id. */
function proposerOf(v: unknown): PersonRef | null {
  if (typeof v === "string" && v.trim() && !v.includes("@") && !v.includes("<")) return { sub: v.trim() };
  return personOf(v);
}

/**
 * Applications waiting for approval of their policy digest, from `GET /api/workloads/register?kind=application&state=proposed`.
 * Agents waiting for approval stay under `attachment` (from `GET /api/attached`), so one agent is never listed twice.
 * The rule is the attachment's: configure; not a proposer while `second_person` is on.
 */
export function workloadItems(workloads: unknown[], me: Me | null, s: Switches): InboxItem[] {
  return workloads
    .map(objOf)
    .filter((w) => str(w.state) === "proposed" && str(objOf(w.approval).state) !== "approved")
    .map((w) => {
      const approval = objOf(w.approval);
      const proposed = arr(approval.proposed_by).map(proposerOf).filter((p): p is PersonRef => p !== null);
      const id = str(w.id);
      const name = str(w.name) || id;
      return item(
        {
          kind: "workload",
          id,
          subject: { type: "workload", id, name },
          title: `Approve ${str(w.kind) || "workload"} ${name} at its policy as it stands`,
          asked_by: proposed[0] ?? null,
          asked_at: str(w.updated_at) || str(w.created_at) || null,
          deadline: null,
          state: "proposed",
          permission: "configure",
          decisions: ["approve"],
          answer_path: `/api/workloads/register/${enc(id)}/approve`,
          source_path: `/api/workloads/register/${enc(id)}`,
        },
        me ? attachmentReading(me, { proposed_by: proposed }, s, str(w.kind) === "agent" ? "agent" : "application") : { can: null, why: null },
        { digest: str(w.policy_digest), workload_kind: str(w.kind), approved_digest: str(w.approved_digest), owner: personLabel(personOf(w.owner)), team: str(w.team), proposed_by: proposed.map(personLabel) },
      );
    });
}

/** The service's reading of one approval request (`GET /api/approvals/requests/{id}`), or why it could not be read. */
export type RequestReading = { can_answer: boolean; why_not: string | null } | { failed: string };

/**
 * Waiting run-less approval requests from `GET /api/approvals/requests`: application gates (`approval_request`) and
 * workload budget holds (`workload_budget_hold`). Who may answer is the service's own reading of each request, read
 * one by one (`readings`); the list does not carry it.
 */
export function requestItems(requests: unknown[], readings: Record<string, RequestReading>): InboxItem[] {
  return requests
    .map(objOf)
    .filter((r) => str(r.state) === "waiting")
    .map((r) => {
      const id = str(r.id);
      const hold = str(r.kind) === "budget_hold";
      const w = objOf(r.workload);
      const h = r.hold && typeof r.hold === "object" ? objOf(r.hold) : null;
      const got = readings[id];
      const reading: Reading = !got ? { can: null, why: null } : "failed" in got ? { can: null, why: `Whether you may answer could not be read: ${got.failed}` } : { can: got.can_answer, why: got.why_not };
      const readBy: InboxItem["reading_by"] = got && !("failed" in got) ? "service" : "console";
      return item(
        {
          kind: hold ? "workload_budget_hold" : "approval_request",
          id,
          subject: { type: "workload", id: str(w.id), name: str(w.name) || str(w.id) },
          title: hold ? str(h?.message) || str(r.prompt) || `Budget hold on ${str(w.name) || str(w.id)}` : str(r.prompt) || `${str(w.name) || str(w.id)} asks for a decision`,
          asked_by: { name: `${str(w.kind) || "workload"} ${str(w.name) || str(w.id)}` },
          asked_at: str(r.created_at) || null,
          deadline: str(r.deadline) || null,
          state: "waiting",
          permission: "approve",
          decisions: hold ? ["raise", "keep"] : str(r.shape) === "decision" || !str(r.shape) ? ["approve", "reject"] : ["answer"],
          answer_path: `/api/approvals/requests/${enc(id)}/answer`,
          source_path: `/api/approvals/requests/${enc(id)}`,
        },
        reading,
        {
          workload_kind: str(w.kind),
          correlation_id: str(r.correlation_id),
          shape: str(r.shape) || "decision",
          fields: arr(r.fields),
          items: arr(r.items),
          verdicts: arr(r.verdicts),
          transitions: objOf(r.transitions),
          evidence: objOf(r.evidence),
          approvers: arr(r.approvers).map(str),
          on_timeout: str(r.on_timeout),
          hold: h,
        },
        readBy,
      );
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

/** The decisions each kind takes (api/approvals.md section 4), for a service item that does not list them; any other kind is offered approve only. */
const DECISIONS_OF: Partial<Record<Kind, string[]>> = {
  run_gate: ["approve", "reject"],
  approval_request: ["approve", "reject"],
  budget_hold: ["continue", "stop"],
  workload_budget_hold: ["raise", "keep"],
  policy_change: ["approve", "reject"],
  model_connection: ["approve", "reject"],
};

/**
 * Items from the service's `GET /api/inbox`, read defensively: the published inbox item shape, with the contract's alternative names (`workload`, `created.by`, `created.at`) accepted where the first are
 * missing. `can_answer` is the service's own reading; anything it does not say stays unknown, never yes.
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
      reading_by: "service",
      why_not: str(r.why_not) || null,
      nobody_can_answer: typeof r.nobody_can_answer === "boolean" ? r.nobody_can_answer : null,
      nobody_why: str(r.nobody_why) || null,
      permission: ((str(r.permission) || PERMISSION_OF[kind] || "approve") as Permission),
      decisions: decisions.length ? decisions : (DECISIONS_OF[kind] ?? ["approve"]),
      answer_path: str(r.answer_path) || `/api/inbox/${enc(kind)}/${enc(id)}/answer`,
      source_path: str(r.source_path),
      changes_requested: arr(r.changes_requested)
        .map(objOf)
        .map((c) => ({ by: personOf(c.by) ?? {}, at: str(c.at), note: str(c.note) })),
      detail: objOf(r.detail),
    };
  });
}

/**
 * The service's items, each with the facts the console read for the same item from its own list laid underneath
 * (the service's detail is short; the lists say what is being approved), and the list's asker where the service names
 * none (an application gate's asker is its workload). Who may answer, the decisions and the answer path stay the
 * service's.
 */
export function withFacts(served: readonly InboxItem[], read: readonly InboxItem[]): InboxItem[] {
  const listed = new Map(read.map((i) => [`${i.kind}:${i.id}`, i]));
  return served.map((i) => {
    // `workload` and `attachment` name the same approval of an agent: the attachment list's facts serve either.
    const l = listed.get(`${i.kind}:${i.id}`) ?? (i.kind === "workload" ? listed.get(`attachment:${i.id}`) : i.kind === "attachment" ? listed.get(`workload:${i.id}`) : undefined);
    return l ? { ...i, asked_by: i.asked_by ?? l.asked_by, detail: { ...l.detail, ...i.detail } } : i;
  });
}

/* ═══════════════════ answered ═══════════════════ */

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
  const out: AnsweredItem[] = [];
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
    });
  }
  return out.filter((a) => a.at).sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0));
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

/** The kinds answered together by one "approve" in the batch dialog: a yes or no is all they take. */
const BATCH_APPROVE: ReadonlySet<Kind> = new Set<Kind>(["attachment", "workload", "policy_change", "use_case", "peer", "model_connection"]);

/**
 * Whether ticked items can be approved together. Run gates and application gates of the decision shape and the
 * governance kinds that take a plain yes; never a budget hold (it takes a new ceiling), a form or verdicts gate (they
 * take an answer in their shape), or a tool server (its approval binds each tool's risk). Every item must be yours to
 * answer.
 */
export function batchCheck(items: readonly InboxItem[]): { ok: boolean; reason: string } {
  if (items.length < 2) return { ok: false, reason: "Tick at least two items to answer them together." };
  for (const i of items) {
    if (i.can_answer !== true) return { ok: false, reason: `${kindLabel(i.kind)} ${i.subject.name}: ${i.can_answer === false ? (i.why_not ?? "not yours to answer") : "whether you may answer it is not known; open it on its own"}.` };
    if (i.kind === "run_gate" || i.kind === "approval_request") {
      if (i.detail.shape !== "decision") return { ok: false, reason: `${kindLabel(i.kind)} ${i.id} takes a ${String(i.detail.shape)} answer; open it on its own.` };
      continue;
    }
    if (!BATCH_APPROVE.has(i.kind)) return { ok: false, reason: `A ${kindLabel(i.kind).toLowerCase()} is answered on its own.` };
  }
  return { ok: true, reason: "" };
}

/** Whether every ticked item takes a refusal: decision gates, policy changes (with a reason) and model connections. */
export function batchRejectable(items: readonly InboxItem[]): boolean {
  return items.length > 0 && items.every((i) => i.decisions.includes("reject"));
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

/** The console page where an item's subject is managed: the dialog's "Go to page". */
export function pageHref(i: Pick<InboxItem, "kind" | "id" | "detail" | "subject">): string {
  const id = encodeURIComponent(i.id);
  switch (i.kind) {
    case "run_gate":
      return `/runs?id=${id}`;
    case "budget_hold":
      return `/runs?id=${encodeURIComponent(String(i.detail.run ?? ""))}`;
    case "attachment":
      return "/configuration?tab=connections#agents";
    case "workload":
      return `/workloads/${id}`;
    case "policy_change":
      return "/policy";
    case "use_case":
      return "/workloads#use-cases";
    case "tool_server":
      return "/configuration?tab=tools#mcp";
    case "peer":
      return `/configuration?tab=connections#peer-${id}`;
    case "model_connection":
      return "/configuration?tab=models#model-connections";
    case "approval_request":
    case "workload_budget_hold":
      return i.detail.workload_kind === "application" ? `/applications/${encodeURIComponent(i.subject.id)}` : "/workloads";
    default:
      return "/approvals";
  }
}

/** The kinds whose answer path keeps a note with the answer: run gates, approval requests, workload budget holds, policy change approvals. */
const KEEPS_NOTE: ReadonlySet<string> = new Set(["run_gate", "approval_request", "workload_budget_hold", "policy_change"]);

/**
 * What an answer carries beside the decision: a note with an approval, a reason with a refusal. The same in both
 * modes, because the service's inbox hands each answer to the surface's own path, which keeps a note only for the
 * kinds above; a policy change refusal needs a reason, and a model connection refusal may give one.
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
