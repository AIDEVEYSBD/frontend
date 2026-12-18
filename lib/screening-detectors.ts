import type { Screening, ScreeningAction, ScreeningControl } from "@/lib/api/connections";

/**
 * An attached agent's screening profile, one row per detector.
 *
 * The service lists a control per place and detector (`<where>:<hit>`, GET /api/attached/screening-controls): the same
 * detector at five places is five controls. The editor shows one row per detector with one block/flag toggle that sets
 * it at every place it applies, and "Mixed" (with the places listed) when the policy sets it differently by place.
 *
 * The policy's `injection: "flag"` is an alias the service keeps (agentfactory/attached/profile.py `INJECTION_ALIAS`):
 * it flags the four prompt-injection detectors on prompts, tool results and results of tools the platform calls. The
 * rows show what the policy means (its `screening` flags plus the alias), and a save writes the smallest change to
 * `screening` and `injection` that means exactly what the rows show.
 */

/** The places the alias covers, and its detectors, as profile.py writes them (`INJECTION_ALIAS`); the console mirrors them. */
export const INJECTION_ALIAS_PLACES = ["prompt", "tool_result", "broker_result"] as const;
export const INJECTION_ALIAS_HITS = ["deployment.pattern", "platform.override", "platform.jailbreak", "modelarmor.pi_and_jailbreak"] as const;
export const INJECTION_ALIAS: readonly string[] = INJECTION_ALIAS_PLACES.flatMap((w) => INJECTION_ALIAS_HITS.map((h) => `${w}:${h}`));

export type Injection = "block" | "flag";

export interface DetectorPlace {
  control: string;
  where: string;
  /** "on prompts", as the service's label says it. */
  place: string;
}

export interface Detector {
  /** The screener's key for it, e.g. `modelarmor.rai.dangerous`. */
  hit: string;
  label: string;
  places: DetectorPlace[];
}

/** The detector a control names: the control without its place. */
export function hitOf(c: Pick<ScreeningControl, "control" | "where">): string {
  return c.where && c.control.startsWith(`${c.where}:`) ? c.control.slice(c.where.length + 1) : c.control;
}

/** The service's label is "<detector>, <place>"; the detector's own name may carry a comma, so the place is cut at the last one. */
function split(label: string): { name: string; place: string } {
  const at = label.lastIndexOf(", ");
  return at < 0 ? { name: label, place: "" } : { name: label.slice(0, at), place: label.slice(at + 2) };
}

/** The controls grouped by detector, in the service's order (its first place first). */
export function detectorsOf(controls: ScreeningControl[]): Detector[] {
  const by = new Map<string, Detector>();
  for (const c of controls) {
    const hit = hitOf(c);
    const { name, place } = split(c.label);
    const d = by.get(hit) ?? { hit, label: name || hit, places: [] };
    d.places.push({ control: c.control, where: c.where, place: place || c.where });
    by.set(hit, d);
  }
  return [...by.values()];
}

/** The controls flagged, as a sorted list. */
const sorted = (flags: Iterable<string>) => [...new Set(flags)].sort();

/** What the policy flags now: its `screening` flags, and the alias's controls when `injection` is "flag". */
export function effectiveFlags(screening: Screening, injection: Injection): string[] {
  const own = Object.entries(screening)
    .filter(([, a]) => a === "flag")
    .map(([c]) => c);
  return sorted(injection === "flag" ? [...own, ...INJECTION_ALIAS] : own);
}

export type DetectorState = ScreeningAction | "mixed";

export function detectorState(d: Detector, flags: readonly string[]): DetectorState {
  const on = d.places.filter((p) => flags.includes(p.control)).length;
  return on === 0 ? "block" : on === d.places.length ? "flag" : "mixed";
}

/** The flags with one control set. */
export function setControl(flags: readonly string[], control: string, a: ScreeningAction): string[] {
  return sorted(a === "flag" ? [...flags, control] : flags.filter((c) => c !== control));
}

/** The flags with a detector set at every place it applies. */
export function setDetector(flags: readonly string[], d: Detector, a: ScreeningAction): string[] {
  const mine = new Set(d.places.map((p) => p.control));
  return sorted(a === "flag" ? [...flags, ...mine] : flags.filter((c) => !mine.has(c)));
}

/**
 * The policy fields to send so the agent flags exactly `flags`: only what changes, `{}` when nothing does.
 *
 * `injection` stays "flag" while every alias control is still flagged; the alias controls the policy did not write
 * itself are then left to the alias. When one of them goes back to block, `injection` turns to "block" and the alias
 * controls still flagged are written into `screening`. `injection` is never turned to "flag" here: a profile that
 * flags the same controls means the same thing.
 */
export function policyFor(flags: readonly string[], stored: { screening: Screening; injection: Injection }): { screening?: Screening; injection?: Injection } {
  const own = new Set(Object.entries(stored.screening).filter(([, a]) => a === "flag").map(([c]) => c));
  const keepAlias = stored.injection === "flag" && INJECTION_ALIAS.every((c) => flags.includes(c));
  const injection: Injection = keepAlias ? "flag" : stored.injection === "flag" ? "block" : stored.injection;
  const written = keepAlias ? flags.filter((c) => !INJECTION_ALIAS.includes(c) || own.has(c)) : [...flags];
  const screening = Object.fromEntries(sorted(written).map((c) => [c, "flag"])) as Screening;
  const out: { screening?: Screening; injection?: Injection } = {};
  if (JSON.stringify(sorted(own)) !== JSON.stringify(sorted(written))) out.screening = screening;
  if (injection !== stored.injection) out.injection = injection;
  return out;
}

/** "Dangerous content (Model Armor)" and the rest, for a read view: the detectors that flag, and those that flag at some places only. */
export function flaggedSummary(detectors: Detector[], flags: readonly string[]): { all: string[]; some: string[] } {
  const all: string[] = [];
  const some: string[] = [];
  for (const d of detectors) {
    const s = detectorState(d, flags);
    if (s === "flag") all.push(d.label);
    if (s === "mixed") some.push(d.label);
  }
  return { all, some };
}
