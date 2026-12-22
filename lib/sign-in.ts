import { consolePath } from "./safe-link";

/**
 * The addresses of signing in, built in one place for the server's gate (proxy.ts), the sign-in page and the browser's own
 * code (lib/use-session.ts, the shell). Pure, no React and no server imports.
 *
 *   /login?state=<why>&next=<where to go on>     the sign-in page
 *   /api/auth/login?next=<where to go on>        the service's sign-in door, which starts the sign-in
 */

export const SIGN_IN_PAGE = "/login";

/** Why the sign-in page is shown, when it is not simply the way in. The service sends the same words (api/routes/session.py). */
export const SIGN_IN_STATES = ["expired", "signed-out", "denied", "idp-unreachable", "check-failed", "failed", "stale"] as const;
export type SignInState = (typeof SIGN_IN_STATES)[number];

export function signInState(raw: unknown): SignInState | null {
  return SIGN_IN_STATES.find((s) => s === raw) ?? null;
}

/** An Entra error code, or null: the only thing said by the identity provider that the page repeats. */
export function signInCode(raw: unknown): string | null {
  return typeof raw === "string" && /^AADSTS\d{4,8}$/.test(raw) ? raw : null;
}

/** Where a person goes when no page was asked for. */
export const HOME = "/overview";
const LONGEST_NEXT = 4096;

/**
 * The page to go on to after signing in: a page of this console, as `consolePath` resolves it (path, query and hash), or
 * HOME. Never another site, never the sign-in pages themselves (a circle), never an /api address except the single sign-on
 * doors, which send a person on to the application they came from.
 */
export function nextPage(raw: unknown): string {
  if (typeof raw !== "string" || raw.length > LONGEST_NEXT) return HOME;
  const path = consolePath(raw);
  if (!path) return HOME;
  const at = path.split(/[?#]/, 1)[0]!;
  if (at === "/" || at === SIGN_IN_PAGE || at === "/no-access") return HOME;
  if (at.startsWith("/api/") && !at.startsWith("/api/sso/")) return HOME;
  return path;
}

/** The sign-in page's address. */
export function signInPage(next: unknown, state: SignInState | null = null): string {
  const q = new URLSearchParams();
  if (state) q.set("state", state);
  const to = nextPage(next);
  if (to !== HOME) q.set("next", to);
  const query = q.toString();
  return query ? `${SIGN_IN_PAGE}?${query}` : SIGN_IN_PAGE;
}

/** The service's sign-in door. `another`: the identity provider asks which account to use. */
export function signInDoor(next: unknown, another = false): string {
  return `/api/auth/login?next=${encodeURIComponent(nextPage(next))}${another ? "&prompt=select_account" : ""}`;
}

/** The page the browser is on, whole: path, query and hash. */
export function whereNow(at: { pathname: string; search: string; hash: string }): string {
  return `${at.pathname}${at.search}${at.hash}`;
}
