import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** What a new admin tripped over: a second person asked for where one is enough, and acts that took one press. */
let reads = true;
let two: boolean | null = false;
let roles = ["platform_admin"];
vi.mock("@/lib/use-two-people", () => ({ useTwoPeople: () => two }));
vi.mock("@/lib/use-session", async (real) => ({ ...(await real<object>()), useSession: () => ({ loaded: true, session: { name: "A", roles, appRoles: roles, permissions: ["configure"], scopedPermissions: {} }, can: (p: string) => p !== "identity" || reads }) }));
vi.mock("@/components/kit/Dialog", async (real) => ({ ...(await real<object>()), Dialog: ({ children }: { children: unknown }) => h("div", null, children as never) }));
vi.mock("@/components/connect/connect", async (real) => ({ ...(await real<object>()), Connect: ({ more }: { more?: unknown }) => h("div", null, more as never) }));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams() }));

vi.mock("@/components/drill", async (real) => ({ ...(await real<object>()), DrillModal: ({ children, subtitle }: { children: unknown; subtitle?: string }) => h("div", null, subtitle, children as never) }));

import { newDraft, withTeam } from "@/components/add/flow";
import { BlockedLine } from "@/components/apps/record";
import { ToolsStep } from "@/components/onboarding/steps";
import { LimitEditModal } from "@/components/security/limits";
import { StopForm } from "@/components/stop-form";
import { rowOf } from "@/lib/api/onboarding";
import { policyRows } from "@/components/apps/agent-policy";
import { NewKey } from "@/components/apps/come-back";
import { ConnectWithTeam } from "@/components/connect/with-team";
import { dailyLimitOf, setElsewhere } from "@/lib/daily-limit";
import { sendWord, waitsWords } from "@/lib/use-waits";

const draw = (C: unknown, props: object) => renderToStaticMarkup(h(C as never, props as never));
beforeEach(() => {
  two = false;
  roles = ["platform_admin"];
});

describe("a second person is named only where the service asks for one", () => {
  const limit = { id: "l", metric: "cost_usd", tool: null, scope_kind: "workload", scope_ref: "a", amount: 100, action: "block", disabled: false } as never;
  const limits = () => draw(LimitEditModal, { limit, onClose: () => {}, onSaved: () => {} });
  const tools = () => draw(ToolsStep, { draft: { grants: [], gateAt: "" }, set: () => {}, choices: { tools: { value: [], error: "" } } });
  it("the limit and the tools", () => {
    expect(limits()).not.toContain("second person");
    expect(tools()).not.toContain("did not propose");
    two = true;
    expect(limits()).toContain("Loosening waits for a second person");
    expect(tools()).toContain("did not propose");
  });
  it("not known, or not a platform admin: never said to apply at once", () => {
    two = null;
    expect(limits()).toContain("may wait");
    two = false;
    roles = ["governance_admin"];
    expect(limits()).toContain("waits for a second person");
    expect([sendWord(false), sendWord(true), waitsWords(false)]).toEqual(["Save", "Propose for review", "applies at once"]);
  });
});

it("the lockdown form picks nothing beforehand; another stop keeps its own", () => {
  const form = (initial: string) => draw(StopForm, { initial, agents: [], names: (x: string) => x, lockdown: { on: false }, onDone: () => {}, onClose: () => {} });
  expect(form("lockdown")).not.toContain('aria-checked="true"');
  expect(form("all").match(/aria-checked="true"/g)).toHaveLength(1);
});

it("a blocked one says so first, with who, when and why", () => {
  const row = (blocked: unknown) => ({ row: { id: "a", attached: { blocked }, register: rowOf({ id: "a", kind: "agent", blocked }) } });
  const html = draw(BlockedLine, row({ reason: "strange calls", by: "Admin B", at: "2026-12-23T01:00:00Z" }));
  expect(html).toContain("Blocked");
  expect(html).toContain("By Admin B");
  expect(html).toContain("strange calls");
  expect(draw(BlockedLine, row(null))).toBe("");
});

it("an admin adding an app for its team: the first person added owns it, until one is picked", () => {
  const [me, b, c] = ["me", "b", "c"].map((user_id) => ({ user_id, name: user_id, email: "" }));
  const d = newDraft("agent", { you: me, defaults: { agent: {} }, tools: [] } as never);
  const led = withTeam(d, [me, b, c], "me", true);
  expect(led.owner).toBe("b");
  expect(withTeam(led, [me, c], "me", true).owner).toBe("c");
  expect(withTeam({ ...led, owner: "me", ownerPicked: true }, [me, b], "me", true).owner).toBe("me");
  expect(withTeam(d, [me, b], "me", false).owner).toBe("me");
});

it("a daily limit set under Run limits is never a second figure in the policy", () => {
  const daily = { amount_usd: 100, per: "day", default: false, editable: false, set_in: "run_limits", limit_id: "lim-1" };
  expect(setElsewhere(dailyLimitOf(daily))).toBe(true);
  expect(setElsewhere(dailyLimitOf({ ...daily, editable: true }))).toBe(false);
  expect(setElsewhere(dailyLimitOf({ ...daily, set_in: "policy", limit_id: null }))).toBe(false);
  const limits = (daily_limit: object) => String(policyRows({ id: "a", grants: [], limits: { cost_per_day_usd: 150 }, daily_limit } as never, null, "").find(([k]) => k === "Limits")?.[1]);
  expect(limits(daily)).not.toContain("150");
  expect(limits({ ...daily, set_in: "policy" })).toContain("150");
});

// The team stands under the page's Details, so the page is handed it: this looks at what it is handed.
it("an app's Connect tab has its team for who may read it, and nothing of it for anybody else", () => {
  reads = true;
  expect(draw(ConnectWithTeam, { reference: "a", name: "A" })).toContain('data-team="a"');
  reads = false;
  expect(draw(ConnectWithTeam, { reference: "a", name: "A" })).not.toContain("data-team");
  reads = true;
});

it("brought back by someone off its team: no key, and who makes the next one", () => {
  const html = draw(NewKey, { back: { key: "", approved: true, note: "Its team makes its new key on its Connect page.", warning: "" }, id: "a", name: "A", onDone: () => {} });
  expect(html).toContain("Its team makes its new key");
  expect(html).not.toContain("can work now");
  expect(html).not.toContain("Copy key");
});
