"use client";

import { useEffect, useState, type ReactNode } from "react";
import { readUsers } from "@/lib/api/access-ui";
import { listScreeningControls, screeningOf, type ScreeningControls } from "@/lib/api/connections";
import { detectorsOf, effectiveFlags } from "@/lib/screening-detectors";
import type { ScreeningMode } from "@/lib/api/security-ui";
import { useScopes, whereText } from "../access/who-picker";

/**
 * What an approver is asked to agree to, in words: an agent's or application's rules (models, limits, screening), and a held change of
 * the access model (an app's roles, sign-in and access; new scope types and values). The request as it was sent stays behind "Details".
 * How the rules apply (Monitor and alert, or Enforce) is the choice beside Approve; the screening line says what that choice means.
 */

type Obj = Record<string, unknown>;
export interface Line {
  k: string;
  lines: string[];
}

const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const objs = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter((x): x is Obj => Boolean(x) && typeof x === "object" && !Array.isArray(x)) : []);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x !== "") : []);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const n = (v: number) => v.toLocaleString("en-US");
const money = (v: number) => `$${v.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
const spaced = (s: string) => s.replace(/[_-]+/g, " ");
const capital = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** One limit in words; a limit this console does not know keeps its own name, so none is left out. */
function limitWords(key: string, v: number): string {
  const per = /^(.*?)_per_(minute|hour|day|week|month|run)$/.exec(key.replace(/_usd$/, ""));
  const amount = key.endsWith("_usd") ? money(v) : n(v);
  if (!per) return `${capital(spaced(key.replace(/_usd$/, "")))}: ${amount}`;
  return key.endsWith("_usd") ? `${amount} a ${per[2]}` : `${amount} ${spaced(per[1])} a ${per[2]}`;
}

/**
 * An agent's or application's stored policy: which models, which limits, what screening only marks. Nothing the policy does not say is made
 * up. `mode`: what the reader has picked beside Approve ("" before they pick, absent where they pick nothing). `spendBelow`: the spending limit is shown on its own beneath these (daily-limit.tsx), so it is not said here too.
 */
export function ruleLines(kind: string, raw: unknown, known: ScreeningControls | null = null, spendBelow = false, mode?: ScreeningMode | ""): Line[] {
  const p = obj(raw);
  if (!Object.keys(p).length) return [];
  const out: Line[] = [];
  const models = strs(p.models);
  const main = str(p.model);
  const back = strs(p.fallbacks);
  out.push({
    k: "Models",
    lines: [
      ...(models.length ? models.map((m) => (m === main ? `${m} (used unless the app names another)` : m)) : ["Any model Saros offers"]),
      ...(main && !models.includes(main) ? [`${main} (used unless the app names another)`] : []),
      ...(back.length ? [`If one fails: ${back.join(", then ")}`] : []),
    ],
  });
  if (kind === "application") {
    const b = obj(p.budget);
    const spend = num(b.amount_usd);
    const rate = num(p.rate_per_minute);
    const l = [...(spendBelow ? [] : [spend === null ? "No spending limit" : `${money(spend)} a ${str(b.period) || "period"}`]), ...(rate === null ? [] : [`${n(rate)} calls a minute`])];
    if (l.length) out.push({ k: "Limits", lines: l });
  } else {
    const l = Object.entries(obj(p.limits)).flatMap(([k, v]) => (num(v) === null || (spendBelow && k === "cost_per_day_usd") ? [] : [limitWords(k, v as number)]));
    if (!spendBelow && num(obj(p.limits).cost_per_day_usd) === null) l.push("No daily spending limit");
    if (l.length) out.push({ k: "Limits", lines: l });
  }
  if (str(p.data_class)) out.push({ k: "Data allowed", lines: [`Up to ${spaced(str(p.data_class))}`] });
  if (kind !== "application") {
    const flags = effectiveFlags(screeningOf(p.screening), p.injection === "flag" ? "flag" : "block");
    const names = [...new Set(flags.map((f) => detectorsOf(known?.controls ?? []).find((d) => d.places.some((x) => x.control === f))?.label ?? f))];
    // Which checks may stop a call matters only under Enforce, and nothing is said to be on before the mode is chosen.
    if (mode === "monitor") out.push({ k: "Screening", lines: ["Records and alerts, never stops a call"] });
    else if (mode !== "enforce") out.push({ k: "Screening", lines: [mode === "" ? "Decided by the mode you choose" : "Decided by the mode the approver chooses"] });
    else out.push({ k: "Screening", lines: names.length ? ["Every check can stop a call, except these, which only record:", ...names] : ["Every check can stop a call"] });
  }
  return out;
}

interface Names {
  /** A person's name by Saros's own id; null while it is not known. */
  person: (id: string) => string | null;
  /** Places in words, from "type:value" references. */
  where: (refs: string[]) => string;
  /** A scope type's name in words. */
  type: (name: string) => string;
}

function whoWords(principal: unknown, names: Names): string {
  const p = typeof principal === "string" ? { [principal.split(":")[0]]: principal.split(":").slice(1).join(":") } : obj(principal);
  if (str(p.user)) return names.person(str(p.user)) ?? "A person whose name could not be read";
  if (str(p.group)) return str(p.label) ? `The group ${str(p.label)}` : "A directory group";
  return "A key or service";
}

const roleWords = (name: string, label: string) => label || capital(spaced(name));

/** The other addresses of a sign-in, the ones Saros itself contacts included. */
const addressLines = (c: Obj): Line[] =>
  ([["Home page", c.home_url], ["Asks for access at", c.request_access], ["Sign-out", c.slo_url], ["Sign-out notices", c.backchannel_logout_uri], ["Reads its keys at", c.jwks_uri]] as const).flatMap(([k, v]) => (str(v) ? [{ k, lines: [str(v)] }] : []));

/** Where a sign-in that waits to go live sends people, every address of it. */
export function ClientFacts({ client }: { client: unknown }) {
  const c = obj(client);
  const back = strs(c.redirect_uris);
  const out = strs(c.post_logout_redirect_uris);
  return <Lines lines={[...(back.length ? [{ k: "Returns people to", lines: back }] : []), ...(out.length ? [{ k: "After sign-out", lines: out }] : []), ...addressLines(c)]} />;
}

function clientLines(c: Obj): Line[] {
  const back = strs(c.redirect_uris);
  const out = strs(c.post_logout_redirect_uris);
  return [
    { k: "Sign-in", lines: [c.kind === "public" ? "Through Saros, with no secret (an app in the browser or on a device)" : "Through Saros, with a secret the app keeps on its server"] },
    ...(back.length ? [{ k: "Returns people to", lines: back }] : []),
    ...(out.length ? [{ k: "After sign-out", lines: out }] : []),
    ...addressLines(c),
  ];
}

const scopeValue = (v: Obj, names: Names, types: Map<string, string>, given: Map<string, string>): string => {
  const parent = str(v.parent);
  const type = types.get(str(v.type)) || names.type(str(v.type));
  return `${str(v.label) || str(v.value)} (${type})${parent ? `, inside ${given.get(parent) ?? names.where([parent]).replace(/^[^:]*: /, "")}` : ""}`;
};

/** A held change of the access model in words, or null for one with no wording here (its title and Details then say it). */
export function changeLines(subject: unknown, names: Names): Line[] | null {
  const s = obj(subject);
  const args = Array.isArray(s.args) ? s.args : [];
  const a = obj(args[0]);
  switch (s.call) {
    case "setup_app":
    case "create_app": {
      const actions = new Map(objs(a.actions).map((x) => [str(x.name), str(x.means) || spaced(str(x.name))]));
      const roles = objs(a.roles);
      const label = new Map(roles.map((r) => [str(r.name), roleWords(str(r.name), str(r.label))]));
      const grants = objs(a.grants);
      return [
        { k: "App", lines: [str(a.label) || str(a.name)] },
        ...(roles.length ? [{ k: "Roles", lines: roles.map((r) => `${label.get(str(r.name))}: ${strs(r.actions).map((x) => actions.get(x) || spaced(x)).join(", ") || "may do nothing yet"}`) }] : []),
        ...(a.client ? clientLines(obj(a.client)) : [{ k: "Sign-in", lines: ["Not set up in this request"] }]),
        {
          k: "Who gets access",
          lines: grants.length
            ? grants.map((g) => `${whoWords(g.principal, names)}: ${label.get(str(g.role)) ?? roleWords(str(g.role), "")}, ${g.everywhere === true || !strs(g.scopes).length ? "everywhere" : names.where(strs(g.scopes))}`)
            : ["Nobody yet"],
        },
      ];
    }
    case "set_up_scopes": {
      const types = objs(a.types);
      const values = objs(a.values);
      const named = new Map(types.map((t) => [str(t.name), str(t.label) || capital(spaced(str(t.name)))]));
      const given = new Map(values.map((v) => [`${str(v.type)}:${str(v.value)}`, str(v.label) || str(v.value)]));
      return [
        ...(types.length ? [{ k: "New kinds of place", lines: types.map((t) => named.get(str(t.name)) ?? "") }] : []),
        ...(values.length ? [{ k: "New places", lines: values.map((v) => scopeValue(v, names, named, given)) }] : []),
      ];
    }
    case "create_scope_type":
      return [{ k: "New kind of place", lines: [str(a.label) || capital(spaced(str(a.name)))] }];
    case "create_scope":
      return [{ k: "New place", lines: [scopeValue(a, names, new Map(), new Map())] }];
    default:
      return null;
  }
}

const SHOWN = 40;

/** Label and lines, laid out as every other fact of the dialog. */
function Lines({ lines }: { lines: Line[] }) {
  return lines.map(({ k, lines: l }) => (
    <div key={k} data-fact={k} className="grid grid-cols-[140px_1fr] gap-3 border-b border-line py-1.5 text-[12px] max-sm:grid-cols-1 max-sm:gap-0.5">
      <span className="text-faint">{k}</span>
      <span className="flex min-w-0 flex-col gap-0.5 break-words text-fg">
        {l.slice(0, SHOWN).map((x, i) => (
          <span key={i}>{x}</span>
        ))}
        {l.length > SHOWN && <span className="text-faint">and {l.length - SHOWN} more, under Details</span>}
      </span>
    </div>
  ));
}

/** The rules an approval of an agent or application would put in force. */
export function RuleFacts({ kind, policy, spendBelow = false, mode }: { kind: string; policy: unknown; spendBelow?: boolean; mode?: ScreeningMode | "" }) {
  const [known, setKnown] = useState<ScreeningControls | null>(null);
  useEffect(() => {
    let live = true;
    // Only the checks' names come from here; without them each shows under its own id.
    listScreeningControls().then((c) => live && setKnown(c), () => undefined);
    return () => {
      live = false;
    };
  }, []);
  return <Lines lines={ruleLines(kind, policy, known, spendBelow, mode)} />;
}

/** A held access change in words, the raw request behind Details. `raw` is already without any secret. */
export function ChangeFacts({ subject, raw }: { subject: unknown; raw: ReactNode }) {
  const { scopes } = useScopes();
  const people = usePeople(JSON.stringify(subject ?? null).includes('"user"'));
  const lines = changeLines(subject, {
    person: (id) => people?.get(id) ?? null,
    where: (refs) => whereText(refs, scopes),
    type: (t) => scopes?.types.find((x) => x.name === t)?.label || capital(spaced(t)),
  });
  return (
    <>
      {lines && <Lines lines={lines} />}
      <details className="py-1.5 text-[12px]">
        <summary className="focusable w-fit cursor-pointer text-dim">Details</summary>
        <div className="pt-1">{raw}</div>
      </details>
    </>
  );
}

function usePeople(wanted: boolean): Map<string, string> | null {
  const [got, setGot] = useState<Map<string, string> | null>(null);
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    void readUsers().then((r) => live && r.state === "ok" && setGot(new Map(r.data.map((u) => [u.id, u.email && u.name !== u.email ? `${u.name} (${u.email})` : u.name]))));
    return () => {
      live = false;
    };
  }, [wanted]);
  return got;
}
