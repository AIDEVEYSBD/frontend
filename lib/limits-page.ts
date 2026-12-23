import { ApiError } from "@/lib/api/shell";
import { RUNS_HIDDEN, seesSome } from "@/lib/runs-hidden";

/**
 * The Limits page (`/limits`), as data: what `GET /api/limits/settings` (every limit of Saros) and `GET /api/limits/apps`
 * (each app's own) answer, and the words, filters and edits drawn from them. Pure: no request is made here.
 */

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const numOr = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** A change that waits for a second person: nothing has moved yet. `request`: an approval request, not a policy change. */
export interface Waiting {
  change: string;
  by: string;
  value: number | null;
  act: string;
  request: boolean;
}

export type Source = "set" | "deployment" | "built_in";

export interface Limit {
  key: string;
  name: string;
  group: string;
  /** What happens at the limit, for one whose act is not a choice. */
  at: string;
  /** Only whole numbers. */
  whole: boolean;
  /** What 0 means, for a limit that 0 switches off; "" when 0 is only a number. */
  off: string;
  /** The choices of what happens at the limit; empty when there is none. */
  acts: string[];
  act: string;
  /** Used only when an app is added. */
  atAdd: boolean;
  editable: boolean;
  mayEdit: boolean;
  /** One a person added: it can be taken away, and has no starting value. */
  removable: boolean;
  note: string;
  /** Why it cannot be changed here. */
  fixed: string;
  unit: string;
  value: number | null;
  start: number | null;
  least: number | null;
  most: number | null;
  source: Source;
  setting: string;
  setBy: string;
  waiting: Waiting | null;
}

export interface Settings {
  limits: Limit[];
  groups: { id: string; label: string }[];
  /** Why the settings could not be read; "" when they were. */
  unreadable: string;
  /** A sentence for each stored number that could not be used. */
  unread: string[];
  twoPeople: boolean;
}

const waitingOf = (v: unknown): Waiting | null => {
  const o = obj(v);
  return str(o.change) ? { change: str(o.change), by: str(o.by), value: numOr(o.value), act: str(o.act), request: o.request === true } : null;
};

export function settingsOf(body: unknown): Settings {
  const o = obj(body);
  if (!Array.isArray(o.limits)) throw new Error('no "limits" list in the answer');
  return {
    limits: o.limits.map(obj).map((l) => ({
      key: str(l.key),
      name: str(l.name),
      group: str(l.group),
      at: str(l.at),
      whole: l.whole === true,
      off: str(l.off),
      acts: list(l.acts).map(str),
      act: str(l.act),
      atAdd: l.at_add === true,
      editable: l.editable === true,
      mayEdit: l.editable === true && l.may_edit === true,
      removable: l.removable === true,
      note: str(l.note),
      fixed: str(l.fixed),
      unit: str(l.unit),
      value: numOr(l.value),
      start: numOr(l.start),
      least: numOr(l.least),
      most: numOr(l.most),
      source: l.source === "set" || l.source === "deployment" ? l.source : "built_in",
      setting: str(l.setting),
      setBy: str(l.set_by),
      waiting: waitingOf(l.waiting),
    })),
    groups: list(o.groups).map(obj).map((g) => ({ id: str(g.id), label: str(g.label) })),
    unreadable: unreadableOf(o.unreadable),
    unread: list(o.unread).map(str).filter(Boolean),
    twoPeople: o.two_people === true,
  };
}

const unreadableOf = (v: unknown): string => (Array.isArray(v) ? v.map(str).filter(Boolean).join("; ") : str(v));

/* ═══════════════════ each app's own ═══════════════════ */

/** Where an app's limit is kept, and so where it is changed. `default`: the app has none of its own. */
export type SetIn = "policy" | "run_limits" | "session" | "depth" | "default";

export interface AppLimit {
  key: string;
  name: string;
  unit: string;
  value: number | null;
  own: boolean;
  default: number | null;
  at: string;
  metric: string;
  window: string;
  /** "alert": reaching it only raises an alert. */
  act: string;
  /** Null: not counted, never 0. */
  used: number | null;
  /** What it used is not told, because the reader sees none of the app's runs (`runs_hidden`). */
  hidden?: boolean;
  left: number | null;
  reached: boolean;
  /** When there is room again, once it is reached; "" when that cannot be said. */
  roomAt: string;
  /** An approver's raise that is in force now. */
  raisedTo: number | null;
  /** Calls it cannot count, because no price is set. */
  uncounted: number;
  /** Its count can start again from now. */
  restartable: boolean;
  setIn: SetIn;
  field: string;
  limitId: string;
  waiting: Waiting | null;
}

export interface AppPolicy {
  /** An agent's limits: a change replaces them as one. Null for an application. */
  limits: Record<string, number> | null;
  rate: number | null;
  budget: { amount_usd: number; period: string } | null;
}

export interface AppLimits {
  id: string;
  name: string;
  kind: string;
  approved: boolean;
  signin: string;
  policy: AppPolicy;
  limits: AppLimit[];
  /** Its dollars are counted since then; "" when the count was never started again. */
  countingSince: string;
  /** The key of the money limit reached first; "" when none refuses. */
  lowest: string;
  mayEdit: boolean;
}

export interface Apps {
  apps: AppLimits[];
  unreadable: string;
  /** A sentence for each stored number that could not be used. */
  unread: string[];
  twoPeople: boolean;
  /** Only the apps this person may see are listed. */
  scoped: boolean;
}

const SET_IN: readonly string[] = ["policy", "run_limits", "session", "depth"];

function policyOf(v: unknown): AppPolicy {
  const p = obj(v);
  const b = obj(p.budget);
  const held = p.limits === undefined ? null : Object.fromEntries(Object.entries(obj(p.limits)).filter((e): e is [string, number] => typeof e[1] === "number"));
  return { limits: held, rate: numOr(p.rate_per_minute), budget: typeof b.amount_usd === "number" ? { amount_usd: b.amount_usd, period: str(b.period) || "month" } : null };
}

export function appsOf(body: unknown): Apps {
  const o = obj(body);
  if (!Array.isArray(o.apps)) throw new Error('no "apps" list in the answer');
  return {
    apps: o.apps.map(obj).map((a) => ({
      id: str(a.id),
      name: str(a.name) || str(a.id),
      kind: str(a.kind),
      approved: a.approved === true,
      signin: str(a.signin),
      policy: policyOf(a.policy),
      countingSince: str(a.counting_since),
      lowest: str(a.lowest),
      mayEdit: a.may_edit === true,
      limits: list(a.limits).map(obj).map((l) => ({
        key: str(l.key),
        name: str(l.name),
        unit: str(l.unit),
        value: numOr(l.value),
        own: l.source === "own",
        default: numOr(l.default),
        at: str(l.at),
        metric: str(l.metric),
        window: str(l.window),
        act: str(l.act),
        used: numOr(l.used),
        hidden: seesSome(l),
        left: numOr(l.left),
        reached: l.reached === true,
        roomAt: str(l.room_at),
        raisedTo: numOr(l.raised_to),
        uncounted: numOr(l.uncounted) ?? 0,
        restartable: l.restartable === true,
        setIn: (SET_IN.includes(str(l.set_in)) ? str(l.set_in) : "default") as SetIn,
        field: str(l.field),
        limitId: str(l.limit_id),
        waiting: waitingOf(l.waiting),
      })),
    })),
    unreadable: unreadableOf(o.unreadable),
    unread: list(o.unread).map(str).filter(Boolean),
    twoPeople: o.two_people === true,
    scoped: o.scoped === true,
  };
}

/* ═══════════════════ numbers in words ═══════════════════ */

const figure = (n: number, most = 6): string => n.toLocaleString("en-GB", { maximumFractionDigits: most });
/** Dollars: whole ones bare, others with their cents ($12.50), a fraction of a cent as it is. */
const usd = (n: number, most = 6): string => `$${n.toLocaleString("en-GB", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: most })}`;
const many = (n: number, one: string): string => `${figure(n)} ${one}${n === 1 ? "" : "s"}`;

/** The units a number may be typed and said in, largest first; `by` is how many of the limit's own unit one holds. */
export interface Scale {
  id: string;
  label: string;
  by: number;
}
const SCALES: Record<string, Scale[]> = {
  bytes: [
    { id: "GiB", label: "GiB", by: 1024 ** 3 },
    { id: "MiB", label: "MiB", by: 1024 ** 2 },
    { id: "KiB", label: "KiB", by: 1024 },
    // For a number that is round only in thousands: 25,000,000 bytes is 25 MB, said and typed exactly.
    { id: "MB", label: "MB", by: 1_000_000 },
    { id: "bytes", label: "bytes", by: 1 },
  ],
  seconds: [
    { id: "days", label: "days", by: 86400 },
    { id: "hours", label: "hours", by: 3600 },
    { id: "minutes", label: "minutes", by: 60 },
    { id: "seconds", label: "seconds", by: 1 },
  ],
  minutes: [
    { id: "days", label: "days", by: 1440 },
    { id: "hours", label: "hours", by: 60 },
    { id: "minutes", label: "minutes", by: 1 },
  ],
  milliseconds: [
    { id: "seconds", label: "seconds", by: 1000 },
    { id: "milliseconds", label: "milliseconds", by: 1 },
  ],
  share: [{ id: "%", label: "%", by: 0.01 }],
};
export const scalesOf = (unit: string): Scale[] => SCALES[unit] ?? [{ id: unit, label: unitWord(unit), by: 1 }];

const unitWord = (unit: string): string => (unit === "USD" ? "dollars" : unit);

/** The largest unit the number is round in; the smallest for 0 and for a number round in none. */
export function scaleFor(unit: string, value: number | null): Scale {
  const all = scalesOf(unit);
  // One day is said and typed as 24 hours, as people say it of a limit.
  return (value ? all.find((s) => Number.isInteger(tidy(value / s.by)) && !(s.id === "days" && value === s.by)) : undefined) ?? all[all.length - 1];
}
/** Without the tail binary fractions leave: 0.8 / 0.01 is 80, not 80.00000000000001. */
const tidy = (n: number): number => Number(n.toPrecision(14));

/** A number of its own unit, as it is typed in this scale. */
export const typedIn = (value: number | null, s: Scale): string => (value === null ? "" : String(tidy(value / s.by)));
export const fromTyped = (text: string, s: Scale): number => tidy(Number(text.trim()) * s.by);

const ONE: Record<string, string> = { entries: "entry", tries: "try", searches: "search", addresses: "address", people: "person", "pieces of 12,000 characters": "piece of 12,000 characters" };

/** The unit a size is said in: MB where it is round in that alone, else the largest it holds. */
const bytesScale = (value: number): Scale => {
  const round = scaleFor("bytes", value);
  return round.id === "MB" ? round : (SCALES.bytes.find((s) => s.id !== "MB" && value >= s.by) ?? SCALES.bytes[SCALES.bytes.length - 1]);
};

/** A limit's number as a person reads it: $16,000, 8 MiB, 5 minutes, 30 a minute, 80%. */
export function numberWords(value: number | null, unit: string): string {
  if (value === null) return "not known";
  switch (unit) {
    case "USD":
      return usd(value);
    case "dollars a day":
      return `${usd(value)} a day`;
    case "a minute":
      return `${figure(value)} a minute`;
    case "%":
      return `${figure(value)}%`;
    case "share":
      return `${figure(tidy(value * 100), 2)}%`;
    case "bytes": {
      const s = bytesScale(value);
      return s.id === "bytes" ? many(value, "byte") : `${figure(value / s.by, 1)} ${s.label}`;
    }
    case "seconds":
    case "milliseconds":
    case "minutes": {
      const s = scaleFor(unit, value);
      return many(tidy(value / s.by), s.id.slice(0, -1));
    }
    case "hours":
    case "days":
      return many(value, unit.slice(0, -1));
    default: {
      return `${figure(value)} ${value === 1 ? (ONE[unit] ?? unit.replace(/s$/, "")) : unit}`.trim();
    }
  }
}

/** The exact number where the words round it (1,300,000 bytes reads 1.2 MiB); "" otherwise. */
export const exactWords = (value: number | null, unit: string): string => (unit === "bytes" && value !== null && !Number.isInteger(tidy((value / (bytesScale(value).by)) * 10)) ? `${figure(value)} bytes` : "");

/** The number in force, or what 0 means where 0 switches the limit off. */
export const inForceWords = (l: Pick<Limit, "value" | "unit" | "off">): string => (l.value === null ? "Can't be read" : l.value === 0 && l.off ? l.off : numberWords(l.value, l.unit));

/** What happens at the limit, as chosen; the words a choice is offered in. */
export const ACT_WORDS: Record<string, string> = { alert: "Alert only", raise: "Alert only", hold: "Hold for a person", stop: "Stop" };
/** The words of one choice: past this limit a call is refused, unless it says that the run stops. */
export const actWords = (act: string, at: string): string => (act === "stop" && !/stop/i.test(at) ? "Refuse" : (ACT_WORDS[act] ?? act));
export function atWords(l: Pick<Limit, "acts" | "act" | "at">): string {
  return l.acts.length && l.act ? actWords(l.act, l.at) : l.at;
}
/** It only raises an alert until somebody sets a number; from then on it refuses. */
export const startsRefusing = (l: Pick<Limit, "at" | "source" | "acts">): boolean => l.source !== "set" && l.acts.length === 0 && l.at.startsWith("Alert only");

/** Who a signature names: "Ana Roy <ana@…>" is "Ana Roy". */
export const signedBy = (by: string): string => by.replace(/\s*<[^>]*>\s*$/, "").trim();

export function sourceWords(l: Pick<Limit, "source" | "setBy">): string {
  if (l.source === "deployment") return "Deployment setting";
  if (l.source === "built_in") return "As shipped";
  return signedBy(l.setBy) ? `Set by ${signedBy(l.setBy)}` : "Set in the console";
}

/** What a waiting change asks for: the number, and the act when it moves. */
export function waitingWords(w: Waiting, unit: string, act = "", off = "", at = "", now: number | null = null): string {
  // The number stays and only what happens at it goes back (a rate that refuses goes back to an alert).
  if (w.value !== null && w.value === now && (!w.act || w.act === act)) return "Waiting: back to the starting value";
  const parts = [w.value === null ? "" : w.value === 0 && off ? off : numberWords(w.value, unit), w.act && w.act !== act ? actWords(w.act, at) : ""].filter(Boolean);
  return `Waiting: ${parts.join(", ") || "back to the default"}`;
}
/** Where a waiting change is answered. */
export const waitingHref = (w: Waiting): string => (w.request ? "/approvals" : `/policy?change=${encodeURIComponent(w.change)}`);

/* ═══════════════════ finding one ═══════════════════ */

const hit = (query: string, ...texts: string[]): boolean => {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const all = texts.join(" ").toLowerCase();
  return words.every((w) => all.includes(w));
};

/** Someone set it, or it stands at another number than its starting value. A fixed one is never set. */
export const differs = (l: Pick<Limit, "source" | "value" | "start" | "editable">): boolean => l.editable && (l.source === "set" || l.value !== l.start);

/** The groups drawn open when the page opens; every other shows its name and count until it is opened, or something is looked for. */
export const OPEN_FIRST: readonly string[] = ["money", "add"];

/** "25 you can change, 13 fixed". */
export function countWords(limits: Pick<Limit, "editable">[]): string {
  const free = limits.filter((l) => l.editable).length;
  const fixed = limits.length - free;
  return [free && `${free} can be changed`, fixed && `${fixed} fixed`].filter(Boolean).join(", ");
}

export interface Group {
  id: string;
  label: string;
  limits: Limit[];
}

/** The groups in the page's order with the limits that match; a group with none is left out. */
export function grouped(s: Settings, query: string, onlyDiffers: boolean, group = ""): Group[] {
  const known = new Set(s.groups.map((g) => g.id));
  const all = [...s.groups, ...[...new Set(s.limits.map((l) => l.group))].filter((g) => !known.has(g)).map((id) => ({ id, label: "Other" }))];
  return all
    .filter((g) => !group || g.id === group)
    .map((g) => ({ ...g, limits: s.limits.filter((l) => l.group === g.id && (!onlyDiffers || differs(l)) && hit(query, l.name, g.label, l.setting, l.fixed)).sort((a, b) => Number(b.editable) - Number(a.editable)) }))
    .filter((g) => g.limits.length > 0);
}

/** The apps that match: by the app's name, or by a limit of it, and then only those limits. */
export function appsShown(apps: AppLimits[], query: string, onlyDiffers: boolean): AppLimits[] {
  return apps
    .map((a) => {
      const own = onlyDiffers ? a.limits.filter((l) => l.own) : a.limits;
      return { ...a, limits: hit(query, a.name, a.id) ? own : own.filter((l) => hit(query, a.name, l.name)) };
    })
    .filter((a) => a.limits.length > 0);
}

export const lowestOf = (a: AppLimits): AppLimit | null => (a.lowest ? (a.limits.find((l) => l.key === a.lowest) ?? null) : null);

/** The number in force: an approver's raise while it lasts. */
export const nowInForce = (l: Pick<AppLimit, "value" | "raisedTo">): number | null => l.raisedTo ?? l.value;

/** An app whose stored limits can't be read, as the edit dialogs take one: nothing is known of its numbers, and setting one replaces what is stored. */
export function unreadApp(id: string, name: string, kind: string, mayEdit: boolean): AppLimits {
  const one = (key: string, title: string, unit: string, field: string): AppLimit => ({
    key, name: title, unit, value: null, own: true, default: null, at: "", metric: "", window: "", act: "", used: null, left: null, reached: false, roomAt: "", raisedTo: null, uncounted: 0,
    restartable: false, setIn: "policy", field, limitId: "", waiting: null,
  });
  return {
    id, name, kind, approved: false, signin: "", policy: { limits: null, rate: null, budget: null }, countingSince: "", lowest: "", mayEdit,
    limits: [one("usd_per_day", "Dollars", "USD", "budget"), one("calls_per_minute", "Calls a minute", "a minute", "rate_per_minute")],
  };
}

/** What holds for an app without a number of its own: "$16,000 by default, alert only". Never "no limit": there is always one. */
export const defaultWords = (l: Pick<AppLimit, "value" | "unit" | "at">): string => `${numberWords(l.value, l.unit)} by default${l.at === "Alert only" ? ", alert only" : ""}`;

/** An app's limit by its key. A daily limit kept under Run limits is that row, not a second one in the policy. */
export const limitFor = (a: AppLimits, key: string): AppLimit | undefined => a.limits.find((l) => l.key === key) ?? (key === "usd_per_day" ? a.limits.find((l) => l.metric === "cost_usd" && l.setIn === "run_limits") : undefined);

/** One of an app's limits that its policy does not set: the default that holds for it now, or that it has none of its own while that is not read. */
export function unsetWords(a: AppLimits | null, key: string): string {
  const l = a && limitFor(a, key);
  return !l ? "None of its own" : l.own ? `${numberWords(nowInForce(l), l.unit)}${l.unit === "USD" && l.window ? ` a ${l.window}` : ""}` : defaultWords(l);
}

/** "$12.50 of $100 used", or "" when nothing is counted for it. */
export function usedWords(l: Pick<AppLimit, "used" | "value" | "unit" | "metric" | "hidden">): string {
  if (!l.metric) return "";
  if (l.hidden) return RUNS_HIDDEN;
  if (l.used === null) return "Not known";
  return l.unit === "USD" ? usd(l.used, l.used < 1 ? 4 : 2) : figure(l.used, 0);
}

/* ═══════════════════ changing one ═══════════════════ */

/** Why a typed number cannot be sent, or "". */
export function typedProblem(text: string, s: Scale, l: Pick<Limit, "whole" | "least" | "most" | "unit">): string {
  const n = text.trim() === "" ? NaN : fromTyped(text, s);
  if (!Number.isFinite(n)) return "Enter a number.";
  if (l.whole && !Number.isInteger(n)) return s.by > 1 ? `That is not a whole number of ${l.unit}.` : "Enter a whole number.";
  if ((l.least !== null && n < l.least) || (l.most !== null && n > l.most)) return `Enter a number in the range. ${rangeWords(l)}`;
  return "";
}

export function rangeWords(l: Pick<Limit, "least" | "most" | "unit">): string {
  if (l.least === null || l.most === null) return "";
  return `From ${numberWords(l.least, l.unit)} to ${numberWords(l.most, l.unit)}.`;
}

/** What one change sends: the new value (null: back to the starting value), the act, and what the person read. */
export function changeBody(l: Limit, value: number | null, act: string, reason: string): Record<string, unknown> {
  return {
    key: l.key,
    value,
    ...(value !== null && l.acts.length ? { act } : {}),
    read: { value: l.value, act: l.act || null },
    ...(reason.trim() ? { reason: reason.trim() } : {}),
  };
}

/** The value that stands now, when a change was refused because it moved since it was read (409 `changed`); null for any other failure. */
export function movedTo(e: unknown): { now: unknown; field: string } | null {
  const body = e instanceof ApiError ? obj(e.body) : obj((e as { body?: unknown } | null)?.body);
  const status = (e as { status?: unknown } | null)?.status;
  return status === 409 && str(body.code) === "changed" ? { now: body.now, field: str(body.field) } : null;
}

/** The number and act in `now`, whichever shape the address answers: a number, `{value, act}`, `{amount_usd}`. */
export function nowOf(now: unknown): { value: number | null; act: string } {
  const o = obj(now);
  return { value: numOr(now) ?? numOr(o.value) ?? numOr(o.amount_usd), act: str(o.act) };
}

const AGENT_FIELD: Record<string, string> = { usd_per_day: "cost_per_day_usd", tokens_per_day: "tokens_per_day", calls_per_minute: "requests_per_minute" };
const APP_FIELD: Record<string, string> = { usd_per_day: "budget", calls_per_minute: "rate_per_minute" };
/** The limit a field of an agent's policy sets. */
export const LIMIT_KEY: Record<string, string> = Object.fromEntries(Object.entries(AGENT_FIELD).map(([key, field]) => [field, key]));
/** The policy field an app's limit is (or would be) kept in; "" for one that is the same for every app. */
export const policyField = (a: Pick<AppLimits, "policy">, l: Pick<AppLimit, "key" | "field">): string => l.field || (a.policy.limits ? AGENT_FIELD : APP_FIELD)[l.key] || "";

export const PERIODS = ["day", "week", "month"] as const;

/** An agent's limits as the person read them, by the names a change is checked under. A change replaces them all, so all are read. */
export function limitsRead(limits: Record<string, unknown> | null | undefined): Record<string, number | null> {
  return Object.fromEntries(["requests_per_minute", "tokens_per_day", "cost_per_day_usd"].map((f) => [`limits.${f}`, numOr(limits?.[f])]));
}

/** The limits among the fields a policy form proposes, as the person read them; undefined when it proposes none. */
export function limitsReadOf(kind: string, patch: Record<string, unknown>, current: Record<string, unknown> | null): Record<string, unknown> | undefined {
  if (kind === "attached") return "limits" in patch ? limitsRead(obj(current?.limits)) : undefined;
  if (kind !== "application") return undefined;
  const read = Object.fromEntries(["budget", "rate_per_minute"].filter((f) => f in patch).map((f) => [f, current?.[f] ?? null]));
  return Object.keys(read).length ? read : undefined;
}

/** What a change to one app's policy limit proposes, and what was read. `value` null: no limit of its own. */
export function policyChange(a: Pick<AppLimits, "policy">, field: string, value: number | null, period: string): { proposed: Record<string, unknown>; read: Record<string, unknown> } {
  if (a.policy.limits) {
    const rest = Object.fromEntries(Object.entries(a.policy.limits).filter(([k]) => k !== field));
    return { proposed: { limits: value === null ? rest : { ...rest, [field]: value } }, read: limitsRead(a.policy.limits) };
  }
  if (field === "budget") return { proposed: { budget: value === null ? null : { amount_usd: value, period } }, read: { budget: a.policy.budget } };
  return { proposed: { [field]: value }, read: { [field]: a.policy.rate } };
}
