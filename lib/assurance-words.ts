import type { Tone } from "@/components/ui";
import type { EvidencePack, EvidenceQuery, FrameworkInfo, ObligationStatus, RegulatoryView } from "./api/assurance";

/**
 * The assurance screens in words: evidence packs and frameworks. The answers
 * are read in lib/api/assurance.ts. What a check of the record may claim is
 * lib/record-check.ts. Pure.
 */

/* ═══════════════════ evidence packs ═══════════════════ */

/** What a line about a decision reads: a gate's answer, from a pack or from a run's own record. */
interface Answer {
  approved: boolean;
  aborted: boolean;
  by: string;
  at: string;
  via: string;
  note: string;
}

const when = (iso: string | null | undefined): string => (iso ? iso.replace("T", " ").replace(/\.\d+Z$|Z$/, " UTC") : "");

export interface PackForm {
  control: string;
  /** A key the journal names that the catalogue does not map: takes the place of `control`. */
  key: string;
  framework: string;
  /** `YYYY-MM-DD`, or `datetime-local` text; empty for the door's default (30 days to now). */
  from: string;
  to: string;
  agent: string;
}

export const EMPTY_PACK_FORM: PackForm = { control: "", key: "", framework: "", from: "", to: "", agent: "" };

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

export const packProblem = (f: PackForm): string => (f.control || f.key.trim() || f.framework ? "" : "Name a control or a framework.");

/** What the pack holds, in a line. */
export function packLine(p: EvidencePack): string {
  const c = p.counts;
  const n = (x: number, one: string, many = `${one}s`) => `${x} ${x === 1 ? one : many}`;
  return [n(c.firings, "firing"), n(c.decisions, "signed decision"), n(c.runs, "run"), n(c.versions, "definition", "definitions"), n(c.identities, "identity", "identities")].join(" · ");
}

export const periodLine = (p: Pick<EvidencePack["pack"], "from" | "to">): string => `${when(p.from)} to ${when(p.to)}`;

/** A decision in a line, and where it was read from: one wording each, lib/evidence.ts's (W3-access-ui-02, 20). */
export { decisionLine, stampLine } from "./evidence";

/** Why a pack has no firing: said plainly, since an assessor reads silence as a pass. */
export const noFiringLine = (p: EvidencePack): string =>
  p.controls.length && p.outside_a_run.length === p.controls.length
    ? "These controls act outside a run."
    : p.controls.length
      ? "No firing in the period."
      : "No firing of this key in the period.";

/* ═══════════════════ frameworks ═══════════════════ */

export const OBLIGATION_META: Record<ObligationStatus, { label: string; tone: Tone; means: string }> = {
  evidenced: { label: "Evidenced", tone: "ok", means: "a control answering it is enforced now for this agent and fired in the period" },
  configured: { label: "Configured", tone: "run", means: "a control answering it is enforced now for this agent; none fired in the period" },
  not_evidenced: { label: "Not evidenced", tone: "err", means: "no control answering it is enforced for this agent now, every one is recorded as not applying here, or none answers it" },
};

/**
 * A control's enforcement for one agent, as the platform read it when the
 * view was asked for. `not_enforced` covers a control the platform carries
 * out that this agent's definition does not call for (no gate, no budget):
 * the line's detail says why, for this agent. `not_applicable` is a control
 * the deployment recorded as not applying here, with its note.
 */
export const CONFIGURATION_META: Record<string, { label: string; tone: Tone }> = {
  enforced: { label: "enforced", tone: "ok" },
  partly: { label: "partly enforced", tone: "warn" },
  not_enforced: { label: "not enforced", tone: "err" },
  not_applicable: { label: "does not apply here", tone: "neutral" },
  unknown: { label: "enforcement unknown", tone: "neutral" },
};

/** Whether anything is mapped: a framework with no obligations has nothing to show an agent against. */
export const isUnmapped = (f: Pick<FrameworkInfo, "obligations">): boolean => f.obligations.length === 0;

/** The plain sentence for a framework nothing is mapped to. */
export const unmappedLine = (f: Pick<FrameworkInfo, "short" | "why">): string => f.why || `No obligation of ${f.short} is mapped to a control, so nothing here can be read as meeting it.`;

export function frameworkLine(f: Pick<FrameworkInfo, "obligations">): string {
  return isUnmapped(f) ? "no obligations mapped" : `${f.obligations.length} obligation${f.obligations.length === 1 ? "" : "s"}`;
}

/** The estate against one framework: each status counted over every agent. */
export function viewCounts(v: Pick<RegulatoryView, "agents">): Record<ObligationStatus, number> {
  const out: Record<ObligationStatus, number> = { evidenced: 0, configured: 0, not_evidenced: 0 };
  for (const a of v.agents) for (const o of a.obligations) out[o.status] += 1;
  return out;
}
