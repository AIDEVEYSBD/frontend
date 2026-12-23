import type { EvidencePack, EvidenceQuery, SignedDecision } from "./api/l9";
import { contentText } from "@/components/access/withheld";

/**
 * Evidence packs in words (phase L9): a pack for a control or a framework
 * over a period, and how a person asks for one. Pure.
 */

const when = (iso: string | null | undefined): string => (iso ? iso.replace("T", " ").replace(/\.\d+Z$|Z$/, " UTC") : "");

export interface PackForm {
  control: string;
  /** A control key the catalogue does not map (lockdown, breaker, rate_limit): takes the place of `control`. */
  key: string;
  framework: string;
  /** `YYYY-MM-DD`, or `datetime-local` text; empty for the door's default (30 days to now). */
  from: string;
  to: string;
  agent: string;
}

export const EMPTY_PACK_FORM: PackForm = { control: "", key: "", framework: "", from: "", to: "", agent: "" };

/** The Evidence page with one control's pack asked for: a drill-down's "Go to page". */
export const controlPackHref = (control: string): string => `/evidence?control=${encodeURIComponent(control)}`;

const iso = (text: string, end = false): string | undefined => {
  const t = text.trim();
  if (!t) return undefined;
  const dated = /^\d{4}-\d{2}-\d{2}$/.test(t) ? `${t}T${end ? "23:59:59" : "00:00:00"}Z` : t;
  const ms = Date.parse(dated);
  return Number.isNaN(ms) ? t : new Date(ms).toISOString();
};

/** The door's query, from the form. A time the door will not parse is sent as typed, so its own refusal names it. */
export function packQuery(f: PackForm): EvidenceQuery {
  const q: EvidenceQuery = {};
  const control = f.key.trim() || f.control;
  if (control) q.control = control;
  if (f.framework) q.framework = f.framework;
  const from = iso(f.from);
  const to = iso(f.to, true);
  if (from) q.from = from;
  if (to) q.to = to;
  if (f.agent) q.agent = f.agent;
  return q;
}

/**
 * A form read from a link, placed once the catalogue is known: `?control=` that names no catalogue control is a journal key
 * (`/evidence?control=gate`), so it goes in "Or a control key", where the form shows it, not in a pick that cannot show it.
 * The query is the same either way (`packQuery` sends the key in the control's place).
 */
export function placeAsked(f: PackForm, catalogueIds: readonly string[]): PackForm {
  if (!f.control || f.key.trim() || catalogueIds.includes(f.control)) return f;
  return { ...f, control: "", key: f.control };
}

export const packProblem = (f: PackForm): string => (f.control || f.key.trim() || f.framework ? "" : "Name a control or a framework.");

/** What the pack holds, in a line. */
export function packLine(p: EvidencePack): string {
  const c = p.counts;
  const n = (x: number, one: string, many = `${one}s`) => `${x} ${x === 1 ? one : many}`;
  return [n(c.firings, "firing"), n(c.decisions, "gate decision"), n(c.runs, "run"), n(c.versions, "policy version"), n(c.changes, "policy change"), n(c.identities, "identity", "identities")].join(" · ");
}

export const periodLine = (p: Pick<EvidencePack["pack"], "from" | "to">): string => `${when(p.from)} to ${when(p.to)}`;

const ANSWERED: Record<string, string> = { approved: "Approved", refused: "Refused", aborted: "Closed at the gate", answered: "Answered", "not proven": "Not proven, said to be answered" };

/**
 * A signed decision in a line: the answer, who, through what, and the note. A note the service withheld (no `replay.read`,
 * contracts/16 §8) is left out, never written as "[object Object]"; the screen says once that content needs the permission.
 * An answer the chain does not hold is what the run's record says, and reads as that.
 */
export function decisionLine(d: Pick<SignedDecision, "approved" | "aborted" | "by" | "at" | "via"> & { note?: unknown; outcome?: string; record?: string }): string {
  const said = ANSWERED[d.outcome ?? ""] ?? (d.aborted ? "Closed at the gate" : d.approved ? "Approved" : "Refused");
  const note = contentText(d.note);
  const line = `${said} by ${d.by || "someone"} ${when(d.at)}${d.via && d.via !== "resume" ? ` (${d.via})` : ""}${note ? `: ${note}` : ""}`;
  return d.record === "only" ? `The run's record alone says: ${line}` : d.record === "unread" ? `The run's record says: ${line}` : line;
}

/** The part of an answer two copies disagree on, in words. */
const PART: Record<string, string> = {
  approved: "the answer", aborted: "the answer", by: "who answered", by_sub: "who answered", roles: "the role", answered_as: "the role",
  note: "the note", at: "the time", node: "the step", gate: "the gate", controls: "the controls", via: "how it was answered",
};

/** Where a decision was read from, and how the copy the run's own record keeps compares with it. One short line. */
export function stampLine(d: Pick<SignedDecision, "chained" | "disagrees"> & { record?: string; checked?: boolean; outcome?: string }): string {
  if (!d.chained) return "The chain holds no such answer";
  if (d.checked === false) return d.outcome === "not proven" ? "Its chain entry was changed" : "The run's chain breaks at or before this entry";
  if (d.record === "missing") return "Read from the chain; the run's own copy is missing";
  if (d.disagrees.length) return `Read from the chain; the run's own copy differs on ${[...new Set(d.disagrees.map((x) => PART[x.field] ?? x.field))].join(", ")}`;
  return "Read from the hash chain";
}

/** Why a pack has no firing: said plainly, since an assessor reads silence as a pass. */
export const noFiringLine = (p: EvidencePack): string => (p.chain.status === "unavailable" ? "The run records could not be read, so nothing is known about firings in this period." : p.controls.length ? "No firing of this control in the period. Its statement and mappings still stand; a control that never fired is not evidence it works." : "No firing of this key in the period.");
