/**
 * Apps and agents, as data: every onboarded thing once, joined by id across the registers that each hold one half of it.
 *
 *   the workload register (GET /api/workloads/register): registration, approval, keys, use case; scope-filtered
 *   the applications register (GET /api/applications): a chatbot's or RAG app's model policy, prompts and activity
 *   the attached agents (GET /api/attached): an agent's policy, grants and gate
 *   the access service's apps (GET /api/authz/apps): sign-in and roles; an app bound to a workload joins its row; scope-filtered
 *
 * A half that is missing is one of three things, said differently: there is no record yet, it was not read (refused or
 * failed), or it may be hidden from this reader (a scope-filtered register). Pure.
 */
import type { App } from "@/lib/api/access-ui";
import type { Application } from "@/lib/api/l4";
import type { AttachedAgent, AttachedRow } from "@/lib/attached";
import type { RegisterRow } from "@/lib/api/onboarding";
import type { Acceptance } from "@/lib/api/pending";

export type Kind = "chatbot" | "rag" | "agent" | "declared" | "signin";

export const KIND_WORDS: Record<Kind, string> = {
  chatbot: "Chatbot",
  rag: "Chatbot with documents",
  agent: "Agent",
  declared: "Workload",
  signin: "Sign-in app",
};

/** The kind of a row in words: an agent that names agents inside it is a multi-agent system. */
export const kindWords = (r: Pick<AppRow, "kind" | "attached">): string => (r.kind === "agent" && (r.attached as AttachedRow | null)?.subagents?.length ? "Multi-agent system" : KIND_WORDS[r.kind]);

/** One read of a register: its rows, or why there are none to join (not read), and whether the register may hide some. */
export interface Half<T> {
  rows: T[] | null;
  /** The register answers only what this reader may see. */
  scoped?: boolean;
}

export type HalfState = "here" | "none" | "unread" | "hidden";

export interface AppRow {
  id: string;
  name: string;
  kind: Kind;
  owner: string;
  register: RegisterRow | null;
  application: Application | null;
  attached: AttachedAgent | null;
  /** The access service's app that is this thing (a sign-in app) or is bound to it. */
  app: App | null;
  acceptance: Acceptance | null;
  /** Where each half stands; `access` is the access service's app (sign-in and roles), which needs the identity permission. */
  halves: { register: HalfState; policy: HalfState; access: HalfState };
  /** The listed use case this agent runs, or waits to run: one row stands for both, and this is the use case's own record. */
  entry?: AppRow;
  /** On that own record: the agent it is shown with. */
  shownWith?: string;
}

/**
 * A listed use case and its agent as one row, in the use case's place: the agent's record and state under the use case's name. They are
 * joined by the use case's runner, and before approval by the agent the service says is waiting to run it. A use case with no agent, or whose agent this reader may
 * not see, stays a row of its own, and so does an agent whose use case they may not see.
 */
export function joinEntries(rows: readonly AppRow[]): AppRow[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const agentOf = new Map<string, AppRow>();
  const taken = new Set<string>();
  for (const e of rows) {
    if (e.kind !== "declared") continue;
    const id = e.register?.runner || e.register?.waitingAgent || "";
    const agent = byId.get(id);
    if (!agent || agent.kind === "declared" || agent.kind === "signin" || taken.has(id)) continue;
    taken.add(id);
    agentOf.set(e.id, agent);
  }
  return rows
    .filter((r) => !taken.has(r.id))
    .map((e) => {
      const agent = agentOf.get(e.id);
      return agent ? { ...agent, name: e.name, owner: agent.owner || e.owner, acceptance: agent.acceptance ?? e.acceptance, entry: { ...e, shownWith: agent.id } } : e;
    });
}

/** The row an address names: by its own id, or by the id of the listed use case it stands for. */
export const rowNamed = (rows: readonly AppRow[], id: string): AppRow | null => rows.find((r) => r.id === id) ?? rows.find((r) => r.entry?.id === id) ?? null;

/**
 * A listed use case that no agent runs yet. `offer`: the Add window's own word on it. One whose agent was retired still names that agent,
 * and only the service knows that it is gone and not merely out of this reader's sight.
 */
export const notConnected = (r: AppRow, offer?: { added: unknown }): boolean =>
  r.kind === "declared" && Boolean(r.register) && !r.register?.retired && !r.shownWith && (!r.register?.runner || offer?.added === null);

const missing = (h: Half<unknown>, hit: boolean): HalfState => (hit ? "here" : h.rows === null ? "unread" : h.scoped ? "hidden" : "none");

const acceptanceKey = (a: Acceptance): string => (typeof a.use_case === "string" ? a.use_case : String(a.use_case));

function kindOf(reg: RegisterRow | null, app: Application | null, att: AttachedAgent | null): Kind {
  if (app && app.source === "application") return app.class === "rag" ? "rag" : app.class === "chatbot" ? "chatbot" : "agent";
  if (reg?.kind === "application") return "chatbot";
  if (reg?.kind === "declared") return "declared";
  if (reg?.kind === "agent" || att || app) return "agent";
  return "agent";
}

/**
 * Every onboarded thing once, joined by id. The register's order first (its position), then what only another register
 * holds, then the sign-in apps bound to no workload.
 */
export function joinRows(reg: Half<RegisterRow>, apps: Half<Application>, attached: Half<AttachedAgent>, authz: Half<App>, acceptance: Acceptance[] | null): AppRow[] {
  const byApp = new Map((apps.rows ?? []).map((a) => [a.id, a]));
  const byAtt = new Map((attached.rows ?? []).map((a) => [a.id, a]));
  const bound = new Map((authz.rows ?? []).filter((a) => a.workloadId).map((a) => [a.workloadId as string, a]));
  const accept = new Map((acceptance ?? []).map((a) => [acceptanceKey(a), a]));
  const ids: string[] = [];
  const seen = new Set<string>();
  const add = (id: string) => {
    if (id && !seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  };
  for (const r of reg.rows ?? []) add(r.id);
  for (const a of apps.rows ?? []) if (!a.removed_at) add(a.id);
  for (const a of attached.rows ?? []) add(a.id);
  const byReg = new Map((reg.rows ?? []).map((r) => [r.id, r]));
  const out: AppRow[] = ids.map((id) => {
    const r = byReg.get(id) ?? null;
    const a = byApp.get(id) ?? null;
    const t = byAtt.get(id) ?? null;
    const kind = kindOf(r, a, t);
    // A deployed agent built here has no register half by design: its calls are runs.
    const registerState = a && a.source !== "application" && !r ? "here" : missing(reg, Boolean(r));
    const policyHalf = kind === "agent" ? attached : kind === "declared" ? null : apps;
    const policyHere = kind === "agent" ? Boolean(t) || Boolean(a && a.source !== "application") : Boolean(a);
    return {
      id,
      name: r?.name || a?.name || t?.name || id,
      kind,
      owner: r?.owner || a?.owner || t?.owner || "",
      register: r,
      application: a,
      attached: t,
      app: bound.get(id) ?? null,
      // A record is keyed by the workload its use case belongs to, which may be another workload this one is bound to.
      acceptance: accept.get(r?.use_case?.workload || id) ?? accept.get(id) ?? null,
      halves: { register: registerState, policy: policyHalf ? missing(policyHalf, policyHere) : "here", access: missing(authz, bound.has(id)) },
    };
  });
  for (const a of authz.rows ?? [])
    if (!a.workloadId && !a.builtIn && a.name !== "saros")
      out.push({ id: `app:${a.name}`, name: a.label || a.name, kind: "signin", owner: a.owner ?? "", register: null, application: null, attached: null, app: a, acceptance: null, halves: { register: "here", policy: "here", access: "here" } });
  return out;
}

/** What it does, as the register holds it: its own sentence, else that of the listed use case it runs, else "". */
export const whatItDoes = (r: AppRow): string => r.register?.line?.trim() || r.entry?.register?.line?.trim() || "";

/** The one line a row says about a half that is not there, or "". */
export function halfLine(r: AppRow): string {
  const reg = r.halves.register;
  const pol = r.halves.policy;
  if (reg === "none") return "Not on the register yet: no approval or key is recorded for it.";
  if (reg === "hidden") return "Its registration is not among the workloads you may see.";
  if (reg === "unread") return "Its registration could not be read.";
  if (r.application?.unreadable) return r.application.unreadable;
  if (pol === "none") return r.kind === "agent" ? "Its agent policy is not recorded yet." : "Its model policy is not recorded yet.";
  if (pol === "unread") return "Its policy could not be read.";
  return "";
}

export type Tab = "overview" | "policy" | "connect" | "access" | "keys" | "approvals";

export const TAB_WORDS: Record<Tab, string> = {
  overview: "Overview",
  policy: "Policy and prompts",
  connect: "Connect",
  access: "Sign-in and access",
  keys: "Keys",
  approvals: "Approvals and acceptance",
};

/** The tabs that apply to a row: only what it has, or could have, a record of. */
export function tabsFor(r: Pick<AppRow, "kind" | "register" | "application" | "attached" | "app">): Tab[] {
  if (r.kind === "signin") return ["overview", "connect", "access"];
  const tabs: Tab[] = ["overview"];
  if ((r.kind === "chatbot" || r.kind === "rag") && r.application) tabs.push("policy");
  if (r.kind === "agent" && r.attached) tabs.push("policy");
  if (r.register && r.kind !== "declared") tabs.push("connect");
  tabs.push("access");
  if (r.register && r.kind !== "declared") tabs.push("keys");
  if (r.register) tabs.push("approvals");
  return tabs;
}

export type Filter = "all" | Kind | "approval" | "acceptance" | "blocked" | "paused" | "retired";

export const FILTER_WORDS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "chatbot", label: "Chatbots" },
  { value: "rag", label: "With documents" },
  { value: "agent", label: "Agents" },
  { value: "declared", label: "Workloads" },
  { value: "signin", label: "Sign-in apps" },
  { value: "approval", label: "Waiting for approval" },
  { value: "acceptance", label: "Waiting for acceptance" },
  { value: "blocked", label: "Blocked" },
  { value: "paused", label: "Paused" },
  { value: "retired", label: "Retired" },
];

/** Blocked, as its row's chip says: its application or attached agent is blocked (a removed application says Removed). */
export const isBlocked = (r: AppRow): boolean => !r.application?.removed_at && Boolean(r.application?.blocked || r.attached?.blocked);

/** What its chip says while it is not approved: one that goes on calling meanwhile is not said to wait. */
export const unapprovedWord = (r: AppRow): string => (r.register?.approval?.state === "rejected" ? "Rejected" : r.register?.approval?.works ? "Not approved yet" : "Waiting for approval");
/** Waiting for approval: the register's approval is not given yet. A disconnected one waits for nothing until it is reconnected. */
export const waitingApproval = (r: AppRow): boolean => !r.register?.disconnected && Boolean(r.register?.approval && r.register.approval.state !== "approved");

/** Waiting for acceptance: its acceptance record is open and not accepted (nor rejected). */
export const waitingAcceptance = (r: AppRow): boolean => r.acceptance !== null && (r.acceptance.status === "not_started" || r.acceptance.status === "in_test");

/** The filter a `?tab=` names; the plural words older links wrote are read as the kind. */
export function filterOf(tab: string | null | undefined): Filter {
  const plural: Record<string, Filter> = { agents: "agent", applications: "chatbot", application: "chatbot", chatbots: "chatbot", workloads: "declared" };
  const t = tab ?? "";
  return (FILTER_WORDS.find((f) => f.value === t)?.value ?? plural[t] ?? "all") as Filter;
}

/** `held`: the agents paused or draining (GET /api/fleet), by id; null when not read, so Paused then lists none. */
export function rowsFor(rows: readonly AppRow[], f: Filter, query = "", held: Readonly<Record<string, unknown>> | null = null): AppRow[] {
  const q = query.trim().toLowerCase();
  return rows.filter((r) => {
    if (f === "retired") return false; // not among the live registers' rows: components/apps/retired-names.tsx lists them
    if (f === "approval" && (!waitingApproval(r) || r.register?.approval?.state === "rejected")) return false; // a rejected one waits for nobody
    if (f === "acceptance" && !waitingAcceptance(r)) return false;
    if (f === "blocked" && !isBlocked(r)) return false;
    if (f === "paused" && !held?.[r.id]) return false;
    if (f !== "all" && f !== "approval" && f !== "acceptance" && f !== "blocked" && f !== "paused" && r.kind !== f && r.entry?.kind !== f) return false;
    if (!q) return true;
    return [r.name, r.id, r.owner, kindWords(r), r.register?.name ?? "", r.entry?.id ?? "", r.entry?.owner ?? ""].some((x) => x.toLowerCase().includes(q));
  });
}

/** Where /applications/[id] lands: its record, opened on Apps and agents. */
export const applicationTarget = (id: string): string => `/workloads?open=${encodeURIComponent(id)}`;
