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

/** Set by the service with a sign-in that failed: the reference it wrote to its log, and when (api/routes/session.py). */
export const SIGN_IN_REF_COOKIE = "saros_sign_in_ref";
/** `at`: seconds since 1970, the moment the service logged it (its log says it in UTC). */
export interface SignInRef { reference: string; at: number }

/** The reference to quote and when it was made, or null. */
export function signInRef(raw: string | undefined): SignInRef | null {
  const m = /^([2-9A-Z]{4}-[2-9A-Z]{4})\.(\d{10})$/.exec(raw ?? "");
  return m ? { reference: m[1]!, at: Number(m[2]) } : null;
}

/** Zones with one common short name that browsers often give only an offset for. Named by the zone, never by the offset:
 * Sri Lanka shares India's offset and is not IST. */
const COMMON_ZONE: Record<string, string> = { "Asia/Kolkata": "IST", "Asia/Calcutta": "IST", "Asia/Tokyo": "JST", "Asia/Seoul": "KST", "Asia/Hong_Kong": "HKT", "Asia/Singapore": "SGT" };

/** A time zone's short name: the common one above, else what the browser knows (British English has the European ones,
 * American English the American), else the offset it gives ("GMT+5:30"). */
function shortZone(when: Date, timeZone: string): string {
  if (timeZone === "UTC") return "UTC";
  if (Object.hasOwn(COMMON_ZONE, timeZone)) return COMMON_ZONE[timeZone]!;
  const names = ["en-GB", "en-US"].map((l) => new Intl.DateTimeFormat(l, { timeZone, timeZoneName: "short" }).formatToParts(when).find((p) => p.type === "timeZoneName")?.value ?? "");
  return names.find((n) => n && !/^GMT[+-]/.test(n)) ?? names[0]!;
}

/** A moment in a time zone, with the zone named: "23 December 2026, 05:31 CET". */
export function refTime(at: number, timeZone: string): string {
  const when = new Date(at * 1000);
  const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone }).format(when);
  const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(when);
  return `${day}, ${time} ${shortZone(when, timeZone)}`;
}

/** Where a person goes when no page was asked for. */
export const HOME = "/overview";
const LONGEST_NEXT = 4096;

/**
 * Whether an address is plainly a path of this site, judged as a browser reads it and not only by its first letters: it
 * starts with one slash; it holds no backslash, space or control character (a browser turns or drops them); its path has no
 * doubled slash and no dot segment, plain or encoded (`/.//host`, `/x/..//host` and `/%2e//host` all resolve to `//host`),
 * and does not begin with an encoded slash or backslash. The service applies the same rule (identity/oidc.py `local_next`);
 * both are tested on one list, tests/fixtures/next-addresses.json.
 */
export function plainlyLocal(raw: string): boolean {
  if (!raw.startsWith("/") || /[\\\u0000-\u0020\u007f-\u00a0]/.test(raw)) return false;
  const path = raw.split(/[?#]/, 1)[0]!;
  if (path.includes("//") || /^\/%(2f|5c)/i.test(path)) return false;
  return !path.split("/").some((part) => /^(\.|%2e){1,2}$/i.test(part));
}

/**
 * The page to go on to after signing in: a page of this console, as `consolePath` resolves it (path, query and hash), or
 * HOME. Never another site, never the sign-in pages themselves (a circle), never an /api address except the single sign-on
 * doors, which send a person on to the application they came from.
 */
export function nextPage(raw: unknown): string {
  if (typeof raw !== "string" || raw.length > LONGEST_NEXT) return HOME;
  const path = plainlyLocal(raw) ? consolePath(raw) : null;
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
