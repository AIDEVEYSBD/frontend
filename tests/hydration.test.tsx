import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToString } from "react-dom/server";

/**
 * W-shell-43, W-shell-33, W-shell-42 (verify-1 D5): React hydrates a page by drawing it again in the browser and
 * comparing with the server's HTML. A first render that reads the browser (window, location, storage) or the clock
 * draws something else there, and the page throws "Hydration failed". Here the frame and every Configuration tab
 * are drawn twice for one fixed session and address: once as the server draws them (no window, no document), once
 * with a browser's globals present and holding other values (a saved fold, a dock left open, a hash, a later
 * clock). The two must be identical. The first render of a hydrating client takes the server snapshot of every
 * external store, as `renderToString` does, so what can differ is exactly what this varies. The real browser pass
 * (Chromium and WebKit, production build, console errors watched) is in reports/w2-shell.md, fix round 1.
 */

const nav = vi.hoisted(() => ({ pathname: "/configuration", search: "" }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(nav.search),
  useRouter: () => ({ prefetch: () => {}, push: () => {}, replace: () => {} }),
}));
const SESSION = {
  signedIn: true, sso: true, mode: "sso", via: "iap", sub: "s1", name: "Ada Reviewer", email: "ada@abb.test", initials: "AR",
  roles: [], appRoles: ["auditor"], permissions: ["view"], disabled: false, accessExpiresAt: null, expiresAt: null,
};
vi.mock("@/lib/use-session", async (orig) => ({
  ...((await orig()) as object),
  useSession: () => ({ session: SESSION, loaded: true, failure: null, can: (p: string) => SESSION.permissions.includes(p), signOut: async () => {} }),
  useMachineOrigin: () => undefined,
}));

const g = globalThis as unknown as Record<string, unknown>;
const BROWSER = ["window", "document", "location", "localStorage", "sessionStorage", "matchMedia", "navigator"] as const;
const saved: Record<string, PropertyDescriptor | undefined> = {};

/** A browser's globals, holding values a server never has: folds saved, the dock left open, a hash, a wide window. */
function asBrowser(hash: string) {
  const store = (v: Record<string, string>) => ({ getItem: (k: string) => v[k] ?? null, setItem() {}, removeItem() {} });
  const html = { dataset: { accent: "on", accentKnown: "server" }, getAttribute: (n: string) => (n === "data-public-origin" ? "https://console.saros.test" : null), setAttribute() {}, removeAttribute() {} };
  const values: Record<string, unknown> = {
    window: globalThis,
    document: { documentElement: html, visibilityState: "visible", addEventListener() {}, removeEventListener() {}, getElementById: () => null },
    location: { pathname: nav.pathname, search: `?${nav.search}`, hash, origin: "https://console.saros.test", href: `https://console.saros.test${nav.pathname}?${nav.search}${hash}` },
    localStorage: store({ "af.config.folds": JSON.stringify({ models: true, registry: true, peers: true, controls: true }), "saros.ask.dock": "open", "af.ui.accent": "on" }),
    sessionStorage: store({ "saros.ask.size": "expanded" }),
    matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
    navigator: { userAgent: "test", onLine: true },
  };
  for (const k of BROWSER) {
    saved[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    Object.defineProperty(globalThis, k, { value: values[k], configurable: true, writable: true });
  }
  vi.useFakeTimers({ now: new Date("2027-03-01T12:00:00Z"), toFake: ["Date"] });
}
function asServer() {
  for (const k of BROWSER) {
    if (saved[k]) Object.defineProperty(globalThis, k, saved[k]!);
    else delete g[k];
  }
  vi.useRealTimers();
}
afterEach(asServer);

/**
 * The shell and Configuration module graphs, imported once before the tests (W3-shell-05). Importing them is a transform
 * of a few hundred modules: on a loaded machine (runall runs tsc and the backend lanes beside vitest) it took longer than
 * one test's 5 s, so the import gets its own stated budget and each test times only its renders.
 */
const IMPORT_BUDGET_MS = 120_000;
let AppShell: typeof import("@/components/shell/app-shell").AppShell;
let Configuration: typeof import("@/components/configuration").Configuration;
beforeAll(async () => {
  ({ AppShell } = await import("@/components/shell/app-shell"));
  ({ Configuration } = await import("@/components/configuration"));
}, IMPORT_BUDGET_MS);

async function draw(search: string): Promise<string> {
  nav.search = search;
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  return renderToString(createElement(AppShell, null, createElement(Configuration)));
}

describe("the server's markup and a browser's first render agree (W-shell-43)", () => {
  for (const search of ["", "tab=providers", "tab=models", "tab=tools", "tab=connections", "tab=sources", "tab=access", "tab=deployment"]) {
    it(`/configuration${search ? `?${search}` : ""}`, async () => {
      asServer();
      const server = await draw(search);
      asBrowser(search ? "" : "#peers");
      const browser = await draw(search);
      expect(browser).toBe(server);
      expect(server.length).toBeGreaterThan(500);
    });
  }
});
