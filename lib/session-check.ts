import { forward } from "./forward";
import type { SessionInfo } from "./use-session";

/**
 * Who is asking for a page, as the service answers it (GET /api/auth/session), read by proxy.ts before any page is drawn.
 * The console decides nothing itself: a cookie's presence is never a session, and an answer it cannot read is never "signed
 * in".
 *
 *   in       the service says who they are (a person with no role or held out is signed in too)
 *   out      the service says nobody is: `ended` when a session was there and is over; `door` is who signs people in, "saros"
 *            (the service starts it) or "proxy" (Identity-Aware Proxy, whose assertion is missing or refused)
 *   failed   no usable answer: nothing came in time, no connection, a 5xx, or a body that is not the session's
 */
export type SessionCheck =
  | { kind: "in"; session: PageSession; disabled: boolean }
  | { kind: "out"; ended: boolean; door: "saros" | "proxy" }
  | { kind: "failed"; why: string };

/** What the frame needs to draw itself for this person on the server: the session's own words, without groups or scopes' detail it does not use. */
export type PageSession = Pick<SessionInfo, "signedIn" | "sso" | "mode" | "via" | "canSignOut" | "sub" | "name" | "email" | "initials" | "roles" | "appRoles" | "permissions" | "reads" | "scopedPermissions" | "disabled" | "accessExpiresAt" | "expiresAt" | "accent" | "accessHelp" | "rolesUnread">;

/**
 * How long a page waits for the answer. The door is one indexed read (a few milliseconds); this leaves room for a busy
 * database or a cold connection, and is short enough that a person sees an answer and not an empty window.
 */
export const SESSION_CHECK_MS = 5_000;

/** The headers the question carries: what names the person and where they came from, never the page request's body headers. */
const ASKED_WITH = /^(cookie|host|user-agent|x-goog-.*|x-forwarded-.*|forwarded|via|traceparent|tracestate|x-cloud-trace-context|x-request-id)$/;

export function questionHeaders(incoming: Headers): Headers {
  const out = new Headers({ accept: "application/json" });
  incoming.forEach((value, key) => {
    if (ASKED_WITH.test(key)) out.set(key, value);
  });
  return out;
}

/** An answer without its list of rights gives none, and is never taken for a person who has none. */
export const NO_RIGHTS_READ = "the service did not say what this person may do";

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

function pageSession(b: Record<string, unknown>): PageSession {
  const text = (k: string) => (typeof b[k] === "string" ? (b[k] as string) : "");
  return {
    signedIn: true,
    sso: true,
    mode: "sso",
    via: b.via === "oidc" ? "oidc" : "iap",
    canSignOut: b.canSignOut !== false,
    sub: text("sub"),
    name: text("name"),
    email: text("email"),
    initials: text("initials"),
    roles: strings(b.roles),
    appRoles: strings(b.appRoles),
    ...(Array.isArray(b.appRoles) ? {} : { rolesUnread: true }),
    permissions: strings(b.permissions) as PageSession["permissions"],
    reads: strings(b.reads) as PageSession["reads"],
    scopedPermissions: (b.scopedPermissions && typeof b.scopedPermissions === "object" ? b.scopedPermissions : {}) as Record<string, string[]>,
    disabled: b.disabled === true,
    accessExpiresAt: null,
    expiresAt: text("expiresAt") || null,
    ...(typeof b.accent === "boolean" ? { accent: b.accent } : {}),
    accessHelp: (b.accessHelp ?? null) as PageSession["accessHelp"],
  };
}

/** Ask the service who this request's person is. Never throws, and always answers within `timeoutMs`. */
export async function checkSession(backend: string, publicOrigin: string, incoming: Headers, timeoutMs = SESSION_CHECK_MS): Promise<SessionCheck> {
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<SessionCheck>((resolve) => {
    timer = setTimeout(() => {
      resolve({ kind: "failed", why: `no answer within ${timeoutMs} ms` });
      stop.abort();
    }, timeoutMs);
  });
  const asked = (async (): Promise<SessionCheck> => {
    const r = await forward(backend, "/api/auth/session", { method: "GET", headers: questionHeaders(incoming), body: null, signal: stop.signal, publicOrigin });
    const b = (await r.json().catch(() => null)) as Record<string, unknown> | null;
    if (!b || typeof b !== "object") return { kind: "failed", why: `the service answered ${r.status} with no session in it` };
    if (r.status === 200 && b.signedIn === true && !Array.isArray(b.permissions)) return { kind: "failed", why: NO_RIGHTS_READ };
    if (r.status === 200 && b.signedIn === true) return { kind: "in", session: pageSession(b), disabled: b.disabled === true };
    if (r.status === 401 && b.signedIn === false) return { kind: "out", ended: b.code === "session_ended", door: b.reauth === true ? "saros" : "proxy" };
    return { kind: "failed", why: `the service answered ${r.status}${typeof b.error === "string" ? `: ${b.error.slice(0, 200)}` : ""}` };
  })().catch((e: unknown): SessionCheck => ({ kind: "failed", why: (e as Error)?.message || "the question could not be sent" }));
  try {
    return await Promise.race([asked, late]);
  } finally {
    clearTimeout(timer);
  }
}

/* ── What proxy.ts tells the root layout, in request headers it always writes itself ── */

/**
 * `in`: the service confirmed who this is, and SESSION_HEADER carries them. `open`: a page anyone may read. `front`: a page of
 * the way in (sign-in, no access), which asks the service nothing. `failed`: the sign-in page is drawn in place of the page
 * asked for, because the service could not say who this is. Absent: a request proxy.ts does not see; read as nobody.
 * A visitor's own copy of either header is dropped, and neither decides access: the service does, on every /api request.
 */
export const GATE_HEADER = "x-saros-gate";
export const SESSION_HEADER = "x-saros-session";
export type Gate = "in" | "open" | "front" | "failed";

export const packSession = (s: PageSession): string => encodeURIComponent(JSON.stringify(s));

export function unpackSession(raw: string | null): PageSession | null {
  if (!raw) return null;
  try {
    const s = JSON.parse(decodeURIComponent(raw)) as PageSession;
    return s && s.signedIn === true && Array.isArray(s.permissions) ? s : null;
  } catch {
    return null;
  }
}
