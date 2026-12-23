import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * The frame (components/shell/app-shell.tsx) drawn for a given session and address. next/navigation and the session
 * are stubbed; the approvals badge's read is recorded, never sent. Items: W-shell-05, 30, 31, 32, 33, 37, 59, 61, 63, 65.
 */

const nav = vi.hoisted(() => ({ pathname: "/overview", search: "" }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(nav.search),
  useRouter: () => ({ prefetch: () => {}, push: () => {} }),
}));

type Session = { session: unknown; loaded: boolean; failure: unknown };
const who = vi.hoisted(() => ({ now: { session: null, loaded: false, failure: null } as Session }));
vi.mock("@/lib/use-session", () => ({
  useSession: () => ({
    ...who.now,
    can: (p: string) => Boolean((who.now.session as { permissions?: string[] } | null)?.permissions?.includes(p)),
    signOut: async () => {},
  }),
}));

const reads = vi.hoisted(() => ({ calls: [] as { path: string | null; opts: unknown }[], answer: null as unknown }));
vi.mock("@/components/shell/resource", async (orig) => {
  const real = (await orig()) as Record<string, unknown>;
  return {
    ...real,
    useResource: (path: string | null, read: (b: unknown) => unknown, opts: unknown) => {
      reads.calls.push({ path, opts });
      const a = reads.answer as { status: string; data?: unknown; error?: unknown } | null;
      if (!path || !a) return { status: "loading", data: undefined, error: null, refreshing: false, reload: () => {} };
      return { refreshing: false, reload: () => {}, error: null, ...a, data: a.status === "ready" ? read(a.data) : undefined };
    },
  };
});

/** What the service answers about the person's teams (GET /api/connect/mine), as TeamHome draws it: on one, or on none. */
const team = vi.hoisted(() => ({ on: false }));
vi.mock("@/components/connect/home", () => ({ TeamHome: ({ fallback }: { fallback: unknown }) => (team.on ? "THE TEAM'S CONNECT PAGE" : fallback) }));

const { AppShell, BADGE_POLL_MS, BadgeNote, noteKeys, readCount, useAccent } = await import("@/components/shell/app-shell");
const { errorFor } = await import("@/lib/api/shell");

const person = (permissions: string[], extra: Record<string, unknown> = {}) => ({
  signedIn: true, sso: true, mode: "sso", via: "iap", sub: "s1", name: "Ada Reviewer", email: "ada@abb.test", initials: "AR",
  roles: [], appRoles: permissions.length ? ["platform_admin"] : [], permissions, disabled: false, accessExpiresAt: null, expiresAt: null, ...extra,
});

function draw(path: string, search = "") {
  nav.pathname = path;
  nav.search = search;
  return renderToStaticMarkup(createElement(AppShell, null, createElement("div", { "data-page": "child" }, "PAGE BODY")));
}

beforeEach(() => {
  reads.calls = [];
  reads.answer = null;
  team.on = false;
});

describe("the frame before and without a role (W-shell-32, W-shell-63)", () => {
  it("mounts no page until the session is read", () => {
    who.now = { session: null, loaded: false, failure: null };
    const html = draw("/overview");
    expect(html).not.toContain("PAGE BODY");
    expect(html).toContain("Opening Saros");
  });

  const FRAME = /<aside|<nav|<header|data-sidebar|Apps and agents|Identity and access|PAGE BODY/;
  const drawFor = (seed: unknown, extra: object = {}) => {
    nav.pathname = "/overview";
    nav.search = "";
    return renderToStaticMarkup(createElement(AppShell, { seed, ...extra } as never, createElement("div", null, "PAGE BODY")));
  };

  it("draws no frame and no menu until somebody is confirmed, when the check fails, or once the person is leaving", () => {
    who.now = { session: null, loaded: false, failure: null };
    expect(draw("/overview")).not.toMatch(FRAME);
    who.now = { session: null, loaded: true, failure: { status: 503, reason: "down" } };
    const failed = drawFor(person(["view"]));
    expect(failed).not.toMatch(FRAME);
    expect(failed).toContain("Saros could not open this page");
    who.now = { session: person(["view"]), loaded: true, failure: null, left: true } as never;
    expect(drawFor(person(["view"]))).not.toMatch(FRAME);
  });

  it("the person the service confirmed for this request gets their own menu at once, and no page until the browser has read the session", () => {
    who.now = { session: null, loaded: false, failure: null };
    const html = drawFor(person(["view"]));
    expect(html).toContain('data-sidebar="full"');
    expect(html).toContain("Ada Reviewer");
    expect(html).toContain("Reading who you are");
    expect(html).not.toContain("PAGE BODY");
    const admin = drawFor(person(["view", "configure", "iam", "identity", "approve"]));
    expect(html.match(/<a /g)!.length).toBeLessThanOrEqual(admin.match(/<a /g)!.length);
  });

  it("the sign-in page standing in for a page is drawn without the frame, whatever the address", () => {
    who.now = { session: null, loaded: false, failure: null };
    expect(drawFor(null, { bare: true })).toBe("<div>PAGE BODY</div>");
  });

  it("a person with no role: no page, the no-access screen, no breadcrumb, no tabs, no launcher, and the badge is never asked", () => {
    who.now = { session: person([]), loaded: true, failure: null };
    const html = draw("/configuration", "tab=connections");
    expect(html).not.toContain("PAGE BODY");
    expect(html.match(/You&#x27;re signed in, but you don&#x27;t have access to Saros yet/g)).toHaveLength(1);
    // Without the roles and admins from the session, a sentence stands in for the lists: nothing is named from a fixed list.
    expect(html).not.toContain("The roles you can ask for");
    expect(html).not.toContain('aria-label="Breadcrumb"');
    expect(html).not.toMatch(/aria-label="[^"]* pages"/);
    expect(html).not.toContain("needs the");
    expect(reads.calls.every((c) => c.path === null)).toBe(true);
  });

  it("a person with no role reads the roles that exist and who can give access, from the session, never a fixed list", () => {
    who.now = { session: person([], { accessHelp: { roles: [{ name: "case_reviewer", may: ["See cases"] }], admins: ["Admin One", "Admin Two"] } }), loaded: true, failure: null };
    const html = draw("/overview");
    expect(html).toContain("The roles you can ask for");
    expect(html).toContain("Case reviewer");
    expect(html).toContain("May: See cases");
    expect(html).toContain("Admin One, Admin Two");
    expect(html).not.toContain("platform admin and the auditor");
  });

  it("a person with no role who is on an app's team sees that app's page and nothing of the console; one whose access was ended does not", () => {
    team.on = true;
    who.now = { session: person([]), loaded: true, failure: null };
    for (const path of ["/connect/alpha-agent", "/runs", "/overview"]) expect(draw(path), path).toBe("THE TEAM&#x27;S CONNECT PAGE");
    who.now = { session: person([], { disabled: true }), loaded: true, failure: null };
    expect(draw("/connect/alpha-agent")).not.toContain("CONNECT PAGE");
    who.now = { session: person(["view"]), loaded: true, failure: null };
    expect(draw("/overview")).toContain("PAGE BODY");
  });

  it("a person with a role sees the page", () => {
    who.now = { session: person(["view", "approve"]), loaded: true, failure: null };
    expect(draw("/overview")).toContain("PAGE BODY");
  });
});

describe("a person who may only read identity (an auditor)", () => {
  it("sees Apps in the menu and the page itself, by the session's `reads`; without them, neither", () => {
    const auditor = (reads?: string[]) => ({ session: person(["view"], { appRoles: ["auditor"], reads }), loaded: true, failure: null });
    who.now = auditor(["audit.read"]);
    const html = draw("/access/apps");
    expect(html).toContain("PAGE BODY");
    expect(html).toContain('href="/access/apps"');
    who.now = auditor();
    const without = draw("/access/apps");
    expect(without).not.toContain("PAGE BODY");
    expect(without).not.toContain('href="/access/apps"');
  });
});

describe("the breadcrumb on first paint (W-shell-33)", () => {
  it("a ?tab= page is placed by its query in the first render", () => {
    who.now = { session: person(["view", "configure", "approve"]), loaded: true, failure: null };
    const html = draw("/configuration", "tab=sources");
    const crumb = html.slice(html.indexOf('aria-label="Breadcrumb"'), html.indexOf("</nav>", html.indexOf('aria-label="Breadcrumb"')));
    expect(crumb).toContain("Tools");
    expect(crumb).toContain("Sources and peers");
    expect(crumb).not.toContain("Models");
  });

  // Server-and-client agreement is tests/hydration.test.tsx: the frame and Configuration drawn under the server's
  // conditions and under a browser's (window, storage, a later clock) give the same markup.
});

describe("the approvals badge (W-shell-30, 31, 37, 61)", () => {
  it("counts can_answer only; an answer without it is the 'no number' failure, never total", () => {
    expect(readCount({ can_answer: 3, total: 9 })).toBe(3);
    expect(readCount({ total: 9 })).toBeNull();
    who.now = { session: person(["view", "approve"]), loaded: true, failure: null };
    reads.answer = { status: "ready", data: { total: 9 } };
    const html = draw("/overview");
    expect(html).toContain("Approvals count not read: The approvals count answer had no can_answer number in it.");
    expect(html).not.toContain("9 waiting for you");
  });

  it("is asked every 10 s, at app scope, for a person who may answer", () => {
    expect(BADGE_POLL_MS).toBe(10_000);
    who.now = { session: person(["view", "approve"]), loaded: true, failure: null };
    draw("/overview");
    expect(reads.calls.find((c) => c.path === "/api/inbox/counts")?.opts).toEqual({ scope: "app", pollMs: 10_000 });
  });

  it("names the count, or the failure's sentence, in the link's accessible text", () => {
    who.now = { session: person(["view", "approve"]), loaded: true, failure: null };
    reads.answer = { status: "ready", data: { can_answer: 3 } };
    expect(draw("/overview")).toContain("3 waiting for you");
    reads.answer = { status: "error", error: errorFor("GET", "/api/inbox/counts", 500, "", { error: "the inbox could not be read" }) };
    const html = draw("/overview");
    expect(html).toContain("Approvals count not read: the inbox could not be read");
  });

  it("a failed badge shows its sentence visibly on focus or hover, and Escape hides it", () => {
    who.now = { session: person(["view", "approve"]), loaded: true, failure: null };
    reads.answer = { status: "error", error: errorFor("GET", "/api/inbox/counts", 500, "", { error: "the inbox could not be read" }) };
    const html = draw("/overview");
    expect(html).toMatch(/<span aria-hidden="true" data-badge-note=""[^>]*group-focus-visible:block[^>]*>the inbox could not be read<\/span>/);
    expect(renderToStaticMarkup(createElement(BadgeNote, { text: "x" }))).toContain("group-data-[note-hidden]:!hidden");
    const attrs: Record<string, string> = {};
    const target = { setAttribute: (n: string, v: string) => void (attrs[n] = v) };
    noteKeys({ key: "Tab", currentTarget: target });
    expect(attrs).toEqual({});
    noteKeys({ key: "Escape", currentTarget: target });
    expect(attrs).toEqual({ "data-note-hidden": "" });
  });
});

describe("the frame's own code (W-shell-59, W-shell-65)", () => {
  const source = readFileSync(join(__dirname, "../components/shell/app-shell.tsx"), "utf8");
  it("the sidebar's focus ring names a solid outline", () => {
    const ring = /const SIDE_RING = "([^"]+)"/.exec(source)?.[1] ?? "";
    expect(ring).toContain("focus-visible:outline-solid");
    expect(source).toMatch(/const SIDE_FOCUS = `\$\{SIDE_RING\} focus-visible:outline-offset-2`/);
    expect(source).toMatch(/const SIDE_FOCUS_INSET = `\$\{SIDE_RING\} focus-visible:-outline-offset-2`/);
    expect(ring.replace("outline-none focus-visible:", "")).not.toMatch(/(^|\s)outline-none(\s|$)/);
  });

  it("polls through useResource only: no timer or visibility listener of its own", () => {
    expect(source).not.toMatch(/setInterval|visibilitychange/);
  });
});

/* ── The accent: no GET /api/ui once the session carries it (W-shell-05) ── */

const g = globalThis as unknown as Record<string, unknown>;
let root: Root | null = null;
describe("the appearance read", () => {
  const html = { dataset: {} as Record<string, string> };
  beforeEach(() => {
    g.IS_REACT_ACT_ENVIRONMENT = true;
    g.document = { nodeType: 9, documentElement: html, addEventListener() {}, removeEventListener() {} };
    g.window = globalThis;
    g.HTMLIFrameElement = class {};
    g.localStorage = { setItem() {}, getItem: () => null };
  });
  afterEach(() => {
    if (root) act(() => root!.unmount());
    root = null;
    vi.unstubAllGlobals();
    for (const k of ["document", "window", "HTMLIFrameElement", "localStorage"]) delete g[k];
  });

  function mountAccent(ready: boolean, accent: boolean | undefined) {
    function Probe() {
      useAccent(ready, accent);
      return null;
    }
    const el = { nodeType: 1, nodeName: "DIV", tagName: "DIV", ownerDocument: g.document, addEventListener() {}, removeEventListener() {} };
    root = createRoot(el as unknown as HTMLElement);
    act(() => root!.render(createElement(Probe)));
  }

  it("the session's accent is applied and GET /api/ui is never sent", async () => {
    const fetched: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (u: string) => (fetched.push(u), new Response("{}"))));
    mountAccent(true, true);
    await act(async () => {});
    expect(fetched).toEqual([]);
    expect(html.dataset.accent).toBe("on");
  });

  it("a page rendered with the accent read on the server: GET /api/ui is never sent from the browser (W-shell-05)", async () => {
    const fetched: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (u: string) => (fetched.push(u), new Response("{}"))));
    html.dataset = { accent: "on", accentKnown: "server" };
    mountAccent(true, undefined);
    await act(async () => {});
    expect(fetched).toEqual([]);
    expect(html.dataset.accent).toBe("on");
    html.dataset = {};
  });

  it("without it, GET /api/ui is read once", async () => {
    const fetched: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (u: string) => (fetched.push(u), new Response('{"accent":false}', { headers: { "content-type": "application/json" } }))));
    mountAccent(true, undefined);
    await act(async () => {});
    expect(fetched).toEqual(["/api/ui"]);
    expect(html.dataset.accent).toBe("off");
  });
});
