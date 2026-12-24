/**
 * An app's Connect page and its team (GET /api/connect/...). A key or a secret is in one answer only: these functions hand it
 * to the caller and keep nothing.
 */
import type { SecretFact } from "./app-signin";
import type { BlockView, Placement } from "./connect-block";
import { ApiError, getBlob, getJson, sendJson } from "./http";

export type OwedState = "done" | "missing" | "waiting" | "not known";
export type CheckState = "ok" | "fail" | "warn" | "not known";
export interface Who {
  role: string;
  people?: string[];
  link?: string | null;
}
export interface ConnectValue {
  key: string;
  group: "address" | "identity" | "models" | "signin";
  label: string;
  what: string;
  value: string | null;
  source: string;
  unset: string | null;
  note: string | null;
  /** For an address and the URLs made from it: the place it is for. */
  where?: "cluster" | "outside";
}
export interface OwedItem {
  id: string;
  what: string;
  state: OwedState;
  detail: string;
  who: Who;
  action: string;
  for_owner: boolean;
}
export interface ConnectKey {
  id: string;
  prefix: string;
  state: "live" | "overlap" | "expired" | "revoked" | "retired";
  created_at: string | null;
  created_by: string | null;
  expires_at: string | null;
  last_used_at: string | null;
}
export interface ConnectClient {
  client_id: string;
  name: string;
  state: string;
  secret: boolean;
  /** Who was shown its current secret: nobody yet, whoever set it up, or whoever made it since. */
  secret_shown: "nobody" | "setup" | "made" | null;
  last_sign_in_at: string | null;
  /** Every secret that works now: the current one, and each replaced one until its own time. */
  secrets: SecretFact[];
}
export interface Notice {
  event: string;
  what: string;
  by: string | null;
  at: string;
  old_stops_at: string | null;
  queued: string[];
  app?: { ref: string; name: string } | null;
}
export interface Standing {
  state: "working" | "stopped" | "ready" | "unconnected" | "retired";
  stops: number;
  last_at: string | null;
  /** A key of it works, and none that works has been used yet. */
  key_unused: boolean;
  /** When it was moved to another place, while it has not come with its current key since. */
  moved?: string | null;
}
export interface ConnectPage {
  app: { ref: string; id: string | null; name: string; sort: string; kind: string; retired: boolean };
  via: "team" | "permission";
  may: { key: boolean; secret: boolean; /** The app's team or its owner: they alone are shown a secret nobody has seen. */ first_secret: boolean; test: boolean; env: boolean; team: boolean; /** Make its block; say where it runs; fill in a line only a person knows. */ block?: boolean; placement?: boolean; line?: boolean };
  /** Who blocked it, when, and why if they said; null when it is not blocked. */
  blocked?: { by: string; /** Their name, when the block holds it; `by` is the email. */ by_name?: string; at: string | null; reason: string } | null;
  /** A listed use case with no agent: this person may add its agent (an admin, or someone on its team). */
  adds_agent?: boolean;
  /** Everything the app reads, without its key; null for an app that holds none. */
  block?: BlockView | null;
  placement?: Placement | null;
  /** When the app last came with its current key, by a call of its own or its connection check. */
  last_connection?: { at: string; how: "call" | "check" } | null;
  values: ConnectValue[];
  addresses: Record<"cluster" | "outside", { address: string | null; note: string }>;
  env_file: string;
  own_side: { id: string; do: string; detail: string; value: string | null; unset: string | null }[];
  models: { allowed: { id: string; label: string; location: string | null; kind: string }[]; default: string | null };
  granted: { tools: string[]; datasets: { id: string; name: string; how: string }[]; stores: string[] };
  keys: ConnectKey[] | null;
  signin: { app: string; clients: ConnectClient[]; saml?: object | null } | null;
  /** Who registers its sign-in and can run Test sign-in: its team can do neither. */
  access_admins: Who;
  signin_unread: boolean;
  approval: { state: "approved" | "awaiting" | "rejected"; since: string | null; approvers: Who | null; /** Who approved or rejected it. */ by?: string | null; /** Why it was rejected. */ reason?: string | null; /** Its calls are refused until it is approved. */ enforced?: boolean } | null;
  owed: OwedItem[];
  /** What the items come to. `stops` counts only what keeps it from working; `last_at` is the last call Saros answered it. */
  standing: Standing;
  notices: Notice[];
  channels: { on: string[]; says: string };
}
export interface Check {
  id: string;
  label: string;
  state: CheckState;
  /** Waiting for a person to approve, which is not a fault. */
  waits?: boolean;
  /** What its chip says, where the state alone would say less ("off"). */
  word?: string;
  said: string;
  fix: string | null;
  who: Who | null;
}
export interface TestResult {
  /** Green, and nothing less: Saros is ready, and the app came with its current key. */
  ok: boolean;
  green: boolean;
  /** Nothing is wrong, and a person still has to approve before its calls are answered. */
  waiting: boolean;
  /** The one answer, the one thing to do about it, and who does that. The command where the app runs prints the same words. */
  said: string;
  fix: string | null;
  who: Who | null;
  /** The two halves of green: Saros's side, and the app's own call with its current key. */
  saros: boolean;
  app: boolean;
  /** Something is wrong, not only not done yet. */
  fault?: boolean;
  /** When the app last came with its current key. */
  last_connection?: ConnectPage["last_connection"];
  checks: Check[];
  not_tested: string;
}
export interface Member {
  user_id: string;
  name: string;
  email: string;
  signed_in: boolean;
  active: boolean;
  added_at: string;
  added_by: string | null;
}
export interface MyApp {
  ref: string;
  name: string;
  kind: string;
  /** The listed use case its agent runs or waits for: that id opens the same page. */
  use_case?: string;
  /** A listed use case that nothing runs yet: there is nothing to connect until its agent is added. */
  no_agent?: boolean;
  /** The caller is the owner on record, not only on its team. */
  owner?: boolean;
}

const at = (ref: string, rest = "") => `/api/connect/apps/${encodeURIComponent(ref)}${rest}`;

// Scope "app": the frame that shows these outlives a page change (right after an app is added, the read starts and then the address
// changes), and every reader drops an answer it no longer waits for. A cancelled read would be shown as a failure.
export const readConnect = (ref: string) => getJson<ConnectPage>(at(ref), { scope: "app" });
export const readMine = () => getJson<{ apps: MyApp[] }>("/api/connect/mine", { scope: "app" }).then((b) => b.apps);
export const readTeamsOf = (userId: string) => getJson<{ apps: MyApp[] }>(`/api/connect/teams?user=${encodeURIComponent(userId)}`).then((b) => b.apps);
export const readNotices = () => getJson<{ notices: Notice[]; channels: { on: string[]; says: string } }>("/api/connect/notices");
export const testConnection = (ref: string) => sendJson<TestResult>("POST", at(ref, "/test"), {});
export const makeKey = (ref: string, overlapHours: number) =>
  sendJson<{ key: string; minted: { id: string }; old_stops_at: string | null; replaced: number }>("POST", at(ref, "/key"), { overlap_hours: overlapHours });
export const revokeKey = (ref: string, keyId: string, reason: string) => sendJson<unknown>("POST", at(ref, `/key/${encodeURIComponent(keyId)}/revoke`), { reason });
export const makeSecret = (ref: string, clientId: string, overlapHours: number) => sendJson<{ secret: string; old_stops_at: string | null }>("POST", at(ref, `/secret/${encodeURIComponent(clientId)}`), { overlap_hours: overlapHours });
/** The secret nobody has seen yet, once: a second call is refused. */
export const showFirstSecret = (ref: string, clientId: string) => sendJson<{ secret: string }>("POST", at(ref, `/secret/${encodeURIComponent(clientId)}/first`), {});
/** Stop one replaced secret now, or every one (`old` null). The current one goes on. */
export const stopOldSecret = (ref: string, clientId: string, old: string | null) => sendJson<unknown>("POST", at(ref, `/secret/${encodeURIComponent(clientId)}/stop-old`), old ? { old } : {});
export const readTeam = (ref: string) => getJson<{ team: Member[]; may: boolean }>(at(ref, "/team"));
export const addToTeam = (ref: string, users: string[]) => sendJson<{ team: Member[] }>("POST", at(ref, "/team"), { users });
export const removeFromTeam = (ref: string, userId: string) => sendJson<{ team: Member[] }>("DELETE", at(ref, `/team/${encodeURIComponent(userId)}`));

/** Save the env file as the browser saves any download. */
export async function downloadEnv(ref: string, where: "cluster" | "outside", client: string): Promise<string> {
  const q = new URLSearchParams({ where, ...(client ? { client } : {}) });
  const got = await getBlob(at(ref, `/env?${q}`));
  const url = URL.createObjectURL(got.blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = got.filename ?? "saros.env";
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return a.download;
}

/** A failure in one plain sentence. */
export const said = (e: unknown): string => (e instanceof ApiError ? e.text : e instanceof Error ? e.message : "It failed.");
export const statusOf = (e: unknown): number => (e instanceof ApiError ? e.status : 0);
