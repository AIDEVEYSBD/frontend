/**
 * How long ago the person last touched the console, told to the service on every request, so an open page that refreshes itself
 * does not count as somebody being there (the service's idle limit, identity/session_limits.py). While nobody is there, the page
 * also asks once a minute whether the session still holds: when it does not, the answer sends the browser to the sign-in page
 * (client.ts `guardedFetch`), so nothing stays readable on an unattended screen.
 */
export const IDLE_HEADER = "x-saros-idle";
/** From this long without a touch the page checks in by itself. */
export const AWAY_MS = 60_000;
/** A cheap read behind the sign-in gate (not `/api/auth/*`, which the guard leaves to the shell) that anyone signed in may make: one that needs a role would record a refusal a minute. */
export const CHECK_PATH = "/api/connect/mine";

const TOUCHES = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"] as const;

/** `fetch` with the idle seconds added to requests to the console's own API; anything else is passed on untouched. */
export function idleFetch(orig: typeof fetch, idleMs: () => number, origin: string): typeof fetch {
  return (input, init) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, origin);
    if (url.origin !== origin || !url.pathname.startsWith("/api/")) return orig(input, init);
    const headers = new Headers(init?.headers ?? (typeof input === "object" && "headers" in input ? input.headers : undefined));
    headers.set(IDLE_HEADER, String(Math.max(0, Math.floor(idleMs() / 1000))));
    return orig(input, { ...init, headers });
  };
}

let installed = false;

/** Once per page load, in the browser only. */
export function installIdle(): void {
  if (installed || typeof window === "undefined" || typeof document === "undefined" || !window.location?.origin) return;
  installed = true;
  let last = Date.now();
  const touch = () => {
    last = Date.now();
  };
  for (const t of TOUCHES) window.addEventListener(t, touch, { passive: true, capture: true });
  const idle = () => Date.now() - last;
  window.fetch = idleFetch(window.fetch.bind(window), idle, window.location.origin);
  window.setInterval(() => {
    // Read `window.fetch` when it is due: the shell wraps it later with what sends an ended session to the sign-in page.
    if (idle() >= AWAY_MS) void window.fetch(CHECK_PATH, { cache: "no-store" }).catch(() => undefined);
  }, AWAY_MS);
}
