import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { ControlHeader, PostureBody, QueuePanel, triggerQueueReader, type Posture } from "@/components/control";
import { GuardianHeader } from "@/components/guardian";
import { LockdownSwitch, postLockdown } from "@/components/operate";
import { FactChecks, factCountLine, factVerdict } from "@/components/control-ref";
import { fmtUsd } from "@/components/finops";
import { answer, html, stubFetch, textOf } from "./harness";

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

  it("a plain failure is said with its door and asked again on the next refresh", async () => {
    const asked = stubFetch(() => answer(500, { error: "the queue table could not be read" }));
    const read = triggerQueueReader();
    expect(await read()).toEqual({ state: "error", message: "the queue table could not be read (500 from GET /api/queue)" });
    await read();
    expect(asked).toHaveLength(2);
  });
});

describe("the policy page opener", () => {
  it("for a viewer \"Propose a change\" renders disabled with \"Needs the 'configure' permission\"", async () => {
    const { PolicyView } = await import("@/components/policy");
    me.permissions = ["view"];
    const out = html(createElement(PolicyView));
    const button = out.match(/<button[^>]*>(?:(?!<\/button>)[\s\S])*Propose a change<\/button>/)?.[0] ?? "";
    expect(button).toContain("disabled=\"\"");
    expect(button).toContain("Needs the &quot;configure&quot; permission");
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
