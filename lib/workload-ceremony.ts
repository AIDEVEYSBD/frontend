/**
 * What the workload record says about its lifecycle ceremonies, as pure functions over the register's answers
 * (lib/api/workload-ceremony.ts): retirement, holds, attestations, the lifecycle spine and the version diff.
 * tests/workload-ceremony.test.ts holds these.
 */
import { RUNS_HIDDEN } from "@/lib/runs-hidden";
import { sentenceOf, type Read } from "./api/access-ui";
import { stamp } from "./when";
import type { RegisterRow } from "./api/onboarding";
import type { Attestation, Conditions, Lifecycle, Person, Retired, Standing, Version } from "./api/workload-ceremony";
import type { FleetAction, FleetResult, FleetState } from "./api/l5";

/** A read as a section draws it: reading, failed (with the service's sentence), or its data. Never "none" for a failed read. */
export type View<T> = { kind: "reading" } | { kind: "failed"; text: string } | { kind: "ok"; data: T };

export function viewOf<T>(read: Read<T> | null): View<T> {
  if (!read) return { kind: "reading" };
  if (read.state === "ok") return { kind: "ok", data: read.data };
  return { kind: "failed", text: sentenceOf(read) };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A time as a record prints it, in the reader's own zone; "" for none. */
export function whenText(iso: string | null | undefined): string {
  return stamp(iso) || iso || "";
}

/* ═══════════════════ retirement ═══════════════════ */

/** The longest reason the retire door takes (ceremony.REASON_MAX). */
export const RETIRE_REASON_MOST = 1000;

/** Why the reason cannot be sent; "" when it can (1 to 1000 characters once trimmed). */
export function retireReasonProblem(reason: string): string {
  const n = reason.trim().length;
  if (n === 0) return "Say why it is retired.";
  if (n > RETIRE_REASON_MOST) return `The reason is ${n} characters; at most ${RETIRE_REASON_MOST}.`;
  return "";
}

/** A replacement on offer: a live workload of the register, never the one retired. */
export interface ReplacementChoice {
  key: string;
  title: string;
  sub: string;
}

const KIND: Record<string, string> = { agent: "Agent", application: "Application", declared: "Declared workload" };

/** The live workloads of the register that can replace `self`, by name. */
export function replacementChoices(rows: readonly RegisterRow[], self: string): ReplacementChoice[] {
  return rows
    .filter((r) => r.id !== self && !r.retired)
    .map((r) => ({ key: r.id, title: r.name || r.id, sub: [KIND[r.kind] ?? r.kind, r.owner ? `owner ${r.owner}` : ""].filter(Boolean).join(" · ") }))
    .sort((a, b) => a.title.localeCompare(b.title));
}

/**
 * What a retirement that went through says. Runs it could not stop are an error: the workload is retired, but those runs
 * may still be going, and each is named with why.
 */
export function retiredOutcome(r: Retired, name: (id: string) => string = (id) => id): { tone: "ok" | "err"; text: string } {
  const failed = Object.entries(r.notStopped);
  const replaced = r.retirement.replacement ? ` Replaced by ${name(r.retirement.replacement)}.` : "";
  const stopped = r.stopped.length ? ` ${plural(r.stopped.length, "run")} in flight stopped.` : "";
  if (failed.length)
    return { tone: "err", text: `Retired, but ${plural(failed.length, "run")} could not be stopped: ${failed.map(([id, why]) => `${id} (${why})`).join("; ")}.${stopped}${replaced}` };
  return { tone: "ok", text: `Retired.${stopped}${replaced}` };
}

/* ═══════════════════ an attached agent's hold (GET/POST /api/fleet) ═══════════════════ */

/** An agent's hold as GET /api/fleet answers it: paused, draining, or none, and its runs in flight. */
export interface Hold {
  mode: "pause" | "drain" | null;
  reason: string;
  by: string;
  at: string;
  /** Null: the reader can't see its runs. */
  live: number | null;
}

export function holdOf(state: FleetState, id: string): Hold {
  const p = state.paused[id];
  return { mode: p ? p.mode : null, reason: p?.reason ?? "", by: p?.by ?? "", at: p?.at ?? "", live: state.live[id] ?? (state.runsHidden ? null : 0) };
}

/** One line: the hold and who set it, then the runs in flight. */
export function holdLine(h: Hold): string {
  const runs = h.live === null ? ` ${RUNS_HIDDEN}.` : h.live ? ` ${plural(h.live, "run")} in flight.` : " No run in flight.";
  if (!h.mode) return `Not paused or draining.${runs}`;
  const who = [h.by, whenText(h.at)].filter(Boolean).join(", ");
  return `${h.mode === "pause" ? "Paused" : "Draining"}: ${h.reason || "no reason given"}${who ? ` (${who})` : ""}.${runs}`;
}

/** What may be asked of it now: a held agent is resumed (or its runs killed); a free one paused, drained or its runs killed. */
export function holdActions(h: Hold): FleetAction[] {
  return h.mode ? ["resume", "kill"] : ["pause", "drain", "kill"];
}

/** What each action does to one agent, in a line. */
export const HOLD_WHAT: Record<FleetAction, string> = {
  pause: "It starts no new run, and its runs in flight are stopped.",
  drain: "It starts no new run; its runs in flight finish.",
  resume: "Its runs start again.",
  kill: "Its runs in flight are stopped. It is not held, so new runs still start.",
};

/** The longest reason the fleet door takes. */
export const FLEET_REASON_MOST = 2000;

export function fleetReasonProblem(reason: string): string {
  const n = reason.trim().length;
  if (n === 0) return "Say why: it is kept with the action.";
  if (reason.length > FLEET_REASON_MOST) return `The reason is ${reason.length} characters; at most ${FLEET_REASON_MOST}.`;
  return "";
}

/** What a fleet action that went through says. */
export function fleetOutcome(r: FleetResult): string {
  const verb = { pause: "Paused", resume: "Resumed", drain: "Draining", kill: "Runs stopped" }[r.action];
  const killed = r.killed.length ? ` ${plural(r.killed.length, "run")} stopped.` : r.action === "kill" ? " No run was in flight." : "";
  const already = r.already.length ? ` ${plural(r.already.length, "run")} already being stopped.` : "";
  return r.action === "kill" ? `${killed.trim() || verb}${already}` : `${verb}.${killed}${already}`;
}

/* ═══════════════════ attestations ═══════════════════ */

/** A person as a record names them: the name, else the address, else the sign-in subject. */
export const personText = (p: Person | null): string => (p ? p.name || p.email || p.sub : "");

/** When the next attestation is due, or why none is; overdue is an error. */
export function standingLine(s: Standing): { tone: "err" | "dim"; text: string } {
  const every = s.periodDays ? ` Owners attest every ${plural(s.periodDays, "day")}.` : "";
  if (!s.dueAt) return { tone: "dim", text: s.says ? `${s.says.charAt(0).toUpperCase()}${s.says.slice(1)}.` : "Nothing is due." };
  if (s.overdue) return { tone: "err", text: `Overdue: it was due ${whenText(s.dueAt)}.${every}` };
  return { tone: "dim", text: `Next due ${whenText(s.dueAt)}.${every}` };
}

/** One attestation's line under its statement: the version, who and in which role, when. */
export function attestationLine(a: Attestation): string {
  const role = a.asRole === "administrator" ? "as platform admin" : a.asRole === "owner" ? "as owner" : a.asRole ? `as ${a.asRole}` : "";
  return [a.version !== null ? `Version ${a.version}` : "", [personText(a.by), role].filter(Boolean).join(" "), whenText(a.at)].filter(Boolean).join(" · ");
}

/** The longest statement the attest door takes (ceremony.STATEMENT_MAX). */
export const STATEMENT_MOST = 4000;

export function statementProblem(statement: string): string {
  const n = statement.trim().length;
  if (n === 0) return "Say what you attest to.";
  if (n > STATEMENT_MOST) return `The statement is ${n} characters; at most ${STATEMENT_MOST}.`;
  return "";
}

/* ═══════════════════ the lifecycle spine ═══════════════════ */

/** The stages of an external workload: canary does not apply to one, so it is not drawn. */
export type StageKey = "registered" | "approved" | "build" | "attested" | "retired";

/** `done`: it happened; `open`: not yet; `overdue`: owed and late. */
export interface SpineStage {
  key: StageKey;
  label: string;
  state: "done" | "open" | "overdue";
  when: string | null;
  line: string;
}

/** The conditions an approval read, in a line; "" when it recorded none. */
export function conditionsLine(c: Conditions | null): string {
  if (!c) return "";
  const parts = [
    c.riskTier ? `risk tier ${c.riskTier}` : "",
    c.environments.length ? `environments ${c.environments.join(", ")}` : "",
    c.dataClass ? `data class ${c.dataClass}` : "",
    c.useCase ? `use case ${c.useCase}` : "",
    c.autonomy ? `autonomy ${c.autonomy}` : "",
  ].filter(Boolean);
  return parts.length ? `Approved under ${parts.join(", ")}.` : "";
}

const HOW: Record<string, string> = { detached: "Detached", removed: "Removed", retired: "Retired" };

export function spineOf(l: Lifecycle, name: (id: string) => string = (id) => id): SpineStage[] {
  const kind = KIND[l.workload.kind] ?? l.workload.kind;
  const owner = personText(l.workload.owner);
  const newest = l.versions[0] ?? null;
  const approval = l.approvals.find((a) => newest && a.version === newest.number) ?? l.approvals[0] ?? null;
  const last = l.attestations[0] ?? null;
  const standing = standingLine(l.standing);
  const r = l.retirement;
  return [
    { key: "registered", label: "Registered", state: "done", when: l.workload.createdAt, line: [kind, owner ? `owner ${owner}` : "no owner recorded"].filter(Boolean).join(" · ") },
    newest
      ? {
          key: "approved",
          label: "Approved",
          state: "done",
          when: newest.approvedAt,
          line: [`${plural(l.versions.length, "approved version")}; the newest is version ${newest.number}${personText(newest.approvedBy) ? `, approved by ${personText(newest.approvedBy)}` : ""}.`, conditionsLine(approval?.conditions ?? null)].filter(Boolean).join(" "),
        }
      : { key: "approved", label: "Approved", state: "open", when: null, line: "No version approved yet." },
    newest?.build
      ? {
          key: "build",
          label: "Build declared",
          state: "done",
          when: newest.build.declaredAt,
          line: `For version ${newest.number}: ${[newest.build.imageDigest ? `image ${newest.build.imageDigest}` : "", newest.build.commit ? `commit ${newest.build.commit}` : "", newest.build.sdkVersion ? `SDK ${newest.build.sdkVersion}` : ""].filter(Boolean).join(", ") || "no details given"}${newest.build.declaredBy ? ` (by ${newest.build.declaredBy})` : ""}.`,
        }
      : { key: "build", label: "Build declared", state: "open", when: null, line: newest ? `No build declared for version ${newest.number}.` : "Nothing approved to declare a build for." },
    last
      ? { key: "attested", label: "Attested", state: l.standing.overdue ? "overdue" : "done", when: last.at, line: `Last at version ${last.version ?? "?"}${personText(last.by) ? ` by ${personText(last.by)}` : ""}. ${standing.text}` }
      : { key: "attested", label: "Attested", state: l.standing.overdue ? "overdue" : "open", when: null, line: `Never attested. ${standing.text}` },
    r
      ? { key: "retired", label: "Retired", state: "done", when: r.at, line: `${HOW[r.how] ?? "Retired"}${r.by ? ` by ${r.by}` : ""}: ${r.reason || "no reason recorded"}.${r.replacement ? ` Replaced by ${name(r.replacement)}.` : ""}` }
      : { key: "retired", label: "Retired", state: "open", when: null, line: "Live." },
  ];
}

/* ═══════════════════ the diff between two approved versions ═══════════════════ */

/** One field that differs: its path in the policy (`limits.runs_per_hour`), the value in each version, and for a list the items added and removed. */
export interface DiffRow {
  path: string;
  change: "added" | "removed" | "changed";
  before: string;
  after: string;
  added?: string[];
  removed?: string[];
}

/**
 * Two versions' policies compared. A version approved before the register kept policies has none: it cannot be compared,
 * which is never "no change".
 */
export type PolicyDiff = { kind: "not_comparable"; versions: number[] } | { kind: "same" } | { kind: "diff"; rows: DiffRow[] };

const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);

/** JSON with every object's keys in order, so two equal policies stored in another key order read as equal. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (isObj(v))
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`)
      .join(",")}}`;
  return JSON.stringify(v === undefined ? null : v);
}

/** A field that is there and holds nothing reads as one that is not there. */
const shown = (v: unknown): string => (v === null || v === undefined ? "Not set" : typeof v === "string" ? v : canonical(v));
const flat = (v: unknown): boolean => v === null || ["string", "number", "boolean"].includes(typeof v);

function walk(path: string, x: unknown, y: unknown, out: DiffRow[]): void {
  if (isObj(x) && isObj(y)) {
    for (const k of [...new Set([...Object.keys(x), ...Object.keys(y)])].sort()) {
      const p = path ? `${path}.${k}` : k;
      if (!(k in y)) out.push({ path: p, change: "removed", before: shown(x[k]), after: "" });
      else if (!(k in x)) out.push({ path: p, change: "added", before: "", after: shown(y[k]) });
      else walk(p, x[k], y[k], out);
    }
    return;
  }
  if (canonical(x) === canonical(y)) return;
  const row: DiffRow = { path: path || "(the whole policy)", change: "changed", before: shown(x), after: shown(y) };
  if (Array.isArray(x) && Array.isArray(y) && x.every(flat) && y.every(flat)) {
    const was = new Set(x.map(shown));
    const now = new Set(y.map(shown));
    row.added = [...now].filter((v) => !was.has(v));
    row.removed = [...was].filter((v) => !now.has(v));
  }
  out.push(row);
}

const FIELD_WORDS: Record<string, string> = {
  "limits.requests_per_minute": "Requests a minute",
  "limits.tokens_per_day": "Tokens a day",
  "limits.cost_per_day_usd": "Dollars a day",
};
/** A policy field's path in words: "limits.cost_per_day_usd" is "Dollars a day", "screening_modes.injection" is "Screening modes: injection". */
export function fieldWords(path: string): string {
  if (FIELD_WORDS[path]) return FIELD_WORDS[path];
  const [first, ...rest] = path.split(".").map((p) => p.replace(/_usd$/, " (US dollars)").replace(/_/g, " "));
  return `${first[0]?.toUpperCase() ?? ""}${first.slice(1)}${rest.length ? `: ${rest.join(", ")}` : ""}`;
}

/** Field by field, from `from` to `to`. */
export function policyDiff(from: Version, to: Version): PolicyDiff {
  const missing = [from, to].filter((v) => v.policy === null).map((v) => v.number);
  if (missing.length) return { kind: "not_comparable", versions: [...new Set(missing)] };
  const rows: DiffRow[] = [];
  walk("", from.policy, to.policy, rows);
  return rows.length ? { kind: "diff", rows } : { kind: "same" };
}

/** Why a version without a kept policy cannot be compared. */
export const NOT_KEPT = "Approved before the register kept policies, so it can't be compared.";

/** The versions as a pick offers them, newest first; one without a policy is said, and cannot be picked. */
export function versionChoices(versions: readonly Version[]): { key: string; title: string; sub: string; off?: string }[] {
  return versions.map((v) => ({
    key: String(v.number),
    title: `Version ${v.number}`,
    sub: [whenText(v.approvedAt), personText(v.approvedBy)].filter(Boolean).join(" · "),
    ...(v.policy === null ? { off: NOT_KEPT } : {}),
  }));
}

/** The pair offered first: the two newest versions that kept a policy (older first), or what there is. */
export function firstPair(versions: readonly Version[]): { from: string; to: string } {
  const kept = versions.filter((v) => v.policy !== null);
  return { from: kept[1] ? String(kept[1].number) : "", to: kept[0] ? String(kept[0].number) : "" };
}

/** What the diff section says above the pick, from a successful read. */
export function versionsLine(versions: readonly Version[]): string {
  if (!versions.length) return "No version approved yet, so there is nothing to compare.";
  const kept = versions.filter((v) => v.policy !== null).length;
  if (versions.length === 1) return "One approved version: nothing to compare it with yet.";
  if (kept < 2) return `${plural(versions.length, "approved version")}, but fewer than two kept their policy, so they can't be compared.`;
  return `${plural(versions.length, "approved version")}.`;
}
