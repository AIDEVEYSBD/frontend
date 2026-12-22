"use client";

import { request } from "./api/shell";
import { useEffect, useSyncExternalStore } from "react";
import type { Permission } from "@/lib/permissions";
import { signInPage, whereNow } from "@/lib/sign-in";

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
  /** Actions held only at some scopes: action -> the scope labels it is held at (absent from an older backend's answer, read as none). */
  scopedPermissions?: Record<string, string[]>;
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
  accessHelp?: { roles: { name: string; may: string[] }[]; admins: string[] } | null;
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
export function goToSignIn(ended: boolean): void {
  if (leaving || typeof window === "undefined") return;
  leaving = true;
  publish(LEFT);
  window.location.assign(signInPage(whereNow(window.location), ended ? "expired" : null));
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
        const session = { ...j, signInCutoff: typeof j.signInCutoff === "string" && j.signInCutoff.trim() ? j.signInCutoff : null } as SessionInfo;
        publish({ session, loaded: true, failure: null });
        // Held out by an administrator: signed in, with no roles. They are sent to the page that says so.
        if (j.disabled && typeof window !== "undefined" && !window.location.pathname.startsWith("/no-access")) {
          window.location.replace(HELD_OUT);
        }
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
    can: (p) => (session ? session.permissions.includes(p) : false),
    signOut: async () => {
      const r = await request("/api/auth/logout", { method: "POST" });
      const j = (await r.json().catch(() => ({}))) as { redirect?: string };
      publish(LEFT);
      window.location.href = j.redirect || "/";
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
