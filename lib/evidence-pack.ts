import type { Tone } from "@/components/ui";
import { scopedOf, withheldOut } from "./api/access-ui";
import { evidencePackOf, type EvidencePack, type EvidenceQuery } from "./api/assurance";
import { getJson } from "./api/shell";
import { NOT_SIGNED, type Verdict } from "./record-check";

/**
 * An evidence pack as the Evidence page reads it: the pack (lib/api/assurance.ts) with what its mapper leaves out.
 * What a pack may say of the runs it cites follows lib/record-check.ts: their chains are not signed with a key.
 */

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const objs = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : []);
const whole = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x !== "") : []);
const flag = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);
const text = (v: unknown): string => (typeof v === "string" ? v : "");

/** What a cited run ran: a platform-built agent's definition, or for an external agent the approved policy it opened under. */
export interface RanUnder {
  agent: string;
  /** null: a pack of format 1, which did not say. */
  external: boolean | null;
  version: number | null;
  digest: string;
  draft: boolean;
  deployed: boolean;
  saved_at: string;
  saved_by: string;
  basis: string;
  single_admin: boolean | null;
  proposed_by: string[];
  approved_by: string;
  approved_at: string;
}

/** An approval or a refusal of an agent's or an application's policy. */
export interface WorkloadDecision {
  id: string;
  workload: string;
  kind: string;
  name: string;
  refused: boolean;
  digest: string;
  version: number | null;
  basis: string;
  single_admin: boolean | null;
  /** null: the record does not say who proposed the digest that was refused. */
  proposed_by: string[] | null;
  by: string;
  at: string;
  reason: string;
}

/** A gate a workload opened outside a run, closed in the period. */
export interface OutsideGate {
  id: string;
  workload: string;
  name: string;
  state: string;
  approved: boolean | null;
  opened_by: string;
  requested_for: string;
  by: string;
  via: string;
  answered_as: string;
  at: string;
  prompt: string;
  note: string;
}

export interface Listed<T> {
  rows: T[];
  count: number;
  truncated: boolean;
}

export interface PackMore {
  /** The pack's format; null before packs were numbered. */
  format: number | null;
  /** null in a pack of format 1, which did not hold them. */
  approvals: Listed<WorkloadDecision> | null;
  requests: Listed<OutsideGate> | null;
  /** The control left no record in the period. */
  empty: boolean;
  /** What the check of the whole audit trail found: broken, incomplete, no_break; "" when the pack does not say. */
  trail: string;
  empty_says: string;
  ran: RanUnder[];
  /** Policy changes one person both proposed and approved. */
  single_admin_changes: string[];
  /** Cited runs whose record is short of what their state says it must hold. */
  incomplete: string[];
  /** Answers only a run's own record holds: listed, and not among the signed decisions counted. */
  unchained: number;
  /** Each cited run's verdict. */
  verdicts: Record<string, Verdict>;
}

/** `more` is absent on a pack read by the shared mapper alone. */
export type ShownPack = EvidencePack & { more?: PackMore };

export function packMoreOf(body: unknown): PackMore {
  const o = obj(body);
  const verdicts: Record<string, Verdict> = {};
  for (const r of objs(o.runs)) if (r.verdict === "broken" || r.verdict === "incomplete" || r.verdict === "no_break") verdicts[text(r.id)] = r.verdict;
  const listed = <T>(v: unknown, read: (r: Obj) => T): Listed<T> | null => {
    if (!v || typeof v !== "object") return null;
    const l = obj(v);
    const rows = objs(l.rows).map(read);
    return { rows, count: whole(l.count) ?? rows.length, truncated: l.truncated === true };
  };
  return {
    format: whole(obj(o.pack).format),
    empty: o.empty === true,
    trail: text(obj(obj(o.audit).chain).verdict),
    empty_says: text(o.empty_says),
    ran: objs(obj(o.policy).versions).map((r) => ({
      agent: text(r.agent),
      external: flag(r.external),
      version: whole(r.version),
      digest: text(r.digest),
      draft: r.draft === true,
      deployed: r.deployed === true,
      saved_at: text(r.saved_at),
      saved_by: text(r.saved_by),
      basis: text(r.basis),
      single_admin: flag(r.single_admin),
      proposed_by: strs(r.proposed_by),
      approved_by: text(r.approved_by),
      approved_at: text(r.approved_at),
    })),
    approvals: listed(o.approvals, (r) => ({
      id: text(r.id),
      workload: text(r.workload),
      kind: text(r.kind),
      name: text(r.name) || text(r.workload),
      refused: r.outcome !== "approved",
      digest: text(r.digest),
      version: whole(r.version),
      basis: text(r.basis),
      single_admin: flag(r.single_admin),
      proposed_by: Array.isArray(r.proposed_by) ? strs(r.proposed_by) : null,
      by: text(r.by),
      at: text(r.at),
      reason: text(r.reason),
    })),
    requests: listed(o.requests, (r) => ({
      id: text(r.id),
      workload: text(r.workload),
      name: text(r.name) || text(r.workload),
      state: text(r.state),
      approved: flag(r.approved),
      opened_by: text(r.opened_by),
      requested_for: text(r.requested_for),
      by: text(r.by),
      via: text(r.via),
      answered_as: text(r.answered_as),
      at: text(r.at),
      prompt: text(r.prompt),
      note: text(r.note),
    })),
    single_admin_changes: objs(obj(o.policy).changes).filter((c) => c.single_admin === true).map((c) => text(c.id)),
    unchained: objs(o.decisions).filter((d) => d.chained !== true).length,
    incomplete: Object.keys(verdicts).filter((id) => verdicts[id] === "incomplete"),
    verdicts,
  };
}

/** The basis of an approval in words; a digest approved before Saros recorded who did reads as that. */
export function basisLabel(a: { basis: string; single_admin: boolean | null }): string {
  if (a.single_admin) return "Single admin";
  const said: Record<string, string> = { second_person: "Two people", policy_change: "Policy change", grandfathered: "In place before approvals", backfill: "Recorded afterwards" };
  return said[a.basis] ?? "Basis not recorded";
}

/** Said where a pack was made before its format held a section. */
export const NOT_IN_FORMAT = "Not recorded in this pack format.";

/** How a gate opened outside a run ended. */
export function gateOutcome(g: OutsideGate): string {
  if (g.state === "expired") return "Expired unanswered";
  if (g.via === "deadline") return "Refused at its deadline: nobody answered";
  if (g.state === "withdrawn") return "Withdrawn by the workload";
  const said = g.approved === true ? "Approved" : g.approved === false ? "Refused" : "Answered";
  return `${said} by ${g.by || "someone not recorded"}${g.via === "link" ? " (by link)" : ""}${g.answered_as === "platform_admin_override" ? ", as a platform admin without the gate's role" : ""}`;
}

/** `GET /api/evidence`: the pack, whether content was withheld from the reader, and whether it was cut to their scopes. */
export async function readPack(q: EvidenceQuery): Promise<{ pack: ShownPack; withheld: boolean; scoped: boolean }> {
  const set = Object.entries(q).filter((e): e is [string, string] => typeof e[1] === "string" && e[1] !== "");
  const { body, withheld } = withheldOut(await getJson(`/api/evidence?${new URLSearchParams(set)}`));
  return { pack: { ...evidencePackOf(body), more: packMoreOf(body) }, withheld, scoped: scopedOf(body) };
}

/** What the pack says of the chains of the runs it cites. */
export function citedChain(p: ShownPack): { title: string; tone: Tone; line: string } {
  const n = p.chain.runs;
  const trail = p.more?.trail;
  // The pack's audit rows stand on one trail: a fault anywhere in it is said here, as "Check the record" says it.
  const faulty = trail === "broken" ? "The audit trail's chain is broken." : trail === "incomplete" ? "Rows of the audit trail are missing." : "";
  const runs = [`${n} cited run${n === 1 ? "" : "s"} checked when the pack was built.`, faulty].filter(Boolean).join(" ");
  if (p.chain.status === "no_runs") return { title: "No run to check", tone: faulty ? "err" : "neutral", line: faulty };
  if (p.chain.status === "broken") return { title: "A cited run's chain is broken", tone: "err", line: runs };
  const short = p.more?.incomplete.length ?? 0;
  if (short || p.chain.status === "incomplete")
    return { title: short ? `${short} cited run${short === 1 ? " is" : "s are"} incomplete` : "A cited run is incomplete", tone: "warn", line: `${runs} ${NOT_SIGNED}` };
  return { title: "No break found in the cited runs", tone: faulty ? "err" : "neutral", line: `${runs} ${NOT_SIGNED}` };
}

/** What the pack holds, in a line: decisions made outside runs included, and what external runs ran counted as policies. */
export function packSummary(c: EvidencePack["counts"], m: PackMore): string {
  const n = (x: number, one: string, many = `${one}s`) => `${x.toLocaleString("en-GB")} ${x === 1 ? one : many}`;
  const external = m.ran.filter((r) => r.external).length;
  const unsaid = m.ran.filter((r) => r.external === null).length;
  const built = m.ran.length - external - unsaid;
  return [
    n(c.firings, "firing"),
    n(c.decisions, "gate decision"),
    m.unchained ? n(m.unchained, "answer not on the chain", "answers not on the chain") : "",
    m.requests?.count ? n(m.requests.count, "gate outside a run", "gates outside a run") : "",
    m.approvals ? n(m.approvals.count, "policy approval or refusal", "policy approvals and refusals") : "",
    n(c.runs, "run"),
    built ? n(built, "definition") : "",
    external ? n(external, "approved policy", "approved policies") : "",
    unsaid ? n(unsaid, "definition or policy", "definitions or policies") : "",
    n(c.identities, "identity", "identities"),
  ]
    .filter(Boolean)
    .join(" · ");
}
