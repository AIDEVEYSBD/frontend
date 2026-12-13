import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { ControlHeader, PostureBody, QueuePanel, triggerQueueReader, type Posture } from "@/components/control";
import { GuardianHeader } from "@/components/guardian";
import { LockdownSwitch, postLockdown } from "@/components/operate";
import { FactChecks, factCountLine, factVerdict } from "@/components/control-ref";
import { fmtUsd } from "@/components/finops";
import { answer, buttonsOf, html, stubFetch, textOf } from "./harness";

// The typed client (openapi-fetch) takes the Request class when lib/api/client.ts loads, and node refuses a relative address
// without a page origin: resolve relative addresses against the harness's CONSOLE_ORIGIN before any import runs.
vi.hoisted(() => {
  const Base = globalThis.Request;
  globalThis.Request = class extends Base {
    constructor(input: RequestInfo | URL, init?: RequestInit) {
      super(typeof input === "string" && input.startsWith("/") ? new URL(input, "http://console.test") : input, init);
    }
  } as typeof Request;
});


/** The pages this team inherited: Control, Run limits, the control reference, Costs. */

const me = vi.hoisted(() => ({ permissions: ["view", "configure", "run"] as string[] }));
vi.mock("@/lib/use-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/use-session")>()),
  useSession: () => ({
    session: { appRoles: me.permissions.includes("configure") ? ["administrator"] : ["auditor"], permissions: me.permissions, roles: [], groups: [] },
    loaded: true,
    failure: null,
    can: (x: string) => me.permissions.includes(x),
    signOut: async () => {},
  }),
}));

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ replace: () => {}, push: () => {}, refresh: () => {} }), usePathname: () => "/policy" }));

afterEach(() => {
  vi.unstubAllGlobals();
  me.permissions = ["view", "configure", "run"];
});

const posture = (over: Partial<Posture>): Posture => ({
  agents: 0,
  grants: 0,
  byRisk: { read: 0, write: 0, risky: 0, destructive: 0 },
  sinks: 0,
  gatedSinks: 0,
  conditionalSinks: 0,
  ungated: [],
  unregistered: [],
  undeclared: [],
  basis: "",
  ...over,
});

describe("control room posture", () => {
  it("a recorded room answer with posture.agents: null renders \"unknown\" with \"native agents only\", never 0 and never green", () => {
    const out = html(createElement(PostureBody, { posture: posture({ agents: null, grants: null, byRisk: { read: null, write: null, risky: null, destructive: null }, sinks: null, gatedSinks: null, conditionalSinks: null }), onAgent: () => {} }));
    const text = textOf(out);
    expect(text).toContain("Workloads counted: unknown · native agents only");
    expect(text).toContain("Sinks behind a gate unknown");
    expect(text).not.toMatch(/\b0\b/);
    expect(out).not.toContain("text-ok");
  });

  it("a native-only posture whose native sinks are all gated still never reads green", () => {
    const out = html(createElement(PostureBody, { posture: posture({ agents: 2, native_only: true, sinks: 3, gatedSinks: 3 }), onAgent: () => {} }));
    expect(textOf(out)).toContain("Workloads counted: 2 agents · native agents only");
    expect(out).not.toContain("text-ok");
  });

  it("a recorded answer that counts attached agents and applications renders those counts", () => {
    const out = html(createElement(PostureBody, { posture: posture({ agents: 3, attached: 2, applications: 1, sinks: 4, gatedSinks: 4 }), onAgent: () => {} }));
    const text = textOf(out);
    expect(text).toContain("Workloads counted: 3 agents, 2 attached, 1 application");
    expect(text).not.toContain("native agents only");
    expect(text).toContain("Sinks behind a gate 4/4");
    expect(out).toContain("text-ok");
  });
});

describe("page headers", () => {
  it("both pages' headers render through shell's header with the titles \"Run limits\" and \"Control\", and exactly one <h1>", () => {
    const guardian = html(createElement(GuardianHeader, { view: { enabled: true } }));
    const control = html(createElement(ControlHeader, { meta: null, actions: null }));
    for (const [out, title] of [
      [guardian, "Run limits"],
      [control, "Control"],
    ] as const) {
      expect(out).toContain("data-page-header");
      expect(out.match(/<h1/g)).toHaveLength(1);
      expect(out).toMatch(new RegExp(`<h1[^>]*>${title}</h1>`));
    }
  });
});

describe("the control reference", () => {
  it("a fact with unused: true, holds: true renders \"not judged\", never a green \"holds\"", () => {
    const fact = { fact: "gate on write", holds: true, said: "a gate holds every write", unused: true };
    expect(factVerdict(fact)).toEqual({ word: "not judged", tone: "text-faint" });
    expect(factCountLine([fact])).toEqual({ line: "0 of 1 check hold · 1 not judged", tone: "text-faint" });
    const out = html(createElement(FactChecks, { facts: [fact] }));
    expect(textOf(out)).toContain("not judged · a gate holds every write");
    expect(out).not.toContain("text-ok");
    // A judged fact that holds is still green.
    expect(factCountLine([{ ...fact, unused: false }]).tone).toBe("text-ok");
  });
});

describe("costs", () => {
  it("fmtUsd(0.015) gives \"$0.015\"; values below one cent and between cents keep their precision; 0 stays \"$0.00\"", () => {
    expect(fmtUsd(0.015)).toBe("$0.015");
    expect(fmtUsd(0.0042)).toBe("$0.0042");
    expect(fmtUsd(1.2345)).toBe("$1.2345");
    expect(fmtUsd(12.5)).toBe("$12.50");
    expect(fmtUsd(3)).toBe("$3.00");
    expect(fmtUsd(0)).toBe("$0.00");
    expect(fmtUsd(1234.4)).toBe("$1,234");
  });
});

describe("openers for a person without the permission", () => {
  it("for a viewer the Lockdown opener renders disabled with \"Needs the 'configure' permission\"", () => {
    me.permissions = ["view"];
    const out = html(createElement(LockdownSwitch, { state: { on: false } as never, onChanged: () => {}, onNotice: () => {} }));
    expect(out).toContain('data-denied="configure"');
    expect(textOf(out.match(/title="([^"]*)"/)?.[1] ?? "")).toContain('Needs the "configure" permission');
    expect(out).toMatch(/role="switch"[^>]*disabled=""|disabled=""[^>]*role="switch"/);
    me.permissions = ["view", "configure"];
    const admin = html(createElement(LockdownSwitch, { state: { on: false } as never, onChanged: () => {}, onNotice: () => {} }));
    expect(admin).not.toContain("data-denied");
  });
});

describe("the trigger queue", () => {
  beforeEach(() => vi.useRealTimers());

  it("a 501 from /api/queue gives one not-available line and no further poll", async () => {
    const asked = stubFetch(() => answer(501, { error: "the trigger queue is not built" }));
    const read = triggerQueueReader();
    const first = await read();
    expect(first).toEqual({ state: "unavailable", door: "GET /api/queue answers 501" });
    expect(await read()).toEqual({ state: "skipped" });
    expect(await read()).toEqual({ state: "skipped" });
    expect(asked.map((a) => a.url)).toEqual(["/api/queue"]);
    const out = html(createElement(QueuePanel, { queue: null, error: "", unserved: "GET /api/queue answers 501", now: 0 }));
    expect(out.match(/data-unavailable/g)).toHaveLength(1);
    expect(textOf(out)).toBe("The trigger queue: not available on this service yet GET /api/queue answers 501");
  });

  // W3-security-ui-V1-04: the I2 service answers 501 for /api/queue (a contract not-built door, above). A service that does not
  // route it at all answers 404 "this service has no address" (its 404 handler, agentfactory/api/app.py), as once the native doors
  // are unmounted (I-05). That answer, a 405 "does not take GET" and a router's bare 404/405 are "not served" (RW-78): one
  // not-available line and no further poll.
  for (const [status, body, door] of [
    [404, { error: "this service has no address /api/queue" }, "GET /api/queue answers 404"],
    [405, { error: "/api/queue does not take GET" }, "GET /api/queue answers 405"],
    [404, { detail: "Not Found" }, "GET /api/queue answers 404"],
    [405, { detail: "Method Not Allowed" }, "GET /api/queue answers 405"],
  ] as const) {
    it(`a ${status} ${JSON.stringify(body)} from /api/queue is not served: one not-available line and no further poll`, async () => {
      const asked = stubFetch(() => answer(status, body));
      const read = triggerQueueReader();
      expect(await read()).toEqual({ state: "unavailable", door });
      expect(await read()).toEqual({ state: "skipped" });
      expect(asked.map((a) => a.url)).toEqual(["/api/queue"]);
    });
  }

  it("a 404 that names a missing record is a failure, asked again on the next refresh", async () => {
    const asked = stubFetch(() => answer(404, { error: "no queue q1" }));
    const read = triggerQueueReader();
    expect(await read()).toMatchObject({ state: "error", message: expect.stringMatching(/^no queue q1 \(404/) });
    await read();
    expect(asked).toHaveLength(2);
  });

  it("a plain failure is said with its door and asked again on the next refresh", async () => {
    const asked = stubFetch(() => answer(500, { error: "the queue table could not be read" }));
    const read = triggerQueueReader();
    // The service's sentence and its status, through lib/api/l2.ts readQueue (a browser's answer also names the address).
    expect(await read()).toMatchObject({ state: "error", message: expect.stringMatching(/^the queue table could not be read \(500/) });
    await read();
    expect(asked).toHaveLength(2);
  });
});

describe("the policy page opener", () => {
  it("for a viewer \"Propose a change\" renders disabled with \"Needs the 'configure' permission\"", async () => {
    const { PolicyView } = await import("@/components/policy");
    me.permissions = ["view"];
    const out = html(createElement(PolicyView));
    const opener = buttonsOf(out).filter((b) => b.text === "Propose a change");
    expect(opener).toHaveLength(1);
    expect(opener[0].off).toBe(true);
    expect(opener[0].reason).toContain('Needs the "configure" permission');
  });
});

describe("releasing the lockdown with a second person", () => {
  beforeEach(() => vi.useRealTimers());

  it("a lift that answers 202 {change, sent_for_approval} is sent for approval, never \"lifted\"", async () => {
    stubFetch(() => answer(202, { change: { id: "pc-77", state: "proposed", target: { kind: "release", id: "lockdown" } }, sent_for_approval: true }));
    const out = await postLockdown(false, "incident closed");
    expect(out.state).toBeNull();
    expect(out.sent).toMatchObject({ id: "pc-77", target: "release lockdown", state: "proposed" });
  });

  it("a lift that answers 200 is applied", async () => {
    stubFetch(() => answer(200, { on: false, reason: "incident closed", by: "admin", at: "2026-12-10T08:00:00Z", audit_id: 12 }));
    const out = await postLockdown(false, "incident closed");
    expect(out.sent).toBeNull();
    expect(out.state).toMatchObject({ on: false, audit_id: 12 });
  });
});

describe("a lockdown answer that states nothing (W-security-ui-V1-03)", () => {
  beforeEach(() => vi.useRealTimers());

  it("a 2xx with neither a change nor `on` is not read as the value asked: it fails, saying the state is not known", async () => {
    stubFetch(() => answer(200, { reason: "incident closed" }));
    await expect(postLockdown(false, "incident closed")).rejects.toThrow(/without the lockdown's state or a request/);
  });
});

describe("no control over an unserved door on /control (W3-security-ui-A-04, QS-19)", () => {
  it("no security-ui file names an address QS-19 lists as unserved (the scanner's own pattern, comment lines left out)", () => {
    const root = join(__dirname, "..", "..");
    const QS19 = new Set(["/api/authz/explain", "/api/queue", "/api/queue/jobs", "/api/registers", "/api/roster"]);
    const API = /["'`](\/api\/[A-Za-z0-9_./{}$\-]*)/g;
    const walk = (d: string): string[] => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : /\.tsx?$/.test(n) ? [join(d, n)] : []));
    const files = ["components/control.tsx", "components/run-limits.tsx", "components/guardian.tsx", "components/finops.tsx", "components/policy.tsx", "components/stop-form.tsx", "components/operate.tsx", "lib/api/security-ui.ts"]
      .map((f) => join(root, f))
      .concat(walk(join(root, "components", "security")));
    const hits: string[] = [];
    for (const f of files) {
      const code = readFileSync(f, "utf8").split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");
      for (const m of code.matchAll(API)) {
        const address = m[1].replace(/\$\{[^}]*\}/g, "{p}").split("?")[0].replace(/\/$/, "");
        if (QS19.has(address)) hits.push(`${f.slice(root.length + 1)}: ${address}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it("the queue's Show turns off with the reason once the service says it does not serve the door", () => {
    const src = readFileSync(join(__dirname, "..", "..", "components", "control.tsx"), "utf8");
    expect(src).toMatch(/onClick=\{toggleQueue\} aria-expanded=\{queueShown\} disabled=\{Boolean\(queueUnserved\) && !queueShown\} title=\{queueUnserved \? `Not built on this service: \$\{queueUnserved\}` : undefined\}/);
  });
});
