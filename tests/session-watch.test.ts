import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { guardedFetch } from "@/lib/api/client";

/**
 * An open page leaves by itself when its session is over (lib/use-session.ts `watchSession`): signed out in another tab,
 * ended or revoked, held out, for a person who may only read as for anyone. Steps from the security check of 23-12:
 * a second tab, a reader's page with no poll of its own, a person held out while a page is open. The real browser's half is
 * tests/signin/tabs.mjs.
 */

const ME = { signedIn: true, sso: true, mode: "sso", via: "oidc", sub: "user:1", name: "Ada Reader", email: "a@x", initials: "AR", roles: ["auditor"], appRoles: ["auditor"], permissions: ["view"], scopedPermissions: {}, disabled: false, accessExpiresAt: null, expiresAt: null };
const GONE = { signedIn: false, sso: true, reauth: true, code: "not_signed_in", reason: "not signed in" };

class Tab {
  went: string[] = [];
  on: Record<string, ((e: unknown) => void)[]> = {};
  visibility = "visible";
  session!: typeof import("@/lib/use-session");
}
let answer: { status: number; body: unknown } | "down" = { status: 200, body: ME };
let asked = 0;

/** A page of the console: its own copy of the module, and a window that records where it goes. */
async function open(): Promise<Tab> {
  const tab = new Tab();
  const at = { pathname: "/runs", search: "?window=7d", hash: "#list", assign: (u: string) => tab.went.push(u), replace: (u: string) => tab.went.push(`replace ${u}`), reload: () => tab.went.push("reload"), set href(u: string) { tab.went.push(u); } };
  const listen = (n: string, f: (e: unknown) => void) => void (tab.on[n] ??= []).push(f);
  vi.stubGlobal("window", { location: at, setTimeout, setInterval, clearInterval, clearTimeout, addEventListener: listen, removeEventListener() {}, dispatchEvent: (e: Event) => tab.went.push(`event ${(e as CustomEvent).detail}`) });
  vi.stubGlobal("document", { get visibilityState() { return tab.visibility; }, addEventListener: listen, removeEventListener() {} });
  vi.resetModules();
  tab.session = await import("@/lib/use-session");
  await tab.session.loadSession();
  return tab;
}
/** Let the timers run to `ms` and every answer and message land. */
const pass = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  await vi.advanceTimersByTimeAsync(1);
};

beforeEach(() => {
  answer = { status: 200, body: ME };
  asked = 0;
  vi.useFakeTimers({ toFake: ["setTimeout", "setInterval", "clearInterval", "clearTimeout", "Date", "performance"] });
  vi.stubGlobal("CustomEvent", class { detail: unknown; constructor(_n: string, o: { detail: unknown }) { this.detail = o.detail; } });
  vi.stubGlobal("fetch", vi.fn(async (u: string) => {
    if (String(u).endsWith("/logout")) return answer === "down" ? new Response("{}", { status: 503 }) : new Response('{"redirect":"https://idp.test/logout"}');
    asked++;
    if (answer === "down") throw new TypeError("no route");
    return new Response(JSON.stringify(answer.body), { status: answer.status });
  }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a page left open", () => {
  it("a reader's page leaves within one turn of the timer once the session is over, its address kept whole", async () => {
    const tab = await open();
    const stop = tab.session.watchSession();
    await pass(tab.session.WATCH_MS);
    expect(tab.went).toEqual([]);
    expect(asked).toBe(2);
    answer = { status: 401, body: { ...GONE, code: "session_ended" } };
    await pass(tab.session.WATCH_MS);
    expect(tab.went).toEqual(["/login?state=expired&next=%2Fruns%3Fwindow%3D7d%23list"]);
    await pass(60_000);
    expect(tab.went).toHaveLength(1);
    stop();
  });

  it("asks at once when the tab is looked at again, and less often while it is hidden", async () => {
    const tab = await open();
    const stop = tab.session.watchSession();
    tab.visibility = "hidden";
    await pass(55_000);
    expect(asked).toBe(1);
    await pass(5_000);
    expect(asked).toBe(2);
    await pass(3_000);
    answer = { status: 401, body: GONE };
    tab.visibility = "visible";
    for (const f of tab.on.visibilitychange!) f({});
    for (const f of tab.on.focus!) f({});
    await pass(0);
    expect(asked).toBe(3);
    expect(tab.went).toHaveLength(1);
    stop();
  });

  it("held out: to the page that says so", async () => {
    const tab = await open();
    const stop = tab.session.watchSession();
    answer = { status: 200, body: { ...ME, disabled: true, permissions: [] } };
    await pass(tab.session.WATCH_MS);
    expect(tab.went).toEqual(["replace /no-access?reason=disabled"]);
    stop();
  });

  it("another person signed in from another tab: loaded again as theirs", async () => {
    const tab = await open();
    const stop = tab.session.watchSession();
    answer = { status: 200, body: { ...ME, sub: "user:2" } };
    await pass(tab.session.WATCH_MS);
    expect(tab.went).toEqual(["reload"]);
    stop();
  });

  it("a short outage costs nobody their page; five minutes unconfirmed takes it down, in place", async () => {
    const tab = await open();
    const stop = tab.session.watchSession();
    answer = "down";
    await pass(4 * 60_000);
    expect(tab.went).toEqual([]);
    expect(await tab.session.loadSession()).toMatchObject({ sub: "user:1" });
    await pass(90_000);
    answer = { status: 503, body: {} };
    expect(await tab.session.loadSession()).toBeNull();
    expect(tab.went).toEqual([]);
    stop();
  });
});

describe("a laptop, not an outage", () => {
  it("waking after hours with the network not back yet keeps the page, and it is confirmed on the next turn", async () => {
    const tab = await open();
    const stop = tab.session.watchSession();
    answer = "down"; // the last question before the lid closed already failed
    await pass(tab.session.WATCH_MS);
    vi.setSystemTime(Date.now() + 8 * 3600_000);
    for (const f of tab.on.focus!) f({});
    await pass(tab.session.WATCH_MS);
    expect(await tab.session.loadSession()).toMatchObject({ sub: "user:1" });
    answer = { status: 200, body: ME };
    await pass(tab.session.WATCH_MS);
    expect(tab.went).toEqual([]);
    stop();
  });

  it("the clock set back does not stop the watch", async () => {
    const tab = await open();
    const stop = tab.session.watchSession();
    vi.setSystemTime(Date.now() - 3600_000);
    answer = { status: 401, body: GONE };
    await pass(tab.session.WATCH_MS);
    expect(tab.went).toHaveLength(1);
    stop();
  });
});

describe("several tabs", () => {
  it("signed out in one: the others leave at once, without asking and without a click", async () => {
    const b = await open();
    const stopB = b.session.watchSession();
    const a = await open();
    const stopA = a.session.watchSession();
    const before = asked;
    // The hook's signOut, called as the button calls it.
    const { createElement } = await import("react");
    const { renderToString } = await import("react-dom/server");
    let signOut!: () => Promise<void>;
    renderToString(createElement(() => ((signOut = a.session.useSession().signOut), null)));
    await signOut();
    await pass(0);
    // The two pages share this test's one window, so both navigations are recorded together: A to the provider's sign-out, B here.
    const went = [...a.went, ...b.went];
    expect(went).toHaveLength(2);
    expect(went).toEqual(expect.arrayContaining(["https://idp.test/logout", "/login?state=signed-out&next=%2Fruns%3Fwindow%3D7d%23list"]));
    expect(asked).toBe(before);
    stopA();
    stopB();
  });

  it("a sign-out the service did not take says so, and nobody leaves", async () => {
    const tab = await open();
    const stop = tab.session.watchSession();
    const { createElement } = await import("react");
    const { renderToString } = await import("react-dom/server");
    let signOut!: () => Promise<void>;
    renderToString(createElement(() => ((signOut = tab.session.useSession().signOut), null)));
    answer = "down";
    await signOut();
    await pass(0);
    expect(tab.went).toEqual(["event You are still signed in: Saros did not answer. Try again."]);
    stop();
  });
});

describe("a refused call", () => {
  it("a 401 that asks for nothing, or a 403 saying the access was ended, has the session asked for; an ordinary refusal does not", async () => {
    const seen: string[] = [];
    const reply = { now: new Response() };
    const f = guardedFetch(async () => reply.now, { reauth: () => seen.push("reauth"), denied: () => {}, check: () => seen.push("check") }, "https://c.test");
    for (const [status, body, expected] of [[401, { error: "sign in", reason: "no assertion" }, ["check"]], [403, { error: "ended", ended: true }, ["check"]], [401, { reauth: true }, ["reauth"]], [403, { error: "needs approve" }, []]] as const) {
      seen.length = 0;
      reply.now = new Response(JSON.stringify(body), { status });
      await f("/api/inbox/counts");
      expect(seen).toEqual(expected);
    }
  });
});
