/**
 * Pages that stand alone, without the console's chrome (header, navigation,
 * the Ask drawer): the landing page, sign-in and its refusal, the
 * external answer page (`/answer/{token}`), where an outside participant
 * answers one gate with a signed link and nothing else, and the page a
 * use-case app's sign-in lands on when Saros refuses entry (`/sso/denied`),
 * which is shown to a person who may hold no role in the console.
 *
 * This decides layout only. Who may read or change anything is the
 * service's decision on every /api request (proxy.ts forwards them all).
 */
export const OPEN_PAGES = ["/", "/login", "/no-access", "/sso/denied"];
export const OPEN_PREFIXES = ["/answer/", "/_next/", "/logos/", "/media/", "/fonts/", "/images/", "/.well-known/", "/favicon.ico", "/icon.svg"];

/** Whether a page path (never an API path) stands alone, without the chrome. */
export function isOpenPage(pathname: string): boolean {
  if (pathname.startsWith("/api/")) return false;
  return OPEN_PAGES.includes(pathname) || OPEN_PREFIXES.some((p) => pathname.startsWith(p));
}
