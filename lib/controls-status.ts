"use client";

import { useEffect, useState } from "react";
import { ask, type Answer } from "./api/pending";
import { notBuiltOf } from "./not-built";

/**
 * Whether this deployment enforces each control of the catalogue now, and how
 * often each has fired, as the platform answers `GET /api/controls`. Read
 * afresh each time a screen that shows a control's status mounts (the
 * Catalogue, the baseline policies, controls in force), and again when it asks;
 * screens that mount together share the one read in flight. No answer is kept
 * after it lands, so a state the service has since changed is never shown.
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
  return { id: o.id, title: text(o.title), family: text(o.family), state, why, facts, fired, firedWhy, references: referencesOf(o.references) };
}

/** The read in flight, shared by every screen that asks while it is out; dropped as soon as it lands. */
let inFlight: Promise<ControlsRead> | null = null;

export function readControls(): Promise<ControlsRead> {
  inFlight ??= ask<unknown>("controls")
    .then((a): ControlsRead => {
      if (a.state !== "ok") return a;
      const body = a.data && typeof a.data === "object" ? (a.data as Record<string, unknown>) : {};
      if (!Array.isArray(body.controls)) return { state: "error", message: "GET /api/controls answered without a list of controls" };
      const byId = new Map<string, ControlStatus>();
      for (const row of body.controls) {
        const st = statusOf(row);
        if (st) byId.set(st.id, st);
      }
      return { state: "ok", byId, notBuilt: notBuiltOf(body), frameworks: frameworksOf(body.frameworks) };
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

/**
 * The controls answer, read when the screen mounts and again whenever `tick` changes; null only while the first read
 * is out (a later read keeps the last answer on screen until the new one lands).
 */
export function useControls(tick = 0): ControlsRead | null {
  const [got, setGot] = useState<ControlsRead | null>(null);
  useEffect(() => {
    let live = true;
    void readControls().then((r) => live && setGot(r));
    return () => {
      live = false;
    };
  }, [tick]);
  return got;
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
