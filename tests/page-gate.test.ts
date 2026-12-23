import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NoAccess, SignInScreen } from "@/components/sign-in";
import { config, proxy } from "@/proxy";
import { checkSession, GATE_HEADER, questionHeaders, SESSION_HEADER, unpackSession } from "@/lib/session-check";
import { consolePath } from "@/lib/safe-link";
import { nextPage, plainlyLocal, refTime, signInDoor, signInPage, signInRef, signInState, SIGN_IN_STATES, whereNow } from "@/lib/sign-in";
import { noAccessCopy, signInCopy } from "@/lib/sign-in-copy";

/**
 * The server-side gate in front of every page (proxy.ts, lib/session-check.ts): a visitor the service does not know gets the
 * sign-in page and nothing of the console, in no form. The service here is a real HTTP server whose session door answers what
 * each test sets; the browser's half is tests/signin/flash.mjs, against a production build.
 */

const ORIGIN = "https://console.saros.test";
const saved = { PUBLIC_ORIGIN: process.env.PUBLIC_ORIGIN, BACKEND_ORIGIN: process.env.BACKEND_ORIGIN };
const ME = {
  signedIn: true, sso: true, mode: "sso", via: "oidc", canSignOut: true, sub: "user:1", name: "Åda Reviewer", email: "ada@abb.test", initials: "ÅR",
  roles: ["auditor"], appRoles: ["auditor"], groups: ["5b0c2f3e-8d41-4a7e-b6c9-1f2e3d4c5b6a"], permissions: ["view"], reads: ["audit.read"], scopedPermissions: {}, disabled: false,
  expiresAt: "2026-12-23T10:00:00Z", accent: true, accessHelp: null,
};
type Door = (req: IncomingMessage, res: ServerResponse) => void;
const json = (status: number, body: unknown): Door => (_req, res) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};
const NOBODY = json(401, { signedIn: false, sso: true, reauth: true, code: "not_signed_in", reason: "not signed in" });
const ENDED = json(401, { signedIn: false, sso: true, reauth: true, code: "session_ended", reason: "the console session has ended or expired" });
const NO_ASSERTION = json(401, { signedIn: false, sso: true, reason: "no assertion" });

let door: Door = NOBODY;
let asked: { url: string; method: string; headers: IncomingMessage["headers"] }[] = [];
let server: Server;
let origin = "";
let logged: ReturnType<typeof vi.spyOn>;
beforeAll(async () => {
  server = createServer((req, res) => {
    asked.push({ url: String(req.url), method: String(req.method), headers: req.headers });
    door(req, res);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});
beforeEach(() => {
  process.env.PUBLIC_ORIGIN = ORIGIN;
  process.env.BACKEND_ORIGIN = origin;
  door = NOBODY;
  asked = [];
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  logged.mockRestore();
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

const DOCUMENT = { accept: "text/html,application/xhtml+xml,*/*;q=0.8", "sec-fetch-dest": "document", "sec-fetch-mode": "navigate" };
const PAYLOAD = { accept: "*/*", "sec-fetch-dest": "empty", "sec-fetch-mode": "cors" };
const ask = (path: string, headers: Record<string, string> = DOCUMENT, method = "GET") => proxy(new NextRequest(`http://console.internal:3201${path}`, { method, headers }));
const to = (r: Response) => r.headers.get("location");
const passed = (r: Response) => r.headers.get("x-middleware-next") === "1";
/** A request header the proxy hands on to the page being drawn. */
const told = (r: Response, name: string) => r.headers.get(`x-middleware-request-${name}`);

describe("a visitor nobody knows", () => {
  it("is sent to the sign-in page, from any page, and nothing is drawn", async () => {
    for (const path of ["/overview", "/runs", "/iam/sign-in", "/no-such-page", "/Overview", "/%6Cogin", "/login/x", "/answer", "/workloads/logo.png"]) {
      const r = await ask(path);
      expect(r.status, path).toBe(307);
      expect(to(r), path).toMatch(new RegExp(`^${ORIGIN}/login(\\?next=|$)`));
      expect(r.headers.get("cache-control"), path).toBe("no-store");
      expect(passed(r), path).toBe(false);
      expect(await r.text(), path).toBe("");
    }
    expect(to(await ask("/overview"))).toBe(`${ORIGIN}/login`);
  });

  it("keeps the whole address, query included, and not the marker Next's router adds", async () => {
    const r = await ask("/approvals?view=decided&q=a%26b%20c&_rsc=1x2y");
    const next = new URL(to(r)!).searchParams.get("next")!;
    expect(next).toBe("/approvals?view=decided&q=a%26b+c");
    expect(new URL(next, ORIGIN).searchParams.get("q")).toBe("a&b c");
    expect(new URL(to(await ask("/approvals?view=decided&q=a%26b%20c"))!).searchParams.get("next")).toBe("/approvals?view=decided&q=a%26b%20c");
  });

  it("gets no payload for a client-side navigation or a prefetch: a bare 401, so the router loads the address as a document", async () => {
    for (const h of [PAYLOAD, { ...PAYLOAD, rsc: "1" }, { ...PAYLOAD, rsc: "1", "next-router-prefetch": "1", purpose: "prefetch" }]) {
      const r = await ask("/runs?_rsc=abc", h);
      expect(r.status).toBe(401);
      expect(to(r)).toBeNull();
      expect(await r.text()).toBe("");
    }
    // A client that sends no Sec-Fetch headers is redirected; what it follows to is the sign-in page.
    expect(to(await ask("/runs", { accept: "*/*", rsc: "1" }))).toBe(`${ORIGIN}/login?next=%2Fruns`);
  });

  it("a session that ended says so; a cookie's presence alone is never a session, nor an ended one", async () => {
    door = ENDED;
    expect(to(await ask("/runs", { ...DOCUMENT, cookie: "saros_session=dead" }))).toBe(`${ORIGIN}/login?state=expired&next=%2Fruns`);
    door = NOBODY;
    expect(to(await ask("/runs", { ...DOCUMENT, cookie: "saros_session=made-up" }))).toBe(`${ORIGIN}/login?next=%2Fruns`);
  });

  it("any method is gated; a write is followed by a GET", async () => {
    expect((await ask("/runs", DOCUMENT, "HEAD")).status).toBe(307);
    expect((await ask("/runs", { ...DOCUMENT, "content-length": "12", "content-type": "text/plain" }, "POST")).status).toBe(303);
    expect(asked.every((a) => a.method === "GET" && a.headers["content-length"] === undefined && a.headers["content-type"] === undefined)).toBe(true);
  });

  it("the headers proxy.ts writes for the layout cannot be brought by the visitor", async () => {
    const forged = { ...DOCUMENT, [GATE_HEADER]: "in", [SESSION_HEADER]: encodeURIComponent(JSON.stringify(ME)) };
    expect(to(await ask("/overview", forged))).toBe(`${ORIGIN}/login`);
    const front = await ask("/login", forged);
    expect(told(front, GATE_HEADER)).toBe("front");
    expect(told(front, SESSION_HEADER)).toBeNull();
    expect(front.headers.get("x-middleware-override-headers")).not.toContain(SESSION_HEADER);
    // A public file's address, which proxy.ts otherwise leaves alone, comes here when it carries the header.
    expect(told(await ask("/fonts/none", forged), GATE_HEADER)).toBe("open");
    expect(config.matcher).toContainEqual({ source: "/:path*", has: [{ type: "header", key: GATE_HEADER }] });
  });
});

describe("a person the service knows", () => {
  it("gets the page after one question asked as them, and the frame is told who they are", async () => {
    door = json(200, ME);
    const r = await ask("/approvals?view=decided", { ...DOCUMENT, cookie: "saros_session=live", "x-goog-iap-jwt-assertion": "signed", "x-forwarded-for": "10.1.1.1", authorization: "Bearer afk_x" });
    expect(passed(r)).toBe(true);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ url: "/api/auth/session", headers: { cookie: "saros_session=live", "x-goog-iap-jwt-assertion": "signed", "x-forwarded-for": "10.1.1.1" } });
    expect(asked[0]!.headers.authorization).toBeUndefined();
    expect(told(r, GATE_HEADER)).toBe("in");
    const seed = unpackSession(told(r, SESSION_HEADER));
    expect(seed).toMatchObject({ name: "Åda Reviewer", permissions: ["view"], reads: ["audit.read"], appRoles: ["auditor"], accent: true });
    expect(seed).not.toHaveProperty("groups");
    // What opens the audit log and the identity pages for an auditor must reach the frame's first drawing too.
    door = json(200, { ...ME, reads: ["audit.read"] });
    expect(unpackSession(told(await ask("/audit-log"), SESSION_HEADER))).toMatchObject({ reads: ["audit.read"] });
  });

  it("with no role still gets their page (the frame draws the no-access screen, with who to ask)", async () => {
    door = json(200, { ...ME, permissions: [], appRoles: [], accessHelp: { roles: [{ name: "auditor", may: ["See"] }], admins: ["Admin One"] } });
    const r = await ask("/runs");
    expect(passed(r)).toBe(true);
    expect(unpackSession(told(r, SESSION_HEADER))).toMatchObject({ permissions: [], accessHelp: { admins: ["Admin One"] } });
  });

  it("held out by an administrator: the page that says so, which is open, so there is no circle", async () => {
    door = json(200, { ...ME, disabled: true, permissions: [], appRoles: [] });
    expect(to(await ask("/runs"))).toBe(`${ORIGIN}/no-access?reason=disabled`);
    expect(passed(await ask("/no-access?reason=disabled"))).toBe(true);
  });
});

describe("the service cannot say who is asking", () => {
  const failed = async (r: Response) => {
    expect(r.status).toBe(503);
    expect(to(r)).toBeNull();
    expect(passed(r)).toBe(false);
    expect(r.headers.get("cache-control")).toBe("no-store");
    const at = new URL(r.headers.get("x-middleware-rewrite")!);
    expect(at.pathname).toBe("/login");
    expect(told(r, GATE_HEADER)).toBe("failed");
    return at.searchParams.get("next");
  };

  it("down, a 5xx, a body that is not a session, or a 200 that does not say signed in: the error page at the same address, 503, logged", async () => {
    for (const d of [json(500, { error: "boom" }), json(503, { error: "the keys could not be read" }), json(200, { hello: 1 }), json(200, { signedIn: "yes" }), json(401, { error: "a proxy's own" }), json(403, {}),
      ((_q, res) => { res.writeHead(200, { "content-type": "text/html" }); res.end("<html>"); }) as Door, ((_q, res) => res.destroy()) as Door]) {
      door = d;
      expect(await failed(await ask("/runs?state=failed"))).toBe("/runs?state=failed");
    }
    expect(logged).toHaveBeenCalledTimes(8);
    expect(JSON.parse(String(logged.mock.calls[0]![0]))).toMatchObject({ event: "session check failed", page: "/runs", why: "the service answered 500: boom" });
    process.env.BACKEND_ORIGIN = "http://127.0.0.1:9";
    await failed(await ask("/overview"));
  });

  it("a payload fetch gets a bare 503", async () => {
    door = json(500, {});
    const r = await ask("/runs", PAYLOAD);
    expect(r.status).toBe(503);
    expect(await r.text()).toBe("");
  });

  it("slow: waits its bounded time and no longer, whether the headers or the body never come", async () => {
    for (const d of [(() => {}) as Door, ((_q, res) => { res.writeHead(200, { "content-type": "application/json" }); res.write("{"); }) as Door]) {
      door = d;
      const t = performance.now();
      const c = await checkSession(origin, ORIGIN, new Headers(), 120);
      expect(c).toEqual({ kind: "failed", why: "no answer within 120 ms" });
      expect(performance.now() - t).toBeLessThan(600);
    }
    door = (_q, res) => void setTimeout(() => json(200, ME)(_q, res), 60);
    expect((await checkSession(origin, ORIGIN, new Headers(), 1000)).kind).toBe("in");
  });
});

describe("behind Identity-Aware Proxy", () => {
  it("a missing or refused assertion ends on /no-access, never on a sign-in this console cannot start", async () => {
    door = NO_ASSERTION;
    expect(to(await ask("/runs?x=1"))).toBe(`${ORIGIN}/no-access?reason=iap-missing&next=%2Fruns%3Fx%3D1`);
    expect(to(await ask("/runs", { ...DOCUMENT, "x-goog-iap-jwt-assertion": "bad" }))).toBe(`${ORIGIN}/no-access?reason=iap-invalid&next=%2Fruns`);
    const before = asked.length;
    expect(passed(await ask("/no-access?reason=iap-missing"))).toBe(true);
    expect(asked).toHaveLength(before);
  });
  it("sent on from the wrong address to the right one, the person goes on to their page; a bad assertion there ends on its own page", async () => {
    door = NO_ASSERTION;
    const h = { ...DOCUMENT, "x-goog-iap-jwt-assertion": "x" };
    expect(to(await ask("/no-access?reason=iap-missing&next=%2Fruns%3Fx%3D1", h))).toBe(`${ORIGIN}/runs?x=1`);
    expect(to(await ask("/runs?x=1", h))).toContain("reason=iap-invalid");
    expect(passed(await ask("/no-access?reason=iap-invalid", h))).toBe(true);
    expect(to(await ask("/no-access?reason=iap-missing&next=%2F%2Fevil.example", h))).toBe(`${ORIGIN}/overview`);
  });
  it("a good assertion passes", async () => {
    door = json(200, { ...ME, via: "iap", canSignOut: false });
    expect(passed(await ask("/runs", { ...DOCUMENT, "x-goog-iap-jwt-assertion": "good" }))).toBe(true);
  });
});

describe("pages open to anyone", () => {
  it("are drawn without asking the service, even when it is down", async () => {
    process.env.BACKEND_ORIGIN = "http://127.0.0.1:9";
    for (const [path, gate] of [["/", "open"], ["/login", "front"], ["/login?next=/runs", "front"], ["/no-access", "front"], ["/sso/denied?app=x", "open"], ["/answer/abc.def", "open"]] as const) {
      const r = await ask(path);
      expect(passed(r), path).toBe(true);
      expect(told(r, GATE_HEADER), path).toBe(gate);
    }
    expect(asked).toHaveLength(0);
    expect(logged).not.toHaveBeenCalled();
  });
});

describe("after signing out", () => {
  const OUT = { ...DOCUMENT, cookie: "saros_signed_out=1" };
  it("the registered address ('/') and the sign-in page say so once, and the marker is dropped", async () => {
    for (const path of ["/", "/login"]) {
      const r = await ask(path, OUT);
      expect(to(r), path).toBe(`${ORIGIN}/login?state=signed-out`);
      expect(r.headers.get("set-cookie"), path).toMatch(/saros_signed_out=;.*(Max-Age=0|Expires=Thu, 01 Jan 1970)/);
    }
    expect(passed(await ask("/login?state=signed-out"))).toBe(true);
    // Another tab sent here by the sign-out leaves the marker for the tab that is still on its way back to "/".
    const other = await ask("/login?state=signed-out&next=%2Fruns", OUT);
    expect(passed(other)).toBe(true);
    expect(other.headers.get("set-cookie")).toBeNull();
    const prefetch = await ask("/control?_rsc=x", { ...PAYLOAD, cookie: "saros_signed_out=1" });
    expect(prefetch.status).toBe(401);
    expect(prefetch.headers.get("set-cookie")).toBeNull();
    expect(to(await ask("/runs", OUT))).toBe(`${ORIGIN}/login?state=signed-out&next=%2Fruns`);
  });
  it("the marker is worth nothing to anyone signed in, and opens nothing", async () => {
    door = json(200, ME);
    expect(passed(await ask("/runs", OUT))).toBe(true);
    expect(passed(await ask("/", PAYLOAD))).toBe(true);
  });
});

describe("the sign-in doors, for a browser", () => {
  it("the service gone: the sign-in page, with the address kept; an API client keeps the JSON", async () => {
    process.env.BACKEND_ORIGIN = "http://127.0.0.1:9";
    const r = await ask("/api/auth/login?next=%2Fruns%3Fa%3D1");
    expect(r.status).toBe(303);
    expect(to(r)).toBe(`${ORIGIN}/login?state=check-failed&next=%2Fruns%3Fa%3D1`);
    expect(to(await ask("/api/auth/callback?code=c&state=s"))).toBe(`${ORIGIN}/login?state=check-failed`);
    const api = await ask("/api/auth/login", { accept: "*/*" });
    expect(api.status).toBe(502);
    expect(((await api.json()) as { error: string }).error).toContain("did not answer");
  });
  it("a crash is the same; the service's own redirects, and an administrator's test of a draft, pass as they are", async () => {
    door = json(500, { error: "x" });
    expect(to(await ask("/api/auth/login"))).toBe(`${ORIGIN}/login?state=check-failed`);
    expect((await ask("/api/auth/login?test=1")).status).toBe(500);
    door = (_q, res) => { res.writeHead(502, { "content-type": "application/json", "x-saros-sign-in-test": "1" }); res.end("{}"); };
    expect((await ask("/api/auth/callback?code=c")).status).toBe(502);
    door = (_q, res) => { res.writeHead(303, { location: "/login?state=idp-unreachable&next=%2Fruns" }); res.end(); };
    expect(to(await ask("/api/auth/login?next=%2Fruns"))).toBe(`${ORIGIN}/login?state=idp-unreachable&next=%2Fruns`);
  });
});

describe("where a person goes on to", () => {
  const EVIL = ["//evil.example", "/\\evil.example", "\\\\evil.example", "/\t/evil.example", "/\n/evil.example", "/.//evil.example", "/x/..//evil.example", "https://evil.example", "https:evil.example", "javascript:alert(1)", "data:text/html,x",
    " //evil.example", "//console.saros.test@evil.example", "evil.example", "", "/%2e//evil.example", null, undefined, 7, ["/runs"], `/${"a".repeat(5000)}`];
  it("never another site, raw or encoded, in the page's own links", () => {
    for (const raw of EVIL) {
      expect(nextPage(raw), String(raw)).toBe("/overview");
      expect(signInDoor(raw), String(raw)).toBe("/api/auth/login?next=%2Foverview");
    }
    // Encoded slashes stay a path of this console.
    for (const raw of ["/%2F%2Fevil.example", "/%5Cevil.example", "/%09/evil.example"]) {
      expect(new URL(nextPage(raw), ORIGIN).origin, raw).toBe(ORIGIN);
      expect(nextPage(raw).startsWith("//"), raw).toBe(false);
    }
    expect(consolePath("/.//evil.example")).toBeNull();
  });
  it("the one list the service is tested on too: judged as a browser resolves it", () => {
    const { local, elsewhere } = JSON.parse(readFileSync(join(__dirname, "fixtures/next-addresses.json"), "utf8")) as Record<string, string[]>;
    for (const raw of local) {
      expect(plainlyLocal(raw), raw).toBe(true);
      expect(new URL(raw, ORIGIN).origin, raw).toBe(ORIGIN);
    }
    for (const raw of elsewhere) {
      expect(plainlyLocal(raw), JSON.stringify(raw)).toBe(false);
      expect(nextPage(raw), JSON.stringify(raw)).toBe("/overview");
    }
  });
  it("whatever address the service redirects to, a relative one stays on this site once Next writes it relative again", async () => {
    for (const raw of ["/.//evil.example", "/x/..//evil.example", "/%2e//evil.example", "/runs/..//evil.example/a?b=1"]) {
      door = (_q, res) => { res.writeHead(302, { location: raw }); res.end(); };
      const at = new URL(to(await ask("/api/auth/callback?code=c&state=s"))!);
      expect(at.origin, raw).toBe(ORIGIN);
      expect(at.pathname.startsWith("//"), raw).toBe(false);
    }
    door = (_q, res) => { res.writeHead(302, { location: "https://login.example.test//authorize" }); res.end(); };
    expect(to(await ask("/api/auth/login"))).toBe("https://login.example.test//authorize");
  });
  it("never a circle, nor an /api address but the single sign-on doors", () => {
    for (const raw of ["/login", "/login?next=/login", "/login#x", "/no-access?reason=disabled", "/", "/api/auth/logout", "/api/auth/login?next=/runs", "/api/sso/../auth/login"]) expect(nextPage(raw), raw).toBe("/overview");
    expect(nextPage("/api/sso/authorize?client_id=a&state=b")).toBe("/api/sso/authorize?client_id=a&state=b");
  });
  it("whole: path, query and hash", () => {
    const at = { pathname: "/approvals", search: "?view=decided&q=a%26b", hash: "#row-3" };
    expect(nextPage(whereNow(at))).toBe("/approvals?view=decided&q=a%26b#row-3");
    expect(new URL(signInPage(whereNow(at), "expired"), ORIGIN).searchParams.get("next")).toBe("/approvals?view=decided&q=a%26b#row-3");
    expect(new URL(signInDoor(whereNow(at)), ORIGIN).searchParams.get("next")).toBe("/approvals?view=decided&q=a%26b#row-3");
  });
});

describe("what the sign-in page says", () => {
  it("only fixed states are taken from the address", () => {
    expect(signInState("expired")).toBe("expired");
    for (const raw of ["<b>x</b>", "constructor", "", undefined, ["expired"]]) expect(signInState(raw)).toBeNull();
    expect(noAccessCopy("__proto__").title).toBe("Access denied");
  });
  it("a reference to quote is read only as the service wrote it", () => {
    expect(signInRef("K7Q2-M9XD.1798000260")).toEqual({ reference: "K7Q2-M9XD", at: 1798000260 });
    for (const raw of [undefined, "", "K7Q2-M9XD", "<b>-xxxx.1798000260", "AADSTS50105.1798000260", "K7Q2-M9XD.1798000260x"]) expect(signInRef(raw)).toBeNull();
  });
  it("its time is said in the reader's zone, named, and is the same moment as the log's UTC", () => {
    expect(refTime(1798000260, "UTC")).toBe("23 December 2026, 04:31 UTC");
    expect(refTime(1798000260, "Asia/Kolkata")).toBe("23 December 2026, 10:01 IST");
    expect(refTime(1798000260, "Asia/Calcutta")).toBe("23 December 2026, 10:01 IST");
    expect(refTime(1798000260, "Asia/Colombo")).toBe("23 December 2026, 10:01 GMT+5:30"); // the same offset, not India
    expect(refTime(1798000260, "Europe/Zurich")).toBe("23 December 2026, 05:31 CET");
    expect(refTime(1798000260, "America/New_York")).toBe("22 December 2026, 23:31 EST");
    expect(refTime(1782000000, "Europe/Zurich")).toMatch(/ CEST$/);
    expect(refTime(1797984000, "UTC")).toBe("23 December 2026, 00:00 UTC");
  });
  it("access ended: the one action is Sign out, and signing in again is not offered; other refusals keep theirs", () => {
    const ended = renderToStaticMarkup(createElement(NoAccess, { reason: "disabled" }));
    expect(ended).toMatch(/<button[^>]*data-v="primary"[^>]*>Sign out<\/button>/);
    expect(ended).not.toContain("/api/auth/login");
    expect(ended).not.toContain("Sign in again");
    const role = renderToStaticMarkup(createElement(NoAccess, { reason: "unassigned" }));
    expect(role).toContain("Sign in again");
    expect(role).not.toContain("Sign out");
  });
  it("a failed sign-in shows the reference and, before the page's script runs, the time in UTC; the eclipse is silent", () => {
    const html = renderToStaticMarkup(createElement(SignInScreen, { state: "failed", next: "/runs", reference: { reference: "K7Q2-M9XD", at: 1798000260 } }));
    expect(html).toContain("K7Q2-M9XD");
    expect(html).toContain("23 December 2026, 04:31 UTC");
    expect(html).toContain('dateTime="2026-12-23T04:31:00.000Z"');
    expect(html).toMatch(/<div aria-hidden="true" data-eclipse=""/);
    expect(html).not.toMatch(/<animate|animation/);
  });
  it("every state says what happened and what to do, in one short line each, naming no identity provider", () => {
    for (const s of [null, ...SIGN_IN_STATES]) {
      const c = signInCopy(s);
      expect(c.title.length).toBeLessThan(45);
      expect(c.line.length).toBeLessThan(110);
      expect(c.action).toBeTruthy();
      expect(`${c.title} ${c.line} ${c.action}`).not.toMatch(/Microsoft|Entra|Google|—/);
    }
  });
});

describe("the question itself", () => {
  it("carries who is asking and nothing of the page request's body or encoding", () => {
    const h = questionHeaders(new Headers({ cookie: "a=1", "content-length": "9", "content-type": "x", "accept-encoding": "br", range: "bytes=0-1", "if-none-match": "x", "x-request-id": "r1", authorization: "Bearer x" }));
    expect(Object.fromEntries(h)).toEqual({ accept: "application/json", cookie: "a=1", "x-request-id": "r1" });
  });
});
