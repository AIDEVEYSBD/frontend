import type { Tone } from "@/components/ui";
import { ledgerOf, runVerificationOf, type LedgerRow, type LedgerVerification, type RunVerification } from "./api/assurance";
import { getJson } from "./api/shell";
import { whenText } from "./lifecycle";
import { nameOf } from "./names";

/**
 * What a check of the record may claim. The chains are hashed and not signed with a key, so no screen says the record
 * "holds" or "verifies" and none draws it green: each says how much was checked, up to when, and what was not.
 *
 * The verdict is the platform's own (agentfactory/assurance/verify.py): `broken`; `incomplete` (no break found, and part
 * was left out of the check or is missing from the record); `no_break` (all of it checked); `nothing` (nothing to check).
 * An answer without a verdict this console knows is read from its other fields, never as better than they say.
 */

export type Verdict = "broken" | "incomplete" | "no_break" | "nothing";

export const NOT_SIGNED = "The chain is not signed with a key.";
/** What no reading of the audit trail can show. */
export const END_UNSEEN = "rows deleted from its end would not show.";

export const VERDICT_META: Record<Verdict, { label: string; tone: Tone }> = {
  broken: { label: "Chain broken", tone: "err" },
  incomplete: { label: "Check incomplete", tone: "warn" },
  no_break: { label: "No break found", tone: "neutral" },
  nothing: { label: "Nothing to check", tone: "neutral" },
};

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const text = (v: unknown): string => (typeof v === "string" ? v : "");
const whole = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const known = (v: unknown): Verdict | null => (typeof v === "string" && Object.hasOwn(VERDICT_META, v) ? (v as Verdict) : null);
const count = (n: number): string => n.toLocaleString("en-GB");
const of = (n: number, one: string, many = `${one}s`): string => `${count(n)} ${n === 1 ? one : many}`;
const upTo = (at: string): string => (at ? `, up to ${whenText(at)}` : "");

const WORST: Verdict[] = ["broken", "incomplete", "no_break", "nothing"];
/** The more cautious of what this console reads from the fields and what the service concluded. */
const worse = (read: Verdict, said: Verdict | null): Verdict => (said && WORST.indexOf(said) < WORST.indexOf(read) ? said : read);

/* ═══════════════════ one run ═══════════════════ */

export type RunCheck = RunVerification & {
  verdict: Verdict;
  /** When the last entry checked was written. */
  checked_to: string;
  /** What the run's own state says its record must hold and it does not. */
  missing: { what: string; seq: number | null }[];
};

export function runCheckOf(v: unknown): RunCheck {
  const o = obj(v);
  const run = runVerificationOf(v);
  const missing = (Array.isArray(obj(o.completeness).missing) ? (obj(o.completeness).missing as unknown[]) : []).map((m) => ({ what: text(obj(m).what), seq: whole(obj(m).seq) }));
  // A break wins over everything; a record known to be short, or called not valid for any other reason, is never "no break found" alone.
  const read: Verdict = run.chain === "broken" ? "broken" : o.complete === false || missing.length || !run.valid ? "incomplete" : "no_break";
  const verdict = worse(read, known(o.verdict));
  return { ...run, verdict, checked_to: text(o.checked_to), missing };
}

export const readRunCheck = async (id: string): Promise<RunCheck> => runCheckOf(await getJson(`/api/runs/${encodeURIComponent(id)}/verify`));

/** The reading's status: a record that is short says so, not that the check was. */
export const runCheckLabel = (r: RunCheck): string => (r.verdict === "incomplete" ? "Record incomplete" : VERDICT_META[r.verdict].label);

export function runCheckLine(r: RunCheck): string {
  const checked = `${count(r.verified)} of ${of(r.entries, "entry", "entries")} checked${upTo(r.checked_to)}.`;
  if (r.verdict === "broken") {
    const at = r.broken_at === null ? "" : r.broken_at > r.entries ? `Past entry ${r.entries}: ` : `At entry ${r.broken_at}: `;
    return `${at}${r.reason || "the record is not what was written"}. ${checked}`;
  }
  return `${checked}${r.missing.length ? ` ${of(r.missing.length, "item")} missing.` : ""} ${NOT_SIGNED}`;
}

/* ═══════════════════ every run, and the audit trail ═══════════════════ */

export type LedgerCheck = LedgerVerification & {
  verdict: Verdict;
  /** The audit trail's own verdict; null when the answer does not carry the trail. */
  trail: Verdict | null;
  /** How many runs the question covers. */
  total: number | null;
  /** How many of them this check left out; null when the answer says it stopped and not by how many. */
  not_checked: number | null;
  /** Runs whose record is short of what their state says it must hold: at most what the service lists. */
  short: { run: string; seq: number | null; count: number; missing: string[] }[];
  /** How many of the runs checked are short. */
  incomplete: number;
  /** When the last run checked was created. */
  checked_to: string;
  trail_checked_to: string;
};

/** The most runs one check takes (the door's own ceiling, `LEDGER_MAX`). */
export const MOST_RUNS = 5000;

/** What the audit trail's part of the answer comes to. A trail called not valid without a row to point at is short, not broken. */
function trailVerdict(l: LedgerVerification): Verdict | null {
  const a = l.audit;
  if (!a) return null;
  const read: Verdict = !a.valid ? (a.broken_at !== null || !a.missing ? "broken" : "incomplete") : a.missing ? "incomplete" : a.rows ? "no_break" : "nothing";
  return worse(read, known(a.verdict));
}

/** One row of the walk: a run whose record is short is never "no break found". */
export const rowVerdict = (l: Pick<LedgerCheck, "short">, r: Pick<LedgerRow, "run" | "chain" | "complete">): Verdict =>
  r.chain === "broken" ? "broken" : r.complete === false || l.short.some((s) => s.run === r.run) ? "incomplete" : "no_break";

export function ledgerCheckOf(v: unknown): LedgerCheck {
  const o = obj(v);
  const l = ledgerOf(v);
  const left = whole(o.not_checked) ?? (l.truncated ? null : 0);
  const cut = l.truncated || left !== 0;
  const trail = trailVerdict(l);
  const broken = l.breaks.length > 0 || l.counts.broken > 0 || trail === "broken";
  // An audit trail the answer does not carry was not checked, so the whole is not either.
  const short = (Array.isArray(o.short) ? o.short : []).map((s) => ({
    run: text(obj(s).run),
    seq: whole(obj(s).seq),
    count: whole(obj(s).count) ?? 0,
    missing: (Array.isArray(obj(s).missing) ? (obj(s).missing as unknown[]) : []).map((m) => `${text(obj(m).what)}${whole(obj(m).seq) !== null ? ` (entry ${whole(obj(m).seq)})` : ""}`),
  }));
  const incomplete = Math.max(short.length, whole(obj(o.counts).incomplete) ?? 0);
  // `valid` false with no other sign is the service knowing something this console does not read: never "no break found".
  const read: Verdict = broken ? "broken" : cut || !l.audit || trail === "incomplete" || incomplete || !l.valid ? "incomplete" : l.runs ? "no_break" : "nothing";
  const verdict = worse(read, known(o.verdict));
  return { ...l, verdict, trail, short, incomplete, total: whole(o.total), not_checked: left, checked_to: text(o.checked_to), trail_checked_to: text(obj(o.audit).checked_to) };
}

export async function readLedgerCheck(q: { from?: string; to?: string; agent?: string; limit?: number } = {}): Promise<LedgerCheck> {
  const set = Object.entries(q).filter(([, v]) => v !== undefined && v !== "");
  return ledgerCheckOf(await getJson(`/api/ledger/verify${set.length ? `?${new URLSearchParams(set.map(([k, v]) => [k, String(v)]))}` : ""}`));
}

/** How many runs were checked, of how many, and how many were left out. */
export function runsChecked(l: LedgerCheck): string {
  const whose = l.agent ? ` of ${nameOf(l.agent)}` : "";
  if (!l.runs) return `No run${whose} was created in this view.`;
  const all = `${l.total === null ? of(l.runs, "run") : `${count(l.runs)} of ${of(l.total, "run")}`}${whose}`;
  const left = l.not_checked === null ? " The rest were not checked." : l.not_checked ? ` ${of(l.not_checked, "newer run")} not checked.` : "";
  const broken = l.breaks.length ? ` ${of(l.breaks.length, "run does", "runs do")} not check out.` : "";
  const short = l.incomplete ? ` ${of(l.incomplete, "run record is", "run records are")} incomplete.` : "";
  return `${all} checked${upTo(l.checked_to)}.${broken}${short}${left}`;
}

export function trailLine(l: LedgerCheck): string {
  const a = l.audit;
  if (!a) return "The audit trail was not checked.";
  if (l.trail === "incomplete") return a.rows ? "The audit trail starts after Saros was in use: its first rows are missing." : "The audit trail is empty, though Saros has been in use.";
  if (l.trail === "broken") return a.broken_at === null ? "The audit trail does not check out." : `The audit trail breaks at row ${a.broken_at}.`;
  return a.rows ? `${of(a.rows, "audit row")} checked${upTo(l.trail_checked_to)}; ${END_UNSEEN}` : "The audit trail has no row.";
}

export function ledgerTitle(l: LedgerCheck): string {
  if (l.verdict === "broken") return "The record does not check out";
  if (l.verdict === "incomplete") {
    if (!l.audit) return "Check incomplete: the audit trail was not read";
    if (l.trail === "incomplete") return "Rows of the audit trail are missing";
    if (l.not_checked !== 0 || l.truncated) return "Check incomplete: not every run was read";
    return l.incomplete ? "The record is incomplete" : "Check incomplete";
  }
  return l.verdict === "nothing" ? "No run in this view" : "No break found";
}

export const ledgerLine = (l: LedgerCheck): string => `${runsChecked(l)} ${trailLine(l)} ${NOT_SIGNED}`;
