"use client";

import { stillChecking, useAgainWhile } from "@/lib/use-again";
import { ApiError, getJson } from "./api/shell";
import type { Answer, Door } from "./api/pending";
import { useResource, type Resource } from "@/components/shell/resource";
import { notBuiltOf } from "./not-built";

/**
 * Whether this deployment enforces each control of the catalogue now, and how
 * often each has fired, as the platform answers `GET /api/controls`. Read
 * afresh each time a screen that shows a control's status mounts (the
 * Catalogue, the baseline policies, controls in force), and again when it asks;
 * screens that mount together share the one read in flight (the shell's
 * `getJson` joins identical GETs). No answer is kept after it lands, so a
 * state the service has since changed is never shown.
 *
 * Every figure is the answer's. A control the answer does not list is "not
 * reported"; an enforcement state given as null is "unknown", with the
 * answer's reason; a firing count given as null is "unknown" with the
 * answer's reason (`firings_why`, else the control's `evidence` line, which
 * says why no journal entry names it). Until the address answers, nothing is
 * said about enforcement either way, and the screens say the address is not
 * built or failed.
 *
 * The answer, per control (agentfactory api/routes/guardrails.py `get_controls`):
 *   controls[].id                    the catalogue id (AF-AC-01 ...)
 *   controls[].enforcement.state     "enforced", "partly", "not_enforced", or null (unknown)
 *   controls[].enforcement.why       what it rests on, why not, or why it is unknown
 *   controls[].enforcement.facts[]   {path, fact, holds, said}: each fact read
 *   controls[].firings               journal entries naming it, or null (it acts outside a run)
 *   controls[].evidence              one line on what the count is, or why there is none
 *   controls[].references[]          {std, ref, name}: the entries of a published standard the catalogue cites for it
 *   controls[].frameworks            framework id to the obligations it answers there, each with `basis` ("cited", "placed")
 *   controls[].covers_kinds          the kinds of workload it acts on, a sublist of ["native", "attached", "application"]
 *                                    (W3-screening-35, api/screening.md section 8.1); absent on a service that predates it (I2)
 *   frameworks[]                     each framework the mapping covers: id, short, name, basis, scope, and its obligations
 *                                    with the controls under each (assurance/mapping.py, the service's one copy)
 *   not_built                        a map of field to reason
 *
 * The references and the framework list are the service's: the console's
 * own copy of the catalogue (lib/guardrails.ts) is not read for them. A
 * mapping says where a control is cited or placed, never that it is
 * enforced; enforcement is `enforcement`.
 */

export type EnforcementState = "enforced" | "partly" | "not_enforced" | null;

/** An entry of a published standard the catalogue cites for a control. */
export interface ControlReference {
  std: string;
  ref: string;
  name: string;
}

/** One framework as the service maps the catalogue to it: cited entries, or domains each control is placed in. */
export interface ServedFramework {
  id: string;
  short: string;
  name: string;
  kind: string;
  /** "cited": the catalogue cites entries of it for some controls; "placed": each control sits in one of its domains. */
  basis: string;
  /** What the mapping covers of it, in the service's words. */
  scope: string;
  /** Why nothing is mapped, when nothing is. */
  why: string | null;
  obligations: { ref: string; name: string; note?: string; controls: string[] }[];
}

export interface ControlStatus {
  id: string;
  /** The control's title and family as the service names them; "" when its row leaves them out. */
  title: string;
  family: string;
  state: EnforcementState;
  why: string;
  /** `unused`: the service lists the path but judged nothing on it, because no workload is on it. */
  facts: { path: string; fact: string; holds: boolean | null; said: string; unused: boolean }[];
  fired: number | null;
  /** Why the count is not known, when `fired` is null. */
  firedWhy: string;
  /** The entries the catalogue cites for it, as the service serves them; null when its row carries no list. */
  references: ControlReference[] | null;
  /** The kinds of workload it acts on, as the service states them (`covers_kinds`); null when its row leaves the field out. */
  coversKinds: string[] | null;
}

export type ControlsRead =
  | { state: "ok"; byId: Map<string, ControlStatus>; notBuilt: string[]; /** The frameworks the service maps the catalogue to; null when the answer carries no list. */ frameworks: ServedFramework[] | null }
  | Exclude<Answer<unknown>, { state: "ok" }>;

const text = (v: unknown): string => (typeof v === "string" ? v : "");
const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

function referencesOf(v: unknown): ControlReference[] | null {
  if (!Array.isArray(v)) return null;
  return v.map(rec).filter((r): r is Record<string, unknown> => r !== null && Boolean(text(r.std)) && Boolean(text(r.ref))).map((r) => ({ std: text(r.std), ref: text(r.ref), name: text(r.name) }));
}

function frameworksOf(v: unknown): ServedFramework[] | null {
  if (!Array.isArray(v)) return null;
  return v
    .map(rec)
    .filter((f): f is Record<string, unknown> => f !== null && Boolean(text(f.id)))
    .map((f) => ({
      id: text(f.id),
      short: text(f.short) || text(f.id),
      name: text(f.name) || text(f.short) || text(f.id),
      kind: text(f.kind),
      basis: text(f.basis),
      scope: text(f.scope),
      why: text(f.why) || null,
      obligations: (Array.isArray(f.obligations) ? f.obligations : [])
        .map(rec)
        .filter((o): o is Record<string, unknown> => o !== null && Boolean(text(o.ref)))
        .map((o) => ({ ref: text(o.ref), name: text(o.name), ...(text(o.note) ? { note: text(o.note) } : {}), controls: Array.isArray(o.controls) ? o.controls.filter((c): c is string => typeof c === "string") : [] })),
    }));
}

const STATES = new Set(["enforced", "partly", "not_enforced"]);

/**
 * A path the service marks unused (no workload is on it) was not judged, so every fact on that path is read as not
 * judged, not only the one the service marked: a fact there that "holds" holds for nobody.
 */
export function withUnusedPaths<F extends { path: string; unused: boolean }>(facts: F[]): F[] {
  const unusedPaths = new Set(facts.filter((f) => f.unused && f.path).map((f) => f.path));
  return facts.map((f) => (f.unused || !unusedPaths.has(f.path) ? f : { ...f, unused: true }));
}

function statusOf(v: unknown): ControlStatus | null {
  const o = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  if (!o || typeof o.id !== "string" || !o.id) return null;
  const e = o.enforcement && typeof o.enforcement === "object" ? (o.enforcement as Record<string, unknown>) : {};
  const state = typeof e.state === "string" && STATES.has(e.state) ? (e.state as EnforcementState) : null;
  const why = typeof e.why === "string" && e.why ? e.why : state === null ? "the answer gives no reason" : "";
  const facts = withUnusedPaths(
    (Array.isArray(e.facts) ? e.facts : [])
      .filter((f): f is Record<string, unknown> => Boolean(f) && typeof f === "object")
      .map((f) => ({ path: String(f.path ?? ""), fact: String(f.fact ?? ""), holds: f.holds === true ? true : f.holds === false ? false : null, said: String(f.said ?? ""), unused: f.unused === true })),
  );
  const fired = typeof o.firings === "number" && Number.isFinite(o.firings) ? o.firings : null;
  const firedWhy = fired !== null ? "" : typeof o.firings_why === "string" && o.firings_why ? o.firings_why : typeof o.evidence === "string" && o.evidence ? o.evidence : "the answer gives no reason";
  const coversKinds = Array.isArray(o.covers_kinds) ? o.covers_kinds.filter((k): k is string => typeof k === "string") : null;
  return { id: o.id, title: text(o.title), family: text(o.family), state, why, facts, fired, firedWhy, references: referencesOf(o.references), coversKinds };
}

const CONTROLS_PATH = "/api/controls";
const CONTROLS_DOOR: Door = { method: "GET", path: CONTROLS_PATH, purpose: "Which controls of the catalogue this deployment enforces now", rows: [] };

/** The controls answer read into what the screens draw; throws a plain sentence for an answer without a list. */
export function controlsOf(body: unknown): Extract<ControlsRead, { state: "ok" }> {
  const o = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  if (!Array.isArray(o.controls)) throw new Error("GET /api/controls answered without a list of controls");
  const byId = new Map<string, ControlStatus>();
  for (const row of o.controls) {
    const st = statusOf(row);
    if (st) byId.set(st.id, st);
  }
  return { state: "ok", byId, notBuilt: notBuiltOf(o), frameworks: frameworksOf(o.frameworks) };
}

/** A failed read in the shape the screens draw: "not built" for an address the service does not serve, else the service's sentence. */
function failedRead(e: ApiError): Exclude<ControlsRead, { state: "ok" }> {
  return e.unavailable ? { state: "pending", door: CONTROLS_DOOR } : { state: "error", message: e.text, status: e.status, body: e.body };
}

/** One read of the controls, now. Reads asked while one is in flight share it; one asked after it landed asks again. */
export async function readControls(): Promise<ControlsRead> {
  try {
    return await getJson(CONTROLS_PATH, { read: controlsOf, scope: "app" });
  } catch (e) {
    if (e instanceof ApiError) return failedRead(e);
    return { state: "error", message: (e as Error).message || "GET /api/controls could not be read" };
  }
}

/** A `useResource` read of the controls as the screens draw it: null while the first read is out. */
export function controlsReadOf(r: Pick<Resource<Extract<ControlsRead, { state: "ok" }>>, "status" | "data" | "error">): ControlsRead | null {
  if (r.status === "ready" && r.data) return r.data;
  if ((r.status === "error" || r.status === "unavailable") && r.error) return failedRead(r.error);
  return null;
}

/**
 * The controls answer, read when the screen mounts (never an earlier page's answer), again on `reload`, and every
 * `pollMs` while the tab is visible (0: no polling; stopped for good once the address answers that it is not served).
 * Screens that mount together share one request. Null only while the first read is out: a later read keeps the last
 * answer on screen until the new one lands.
 */
export function useControls(pollMs = 0): ControlsRead | null {
  return useControlsResource(pollMs).read;
}

/** `useControls` with its reload, for a screen that offers Refresh. */
export function useControlsResource(pollMs = 0): { read: ControlsRead | null; reload: () => void } {
  const r = useResource(CONTROLS_PATH, controlsOf, { pollMs });
  useAgainWhile([...(r.data?.byId.values() ?? [])].some((c) => stillChecking(c.why) || stillChecking(c.facts)), r.reload);
  return { read: controlsReadOf(r), reload: r.reload };
}

/** One control's enforcement in words and tone, from the answer only; null while the answer is not in. */
export function enforcementOf(read: ControlsRead | null, id: string): { label: string; tone: "ok" | "warn" | "err"; why: string; state: EnforcementState | "absent" } | null {
  if (!read || read.state !== "ok") return null;
  const st = read.byId.get(id);
  if (!st) return { label: "not reported", tone: "warn", why: "The platform's answer does not list this control.", state: "absent" };
  if (st.state === "enforced") return { label: "enforced now", tone: "ok", why: st.why, state: st.state };
  if (st.state === "partly") return { label: "partly enforced", tone: "warn", why: st.why, state: st.state };
  if (st.state === "not_enforced") return { label: "not enforced", tone: "err", why: st.why, state: st.state };
  return { label: "unknown", tone: "warn", why: st.why, state: null };
}

/**
 * A control's references as the service serves them: the list, or why there
 * is none to show (still reading, the read failed, or the answer carries no
 * list for it). Never the console's own copy.
 */
export function servedReferences(read: ControlsRead | null, id: string): { refs: ControlReference[] } | { refs: null; why: string } {
  if (!read) return { refs: null, why: "reading the controls" };
  if (read.state !== "ok") return { refs: null, why: read.state === "pending" ? "the controls address is not built" : "the controls could not be read" };
  const st = read.byId.get(id);
  if (!st) return { refs: null, why: "the platform's answer does not list this control" };
  if (st.references === null) return { refs: null, why: "the platform's answer carries no references for it" };
  return { refs: st.references };
}

/** One group of the deployment's controls by what the service says of their enforcement. */
export interface InForceGroup {
  id: "enforced" | "partly" | "not_enforced" | "unknown" | "absent";
  label: string;
  tone: "ok" | "warn" | "neutral" | "err";
  ids: string[];
}

/**
 * Every control in groups by the service's own state: enforced, partly, not enforced, unknown (the service gave no
 * state), and not reported (in the console's catalogue but absent from the answer). Only the service's `enforced`
 * lands in the green group; nothing is inferred. Ids keep the answer's order, then the catalogue's.
 */
export function inForceGroups(byId: ReadonlyMap<string, Pick<ControlStatus, "state">>, catalogue: readonly string[]): InForceGroup[] {
  const groups: InForceGroup[] = [
    { id: "enforced", label: "Enforced now", tone: "ok", ids: [] },
    { id: "partly", label: "Partly enforced", tone: "warn", ids: [] },
    { id: "not_enforced", label: "Not enforced", tone: "err", ids: [] },
    { id: "unknown", label: "Unknown", tone: "warn", ids: [] },
    { id: "absent", label: "Not reported", tone: "err", ids: [] },
  ];
  const at = (id: InForceGroup["id"]) => groups.find((g) => g.id === id)!.ids;
  for (const [id, st] of byId) at(st.state ?? "unknown").push(id);
  for (const id of catalogue) if (!byId.has(id)) at("absent").push(id);
  return groups;
}

/* ═══════════════════ baseline policies against what the service reports (W-security-ui-01) ═══════════════════ */

/**
 * The fallback for a service whose controls answer does not state `covers_kinds` (I2): controls the console knows act only
 * on the platform's own (native) agents. AF-IN-02, design-time validation, is the parser of a native workflow at save and
 * deploy. Where the service states the field, the service's answer is read and this list is not.
 */
export const NATIVE_ONLY_CONTROLS: ReadonlySet<string> = new Set(["AF-IN-02"]);

/** The kinds of workload that are external: attached agents and applications. */
const EXTERNAL_KINDS: ReadonlySet<string> = new Set(["attached", "application"]);

/**
 * Whether a control acts on native agents only, so a policy or guardrail resting on it alone is not enforced for external
 * workloads, whatever the answer says for native agents. The service's `covers_kinds` decides when the control's row states
 * it (`["native"]`: native only; `[]`, a control the service has no rule for, is not "native only"); otherwise
 * `NATIVE_ONLY_CONTROLS` does (a service that predates the field, or a read not in yet).
 */
export function nativeOnlyControl(id: string, read: ControlsRead | null): boolean {
  const kinds = read && read.state === "ok" ? (read.byId.get(id)?.coversKinds ?? null) : null;
  if (kinds !== null) return kinds.includes("native") && !kinds.some((k) => EXTERNAL_KINDS.has(k));
  return NATIVE_ONLY_CONTROLS.has(id);
}

/** True when every one of `ids` is native-only (and there is at least one), read from the service where it says (W-security-ui-01). */
export const nativeOnly = (ids: readonly string[], read: ControlsRead | null = null): boolean => ids.length > 0 && ids.every((id) => nativeOnlyControl(id, read));

export const NOT_FOR_EXTERNAL = "not enforced for external workloads";

/**
 * A baseline policy's standing from the controls that carry it: "enforced" only when the service reports every one of
 * them enforced; a carrier the answer does not list is "not reported" and keeps the policy from reading enforced.
 * Null while the answer is not read. A policy resting only on native-only controls also says it is not enforced for
 * external workloads.
 */
export function baselineStanding(
  carriers: readonly string[],
  read: ControlsRead | null,
): { enforced: number; of: number; all: boolean; unreported: string[]; external: string | null } | null {
  if (!read || read.state !== "ok") return null;
  const unreported = carriers.filter((id) => !read.byId.has(id));
  const enforced = carriers.filter((id) => read.byId.get(id)?.state === "enforced").length;
  const external = nativeOnly(carriers, read) ? NOT_FOR_EXTERNAL : null;
  // A policy resting only on native-only controls is never "all enforced": it does nothing for an external workload.
  return { enforced, of: carriers.length, all: carriers.length > 0 && enforced === carriers.length && external === null, unreported, external };
}
