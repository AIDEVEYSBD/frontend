"use client";

import { request } from "./api/shell";
import { useEffect, useSyncExternalStore } from "react";
import type { Permission } from "@/lib/permissions";
import { signInPage, whereNow } from "@/lib/sign-in";
import { claimTab, forgetPerson } from "@/lib/tab-memory";

/**
 * The signed-in person, on the client.
 *
 * One fetch, shared by every component that asks, so the header chip, the
 * approval dialog and the knowledge admissions agree on who is here. The
 * service answers it (GET /api/auth/session) from the assertion Google
 * Identity-Aware Proxy signed; there is no other way in and no local mode.
 */

export interface SessionInfo {
  signedIn: boolean;
  sso: boolean;
  mode: "sso";
  /** Which way a signed-in person came in: Identity-Aware Proxy (Google), or Microsoft Entra directly (`oidc`). */
  via: "iap" | "oidc";
  /** The person's Saros user id, when the service names it. */
  userId?: string | null;
  /** Whether a sign-out button means anything (behind IAP it needs IAP's own sign-out address). */
  canSignOut?: boolean;
  sub: string;
  name: string;
  email: string;
  initials: string;
  roles: string[];
  appRoles: string[];
  /** The identity provider's group claims (absent from an older console's answer): roles for a gate's approvers, as the backend reads them. */
  groups?: string[];
  permissions: Permission[];
  /** Record actions held everywhere that open pages (`audit.read`); absent from an older backend, read as none. */
  reads?: Permission[];
  /** Actions held only at some scopes: action -> the scope labels it is held at (absent from an older backend's answer, read as none). */
  scopedPermissions?: Record<string, string[]>;
  /** The answer did not carry the person's roles, so `appRoles` is empty: said as such, never as "no role". */
  rolesUnread?: boolean;
  disabled: boolean;
  accessExpiresAt: string | null;
  expiresAt: string | null;
  reauth?: boolean;
  /** The origin machines reach the service at, outside the console's sign-in (the backend's PUBLIC_API_URL); null when the deployment names none. Absent from an older backend's answer, which is read as none. */
  machineOrigin?: string | null;
  /** The appearance setting (accent hues), when the service answers it with the session; absent from an older backend's answer, which then needs GET /api/ui. */
  accent?: boolean;
  /**
   * The deployment's one sentence on how its sign-in path ends a leaver's access (contracts/16 §11.17, REQ-047): what the
   * users page shows, read here instead of a second request. `loadSession` always sets it: null when the service sends
   * none (an older backend) or a blank one, never "".
   */
  signInCutoff?: string | null;
  /**
   * For a signed-in person with no role who is not held out: the console roles that exist and who can give access now
   * (names only). Null or absent otherwise, and from an older backend.
   */
  accessHelp?: { roles: { name: string; may: string[] }[]; admins: string[]; second_person?: boolean } | null;
}

/**
 * Why the session could not be read, when it could not: the status and the
 * platform's own reason. The platform answers 503 with an `error` when it
 * cannot read its sign-in keys, and 401 with a `reason` when the sign-in it
 * was handed does not verify. Never shown as "not signed in".
 */
export interface SessionFailure {
  status: number;
  reason: string;
}

/** What every component reads: the person, why they could not be read, and whether the read has finished. */
interface Snapshot {
  session: SessionInfo | null;
  failure: SessionFailure | null;
  loaded: boolean;
  /** The person is on their way out (signing out, or to sign in again): nothing of the console is drawn any more. */
  left?: boolean;
}

/** On the server, and during hydration, nothing is read yet: every component first renders what the server rendered. */
const UNREAD: Snapshot = { session: null, failure: null, loaded: false };

const LEFT: Snapshot = { ...UNREAD, left: true };

let snapshot: Snapshot = UNREAD;
let inflight: Promise<SessionInfo | null> | null = null;
const listeners = new Set<() => void>();

function publish(next: Snapshot): void {
  snapshot = next;
  listeners.forEach((l) => l());
}

/** Where a person an administrator has held out is sent: the page that says so in a plain sentence. */
const HELD_OUT = "/no-access?reason=disabled";

/**
 * To the sign-in page, with the page the person is on kept whole (path, query and hash). A full navigation, so nothing of the
 * console stays in the window; what was read about the person is dropped at once, so the frame goes too. Once per page load:
 * several reads refused together send the person once.
 */
let leaving = false;

/** Take the console off the window, then go. The navigation waits for that render, so a page that asks before it is left (unsaved work) is gone and cannot hold it up. */
function leave(go: () => void): void {
  leaving = true;
  forgetPerson();
  publish(LEFT);
  window.setTimeout(() => {
    // Again, after the page has come down: a form taken off the window may have kept its draft once more.
    forgetPerson();
    go();
  }, 0);
}

export function goToSignIn(ended: boolean): void {
  if (leaving || typeof window === "undefined") return;
  leave(() => window.location.assign(signInPage(whereNow(window.location), ended ? "expired" : null)));
}

/** An administrator has ended this person's access: the page goes at once, and the one that says so takes its place. */
function leaveHeldOut(): void {
  if (leaving || window.location.pathname.startsWith("/no-access")) return;
  leave(() => window.location.replace(HELD_OUT));
}

/* ── The other tabs ── */

/** Tabs of this console in this browser tell each other when the person leaves. Same origin only, by the browser's own rule. */
const CHANNEL = "saros-session";
type TabMessage = "signed-out" | "check";

/** Tell every other open tab. "signed-out": leave now. "check": ask the service again, now. */
export function tellOtherTabs(message: TabMessage): void {
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage(message);
  channel.close();
}

/**
 * How often an open page asks whether its session still stands: while it is looked at, and while its tab is hidden (a hidden
 * one also asks the moment it is shown). One small read of a millisecond or two: 12 a minute for the tab in view.
 */
export const WATCH_MS = 5_000;
export const WATCH_HIDDEN_MS = 60_000;
/** A page nobody could confirm for this long is taken down: until then a short outage of the service costs nobody their page. */
export const UNCONFIRMED_MS = 5 * 60_000;
/** A question nobody answers is given up after this long, so the next one is really asked. */
const ANSWER_MS = 10_000;

/** This page's own clock: unlike Date, setting the computer's clock never moves it. */
const now = () => performance.now();

/** How long the service has been asked without an answer. Counted question by question, so hours asleep are not an outage. */
let unansweredMs = 0;
let askedAt = 0;
let rechecking: Promise<void> | null = null;

/**
 * Ask the service again who is here, for a page already open. Nobody any more: to sign in. Held out: to the page that says
 * so. Another person (signed in from another tab): the page is loaded again as theirs. The same person: what they may do is
 * brought up to date. Each of them without waiting for a click.
 */
export function recheckSession(): Promise<void> {
  if (leaving || !snapshot.session) return Promise.resolve();
  if (rechecking) return rechecking;
  const sinceLast = now() - askedAt;
  askedAt = now();
  rechecking = (async () => {
    try {
      const r = await request("/api/auth/session", { cache: "no-store", signal: AbortSignal.timeout(ANSWER_MS) });
      const j = (await r.json().catch(() => null)) as (Partial<SessionInfo> & { reason?: string; error?: string }) | null;
      const held = snapshot.session;
      if (leaving || !held) return;
      if (r.status === 401 && j && !j.signedIn) {
        tellOtherTabs("check");
        if (j.reauth) return goToSignIn(true);
        forgetPerson();
        publish({ session: null, loaded: true, failure: { status: 401, reason: j.reason || j.error || "the platform says nobody is signed in" } });
        return;
      }
      if (!r.ok || !j?.signedIn || !Array.isArray(j.permissions)) return unconfirmed(r.status, sinceLast);
      unansweredMs = 0;
      if (j.disabled) {
        tellOtherTabs("check");
        return leaveHeldOut();
      }
      if (j.sub !== held.sub) {
        return leave(() => window.location.reload());
      }
      const fresh = { ...j, ...(Array.isArray(j.appRoles) ? {} : { appRoles: [], rolesUnread: true }), signInCutoff: held.signInCutoff } as SessionInfo;
      if (JSON.stringify(fresh) !== JSON.stringify(held)) publish({ session: fresh, loaded: true, failure: null });
    } catch {
      unconfirmed(0, sinceLast);
    }
  })().finally(() => {
    rechecking = null;
  });
  return rechecking;
}

function unconfirmed(status: number, sinceLast: number): void {
  unansweredMs += Math.min(sinceLast, WATCH_HIDDEN_MS);
  if (unansweredMs < UNCONFIRMED_MS) return;
  publish({ session: null, loaded: true, failure: { status, reason: "the platform has not said who is signed in for 5 minutes" } });
}

/**
 * Keep watching the session while the console's frame is open (components/shell/app-shell.tsx): on a light timer, when the
 * tab is looked at again, and when another tab says the person left. Answers how to stop.
 */
export function watchSession(): () => void {
  unansweredMs = 0;
  askedAt = now();
  const due = () => now() - askedAt >= (document.visibilityState === "hidden" ? WATCH_HIDDEN_MS : WATCH_MS) - 50;
  const timer = window.setInterval(() => {
    if (due()) void recheckSession();
  }, WATCH_MS);
  // Focus and visibility arrive together: one question, and none within a second of the last.
  const looked = () => {
    if (document.visibilityState !== "hidden" && now() - askedAt > 1_000) void recheckSession();
  };
  document.addEventListener("visibilitychange", looked);
  window.addEventListener("focus", looked);
  const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(CHANNEL);
  if (channel)
    channel.onmessage = (e: MessageEvent<TabMessage>) => {
      if (e.data === "signed-out") leaveSignedOut();
      else if (e.data === "check") void recheckSession();
    };
  return () => {
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", looked);
    window.removeEventListener("focus", looked);
    channel?.close();
  };
}

/** Another tab signed out: this one leaves too, saying so, its page kept for the next sign-in. */
function leaveSignedOut(): void {
  if (leaving) return;
  leave(() => window.location.assign(signInPage(whereNow(window.location), "signed-out")));
}

/** Read who is signed in (once per page load unless `force`), shared by every caller; every subscribed component re-renders when it lands. */
export async function loadSession(force = false): Promise<SessionInfo | null> {
  if (snapshot.loaded && snapshot.session && !force) return snapshot.session;
  if (!inflight) {
    inflight = request("/api/auth/session", { cache: "no-store" })
      .then(async (r) => {
        const j = (await r.json().catch(() => null)) as (Partial<SessionInfo> & { error?: string; reason?: string; code?: string }) | null;
        if (j && !j.signedIn && j.reauth && typeof window !== "undefined") {
          goToSignIn(j.code === "session_ended" || snapshot.session !== null);
          return null;
        }
        if (!r.ok || !j) {
          publish({ session: null, loaded: true, failure: { status: r.status, reason: (j && (j.error || j.reason)) || `the platform answered ${r.status} with no reason` } });
          return null;
        }
        if (!j.signedIn) {
          publish({ session: null, loaded: true, failure: { status: r.status, reason: j.reason || j.error || "the platform says nobody is signed in" } });
          return null;
        }
        // Without the list of rights no right is assumed, and nobody is told they have none.
        if (!Array.isArray(j.permissions)) {
          publish({ session: null, loaded: true, failure: { status: r.status, reason: "the service did not say what you may do" } });
          return null;
        }
        const session = { ...j, ...(Array.isArray(j.appRoles) ? {} : { appRoles: [], rolesUnread: true }), signInCutoff: typeof j.signInCutoff === "string" && j.signInCutoff.trim() ? j.signInCutoff : null } as SessionInfo;
        // Held out by an administrator: signed in, with no roles. They are sent to the page that says so.
        if (j.disabled && typeof window !== "undefined" && !window.location.pathname.startsWith("/no-access")) {
          leaveHeldOut();
          return session;
        }
        claimTab(session.sub || session.email);
        publish({ session, loaded: true, failure: null });
        return session;
      })
      .catch((e) => {
        publish({ session: snapshot.session, loaded: true, failure: { status: 0, reason: `the platform did not answer GET /api/auth/session (${(e as Error).message})` } });
        return snapshot.session;
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

/**
 * Whether the service lets this person read what asks for `identity`: the action itself, everywhere or somewhere, or `audit.read`, which
 * reads the same (`permit` in the service). Asked before a page reads such an address by itself: a refused read goes on the audit trail,
 * and ten of them raise an alert.
 */
export const readsIdentity = (s: SessionInfo | null): boolean =>
  holds(s, "identity") || holds(s, "audit.read") || Boolean(s?.scopedPermissions?.identity?.length || s?.scopedPermissions?.["audit.read"]?.length);

/** Whether this person holds an action everywhere. */
export const holds = (s: SessionInfo | null, p: Permission): boolean => Boolean(s && (s.permissions.includes(p) || s.reads?.includes(p)));

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

/**
 * The signed-in person, as every component sees them. `loaded` is false on the server and on the client's hydrating
 * render (React reads the server snapshot then), so a permission-gated control hydrates exactly as the server drew it
 * and turns on in the next render: it never looks usable while React holds it disabled. A component mounted later (a
 * client-side navigation) reads the session already in hand on its first render.
 */
export function useSession(): { session: SessionInfo | null; loaded: boolean; failure: SessionFailure | null; left: boolean; can: (p: Permission) => boolean; signOut: () => Promise<void> } {
  const { session, loaded, failure, left = false } = useSyncExternalStore(subscribe, () => snapshot, () => UNREAD);
  useEffect(() => {
    void loadSession();
  }, []);
  return {
    session,
    loaded,
    failure,
    left,
    can: (p) => holds(session, p),
    signOut: async () => {
      const r = await request("/api/auth/logout", { method: "POST" });
      if (!r.ok) {
        // Nothing ended: the person must not walk away believing it did.
        window.dispatchEvent(new CustomEvent("af:denied", { detail: "You are still signed in: Saros did not answer. Try again." }));
        return;
      }
      const j = (await r.json().catch(() => ({}))) as { redirect?: string };
      tellOtherTabs("signed-out");
      leave(() => void (window.location.href = j.redirect || "/"));
    },
  };
}

/**
 * The origin machines reach the service at, as the session answers it (lib/site.ts says why it is not the console's):
 * `undefined` until the session is read, null when the deployment names none.
 *
 * Also `undefined` on a component's first render, as on the server: a part of a page that hydrates after the session
 * was read elsewhere must first render what the server rendered, or React discards the server's HTML.
 */
/** Nothing to subscribe to: with useSyncExternalStore, a value that is false on the server and true once hydrated. */
const noSubscription = () => () => {};

export function useMachineOrigin(): string | null | undefined {
  const { session } = useSession();
  const mounted = useSyncExternalStore(noSubscription, () => true, () => false);
  return mounted && session ? (session.machineOrigin ?? null) : undefined;
}

/** The name a client-side action should sign with. `fallback` until the session loads. */
export function signerName(s: SessionInfo | null, fallback: string): string {
  return s ? s.name || s.email || fallback : fallback;
}
