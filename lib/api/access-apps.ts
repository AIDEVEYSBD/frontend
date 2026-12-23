/**
 * The Apps page's client: one list of apps joined to the registered agents and applications they belong to
 * (authz/app_list.py), and the app changes `access-ui.ts` has no call for. Every change waits for a second administrator.
 */
import { readDoor, sendDoor, withReason, type Read } from "./access-ui";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const need = (o: Obj, what: string, key: string): string => {
  const v = str(o[key]);
  if (!v) throw new Error(`the ${what} names no ${key}`);
  return v;
};
const rows = (o: Obj, key: string): unknown[] => {
  if (!Array.isArray(o[key])) throw new Error(`no ${key} in the answer`);
  return o[key] as unknown[];
};

/** A registered agent or application. */
export interface Registered {
  id: string;
  name: string;
  /** What it is, in words: Agent, Chatbot, Chatbot with documents, Workload. */
  kind: string;
  retired: boolean;
}

export interface ListedApp {
  /** The name the app's code uses; its key in every address. */
  name: string;
  label: string;
  /** Saros itself. */
  builtIn: boolean;
  retiredAt: string | null;
  /** The agent or application it is; `hidden` when there is one the caller may not open; null when there is none. */
  belongsTo: Registered | "hidden" | null;
  /** A registered agent or application of the same name that no app belongs to: most likely this one. */
  maybe: Registered | null;
  roles: number;
  actions: number;
  /** Who holds access now; null when the caller may not read it. */
  holders: { people: number; groups: number; machines: number } | null;
  /** Changes to it that wait for a second administrator; null when the caller may not read it. */
  waiting: number | null;
}

/** An app asked for that no second administrator has answered yet: it does not exist until then. */
export interface AskedApp {
  requestId: string;
  name: string;
  label: string;
  askedBy: string;
  askedAt: string | null;
}

export interface AppList {
  apps: ListedApp[];
  /** Registered agents and applications no app belongs to. */
  without: Registered[];
  waiting: AskedApp[];
}

function registered(x: unknown): Registered {
  const o = obj(x);
  return { id: need(o, "agent", "id"), name: str(o.name) ?? need(o, "agent", "id"), kind: str(o.kind) ?? "Workload", retired: o.retired === true };
}

export function appListOf(body: unknown): AppList {
  const b = obj(body);
  const n = (v: unknown) => (typeof v === "number" ? v : 0);
  return {
    apps: rows(b, "apps").map((x) => {
      const o = obj(x);
      const held = o.holders === null || o.holders === undefined ? null : obj(o.holders);
      return {
        name: need(o, "app", "name"),
        label: str(o.label) ?? need(o, "app", "name"),
        builtIn: o.built_in === true,
        retiredAt: str(o.retired_at),
        belongsTo: !o.belongs_to ? null : str(obj(o.belongs_to).id) ? registered(o.belongs_to) : "hidden",
        maybe: o.maybe ? registered(o.maybe) : null,
        roles: n(o.roles),
        actions: n(o.actions),
        holders: held && { people: n(held.people), groups: n(held.groups), machines: n(held.machines) },
        waiting: typeof o.waiting === "number" ? o.waiting : null,
      };
    }),
    without: rows(b, "without").map(registered),
    waiting: rows(b, "waiting").map((x) => {
      const o = obj(x);
      return { requestId: need(o, "request", "request_id"), name: str(o.name) ?? "", label: str(o.label) ?? str(o.name) ?? "", askedBy: str(o.asked_by) ?? "", askedAt: str(o.asked_at) };
    }),
  };
}

const APP = "/api/authz/apps/{app}";
const at = (app: string) => `/api/authz/apps/${encodeURIComponent(app)}`;

export const readAppList = (): Promise<Read<AppList>> => readDoor("/api/authz/app-list", "/api/authz/app-list", appListOf);
/** Say which registered agent or application an app is; null for none. */
export const linkApp = (app: string, workloadId: string | null, reason = "") => sendDoor("PATCH", APP, at(app), withReason({ workload_id: workloadId }, reason), obj);
/** Retire an app, or with `retire` false delete one nothing names. The service's one address for both. */
export function endApp(app: string, retire: boolean, reason = ""): Promise<Read<Obj>> {
  const q = new URLSearchParams({ ...(retire ? { retire: "true" } : {}), ...(reason.trim() ? { reason: reason.trim() } : {}) }).toString();
  return sendDoor("DELETE", APP, q ? `${at(app)}?${q}` : at(app), undefined, obj);
}
/** Retire one role or action of an app, or with `retire` false delete one nothing names. */
export function endPart(app: string, part: { role: string } | { action: string }, retire: boolean, reason = ""): Promise<Read<Obj>> {
  const [kind, name] = "role" in part ? ["roles", part.role] : ["actions", part.action];
  const q = new URLSearchParams({ ...(retire ? { retire: "true" } : {}), ...(reason.trim() ? { reason: reason.trim() } : {}) }).toString();
  return sendDoor("DELETE", `${APP}/${kind}/{name}`, `${at(app)}/${kind}/${encodeURIComponent(name)}${q ? `?${q}` : ""}`, undefined, obj);
}
