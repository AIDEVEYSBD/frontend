import { readDoor, readSsoClients, sendDoor, ssoWriteOf, type Failed, type Read, type SsoClient, type SsoWrite } from "@/lib/api/access-ui";

/**
 * Sign-in to an app through Saros, as the service sees it: `GET .../sso-clients/{client_id}/check` and `GET /api/sso/status`
 * (backend agentfactory/sso/setup_check.py). Nothing is decided here: each item carries its own state, sentence and who fixes it.
 */

export type SetupState = "ok" | "fault" | "unknown" | "not_needed";
export type Fixer = "devops" | "saros_admin" | "second_admin" | "app_team";
export type SetupItemId = "issuer" | "signing_key" | "issuer_answers" | "client_id" | "redirect_uri" | "secret" | "back_channel";
export interface SetupItem {
  item: SetupItemId;
  state: SetupState;
  value: string | null;
  fault: string | null;
  sentence: string;
  who_fixes: Fixer | null;
  seen_at: string | null;
}
export type StepId = "authorize" | "access" | "token" | "userinfo" | "sign_out";
export interface AttemptStep {
  step: StepId;
  ok: boolean;
  fault: string | null;
  sentence: string;
  at: string;
  who_fixes: Fixer | null;
}
export interface SecretFact {
  which: "current" | "old";
  /** An old one's id, to stop just that one. */
  id: string | null;
  created_at: string | null;
  last_used_at: string | null;
  last_used_from: string | null;
  stops_at: string | null;
  /** Nobody used it for 90 days. A flag: nothing switches it off. */
  unused: boolean;
}
export interface SetupReport {
  client_id: string;
  app: string;
  checked_at: string;
  home_url: string | null;
  /** The secrets that work now: the current one, and a replaced one until it stops. */
  secrets: SecretFact[];
  ready: boolean;
  items: SetupItem[];
  attempt: { started_at: string; redirect_uri: string; steps: AttemptStep[] } | null;
}

const STATES: SetupState[] = ["ok", "fault", "unknown", "not_needed"];
const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/** An item as answered. A state this console does not know reads as not known, never as fine. */
export function itemOf(v: unknown): SetupItem {
  const o = (v ?? {}) as Record<string, unknown>;
  const state = STATES.find((s) => s === o.state) ?? "unknown";
  return { item: String(o.item) as SetupItemId, state, value: text(o.value), fault: text(o.fault), sentence: text(o.sentence) ?? "", who_fixes: text(o.who_fixes) as Fixer | null, seen_at: text(o.seen_at) };
}

const itemsOf = (b: unknown): SetupItem[] => {
  const list = (b as { items?: unknown } | null)?.items;
  if (!Array.isArray(list)) throw new Error("no items");
  return list.map(itemOf);
};

const secretsOf = (v: unknown): SecretFact[] =>
  (Array.isArray(v) ? (v as Record<string, unknown>[]) : []).map((s) => ({
    which: s.which === "old" ? "old" : "current",
    id: text(s.id),
    created_at: text(s.created_at),
    last_used_at: text(s.last_used_at),
    last_used_from: text(s.last_used_from),
    stops_at: text(s.stops_at),
    unused: s.unused === true,
  }));

/** Whether apps can sign in through this deployment at all. */
export const readSignInStatus = (probe = false): Promise<Read<SetupItem[]>> => readDoor("/api/sso/status", `/api/sso/status${probe ? "?probe=1" : ""}`, itemsOf);

export function readSetupCheck(app: string, clientId: string, opts: { since?: string; probe?: boolean } = {}): Promise<Read<SetupReport>> {
  const q = new URLSearchParams({ ...(opts.since ? { since: opts.since } : {}), ...(opts.probe ? { probe: "1" } : {}) }).toString();
  const url = `/api/authz/apps/${encodeURIComponent(app)}/sso-clients/${encodeURIComponent(clientId)}/check${q ? `?${q}` : ""}`;
  return readDoor("/api/authz/apps/{app}/sso-clients/{client_id}/check", url, (b) => {
    const o = (b ?? {}) as Record<string, unknown>;
    if (!text(o.client_id) || !text(o.checked_at)) throw new Error("not a setup check");
    return { client_id: String(o.client_id), app: String(o.app), checked_at: String(o.checked_at), home_url: text(o.home_url), secrets: secretsOf(o.secrets), ready: o.ready === true, items: itemsOf(b), attempt: (o.attempt as SetupReport["attempt"]) ?? null };
  });
}

/** The app's live sign-in connections, newest first. */
export async function readConnections(app: string): Promise<Read<SsoClient[]>> {
  const r = await readSsoClients(app);
  return r.state === "ok" ? { state: "ok", data: r.data.items.filter((c) => c.state !== "retired") } : r;
}

export type AddressChange = Partial<Record<"redirect_uris" | "post_logout_redirect_uris", string[]> & Record<"backchannel_logout_uri" | "home_url" | "request_access", string | null>>;

/** Change a connection's addresses: only the fields given; null takes one away. */
export function changeAddresses(app: string, c: SsoClient, change: AddressChange, reason: string): Promise<Read<SsoWrite>> {
  const url = `/api/authz/apps/${encodeURIComponent(app)}/sso-clients/${encodeURIComponent(c.client_id)}`;
  return sendDoor("PATCH", "/api/authz/apps/{app}/sso-clients/{client_id}", url, { ...change, expected_version: c.version, reason }, ssoWriteOf);
}

const clientUrl = (app: string, c: SsoClient) => `/api/authz/apps/${encodeURIComponent(app)}/sso-clients/${encodeURIComponent(c.client_id)}`;

/** A new secret, shown in this answer only. The one it replaces works for `overlapHours` more and older ones keep their own time; 0 stops them all now. */
export function replaceSecret(app: string, c: SsoClient, overlapHours: number, reason: string): Promise<Read<{ secret: string; oldStopsAt: string | null }>> {
  return sendDoor("POST", "/api/authz/apps/{app}/sso-clients/{client_id}/rotate-secret", `${clientUrl(app, c)}/rotate-secret`, { overlap_hours: overlapHours, reason }, (b) => {
    const o = (b ?? {}) as Record<string, unknown>;
    if (!text(o.client_secret)) throw new Error("no new secret in the answer");
    return { secret: String(o.client_secret), oldStopsAt: overlapHours > 0 ? text(o.old_stops_at) : null };
  });
}

/** Stop one replaced secret now, or every one (null). */
export function stopOldSecret(app: string, c: SsoClient, old: string | null, reason: string): Promise<Read<null>> {
  return sendDoor("POST", "/api/authz/apps/{app}/sso-clients/{client_id}/stop-old-secret", `${clientUrl(app, c)}/stop-old-secret`, { reason, ...(old ? { old } : {}) }, () => null);
}

/** A failure in words for a person: no address, no code. */
export function sayFailed(r: Failed, doing: string): string {
  if (r.state === "unavailable") return `${doing} is not available on this version of Saros yet.`;
  if (r.status === null) return "Saros did not answer. Check your connection and try again.";
  if (r.status === 401) return "Your sign-in ended. Sign in to Saros again.";
  if (r.status === 403) return "Your role in Saros does not allow this. Ask a Saros administrator.";
  if (r.status === 404) return "This app is no longer in Saros. Reload the page.";
  const said = (r.body as { error?: unknown } | undefined)?.error;
  return r.status < 500 && typeof said === "string" ? `${said.charAt(0).toUpperCase()}${said.slice(1)}${/[.!?]$/.test(said) ? "" : "."}` : `${doing} failed. Try again in a minute.`;
}
