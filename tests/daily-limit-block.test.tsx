import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

// The dialog draws in a layer after mount, which a static render never reaches: it is stood in with a plain box.
vi.mock("@/components/kit/Dialog", () => ({
  Dialog: ({ children, labelledBy }: { children: ReactNode; labelledBy: string }) => createElement("div", { role: "dialog", "aria-labelledby": labelledBy }, children),
  DialogHead: ({ id, title, sub }: { id: string; title: ReactNode; sub?: ReactNode }) => createElement("div", null, createElement("h2", { id }, title), sub),
  DialogFoot: ({ children }: { children: ReactNode }) => createElement("div", null, children),
}));
const shown = vi.hoisted(() => ({ waits: [] as unknown[] }));
vi.mock("@/components/inbox/waiting", () => ({
  waits: (answer: unknown) => {
    const waiting = Array.isArray((answer as { waiting?: unknown } | null)?.waiting);
    if (waiting) shown.waits.push(answer);
    return waiting;
  },
}));

import { RestartAsk, SpendingView, restartCount } from "@/components/apps/daily-limit";
import { appPolicyRows } from "@/components/application-dashboard";
import { pageHref } from "@/components/inbox/model";
import { applicationOf } from "@/lib/api/l4";
import { dailyLimitOf } from "@/lib/daily-limit";
import { diffCells, rollbackWords, targetLine } from "@/lib/policy";
import { amountWords, leftWords, limitName, raisersWords, spendingOf, spendingPath } from "@/lib/spending";
import { restartField, waitingOf } from "@/lib/waiting";
import { answer, stubFetch, textOf } from "./security-ui/harness";

/** Shaped as the agreed read of `GET /api/workloads/{id}/spending`; not recorded from a running service. */
const DAY = { key: "policy:cost_usd:day", metric: "cost_usd", amount: 300, per: "day", used: 120.5, left: 179.5, reached: false, room_at: null, raised_to: null, uncounted: 0, set_in: "policy", limit_id: null, lowest: true, closest: true, restartable: true };
const TOKENS = { ...DAY, key: "policy:tokens:day", metric: "tokens", amount: 2_000_000, used: 10_000, left: 1_990_000, lowest: false, closest: false, restartable: false };
const body = (over: Record<string, unknown> = {}) => ({ workload_id: "a1", name: "App one", kind: "agent", as_of: "2026-12-23T06:00:00Z", limits: [DAY, TOKENS], counting_since: null, restarted_by: null, restarted_used_usd: null, may_restart: true, raisers: ["Ada", "Grace"], ...over });
const view = (over: Record<string, unknown> = {}) => textOf(renderToStaticMarkup(createElement(SpendingView, { s: spendingOf(body(over)), onEdit: () => {} })));

afterEach(() => {
  vi.unstubAllGlobals();
  shown.waits.length = 0;
});

describe("the spending answer", () => {
  it("limits that can't be read are said as that, never as none", () => {
    const said = view({ limits: [], unread: true });
    expect(said).toContain("can't be read, so its calls are refused");
    expect(said).not.toContain("no limit of its own");
  });

  it("is read as served, and what is not known stays null, never 0", () => {
    const s = spendingOf(body({ limits: [{ ...DAY, used: null, left: null, uncounted: true }] }));
    expect([s.limits[0].used, s.limits[0].left, s.limits[0].uncounted]).toEqual([null, null, true]);
    expect([s.counting_since, s.restarted_by, s.restarted_used_usd]).toEqual(["", "", null]);
    expect(spendingPath("a/b")).toBe("/api/workloads/a%2Fb/spending");
  });
  it("says the runs are hidden, with the limit in force, never 0 or 'not known'", () => {
    const hidden = { used: null, left: null, reached: null, room_at: null, uncounted: null, closest: null, runs_hidden: true };
    const said = view({ runs_hidden: true, limits: [{ ...DAY, ...hidden }], counting_since: "2026-12-23T06:40:00Z", restarted_by: "Ada", restarted_used_usd: null });
    expect(said).toContain("$300");
    expect(said).toContain("You can't see its runs");
    for (const never of ["not known", "$0", "Reached", "used"]) expect(said).not.toContain(never);
  });
  it("without the list, or with a limit without its figure, is a failed read, never 'no limit'", () => {
    expect(() => spendingOf({})).toThrow("without the list of limits");
    expect(() => spendingOf(body({ limits: [{ ...DAY, amount: null }] }))).toThrow("without its figure");
  });
  it("names limits and amounts in words", () => {
    expect([limitName(DAY), limitName(TOKENS), limitName({ metric: "requests", per: "hour" })]).toEqual(["Dollars a day", "Tokens a day", "Requests an hour"]);
    expect([amountWords("cost_usd", 300), amountWords("cost_usd", 310.456), amountWords("cost_usd", 0.00012), amountWords("cost_usd", null), amountWords("tokens", 12345)]).toEqual(["$300", "$310.46", "$0.00012", "Not known", "12,345"]);
    expect([raisersWords([]), raisersWords(["Ada"]), raisersWords(["Ada", "Grace"]), raisersWords(["A", "B", "C", "D", "E"])]).toEqual(["A platform admin can raise it.", "Ada can raise it.", "Ada or Grace can raise it.", "A, B, C and 2 more can raise it."]);
  });
});

describe("the Daily limit block", () => {
  it("not reached: used, limit, left, where it is set, the lowest and the closest", () => {
    const text = view();
    expect(text).toContain("Dollars a day Lowest Closest $120.50 used of $300 $179.50 left Set in its policy Edit policy");
    expect(text).toContain("Tokens a day 10,000 used of 2,000,000");
    expect(text).not.toMatch(/Reached|Room again|Counting/);
  });
  it("reached: by how much, when there is room again and who can raise it", () => {
    const text = view({ limits: [{ ...DAY, used: 310, left: -10, reached: true, room_at: "2026-12-23T12:00:00Z" }] });
    expect(text).toContain("Reached");
    expect(text).toContain("$310 used of $300 $10 over");
    expect(text).toMatch(/Room again 23 Dec 2026, \d\d:\d\d \S+\. Ada or Grace can raise it\./);
    expect(text).not.toContain("Lowest");
    expect(view({ limits: [{ ...DAY, used: 310, left: 0, reached: true, room_at: null }], raisers: [] })).toContain("When there is room again is not known. A platform admin can raise it.");
  });
  it("unknown: says so, never $0", () => {
    const text = view({ limits: [{ ...DAY, used: null, left: null }] });
    expect(text).toContain("Use not known of $300 What is left is not known");
    expect(text).not.toContain("$0");
  });
  it("restarted: since when, by whom and what was used then", () => {
    expect(view({ counting_since: "2026-12-23T06:40:00Z", restarted_by: "Ada", restarted_used_usd: 310 })).toMatch(/Counting dollars since 23 Dec 2026, \d\d:\d\d \S+ \(by Ada, \$310 used then\)/);
  });
  it("a raise in force, calls it cannot count, a limit under Run limits, and no limit at all", () => {
    const text = view({ limits: [{ ...DAY, raised_to: 400, left: 279.5, uncounted: 2, set_in: "run_limits", limit_id: "lim-1" }] });
    expect(text).toContain("of $400 $279.50 left Raised for now from $300 2 calls have no price and are not counted Set under Run limits Open it");
    expect(leftWords({ metric: "cost_usd", amount: 300, raised_to: 400, used: 350, left: null })).toBe("$50 left");
    expect(view({ limits: [] })).toContain("This app has no limit of its own.");
  });
  it("a limit nobody set, and a number for every app's run starts", () => {
    const text = view({ limits: [{ ...DAY, set_in: "default", limit_id: "lim-1" }, { ...TOKENS, key: "rate", metric: "run_starts", per: "minute", amount: 5, used: 5, left: 0, reached: true, set_in: "rates" }] });
    expect(text).toContain("Saros fills it in for every app Open it");
    expect(text).not.toContain("Set under Run limits");
    expect(text).toContain("Runs started a minute Reached 5 used of 5 0 left One number for every app, set by a person Room again within a minute.");
  });
  it("a limit on each run says what it allows, not that its use is unknown", () => {
    const text = view({ limits: [{ ...DAY, key: "g", per: "run", amount: 5, used: null, left: null, lowest: false, closest: false, restartable: false, set_in: "guardian" }, { ...TOKENS, metric: "searches", per: "minute", amount: 9, used: 2, left: 7 }] });
    expect(text).toContain("Dollars a run At most $5 Counted for each run on its own One number for every run Guardian watches");
    expect(text).toContain("Knowledge searches a minute 2 used of 9 7 left");
    expect(text).not.toContain("not known");
  });
  it("a web app's record keeps the limit the service states, so its policy never says there is none", () => {
    const app = applicationOf({ id: "app-1", name: "Chat", class: "chatbot", source: "application", policy: { models: [], budget: null }, daily_limit: { amount_usd: 100, per: "day", default: true, editable: false, set_in: "run_limits", limit_id: "lim-1" } });
    expect(appPolicyRows("chatbot", app.policy, dailyLimitOf(app.daily_limit))).toContainEqual(["Budget", "$100 a day, filled in by default"]);
    expect(appPolicyRows("chatbot", app.policy)).toContainEqual(["Budget", "None of its own"]);
  });
  it("is on both app pages under one anchor, beside the policy that sets it", () => {
    expect(readFileSync("components/apps/daily-limit.tsx", "utf8")).toContain('id="daily-limit"');
    for (const page of ["components/apps/agent-policy.tsx", "components/application-dashboard.tsx"]) expect(readFileSync(page, "utf8"), page).toContain("<DailyLimitBlock id=");
  });
});

describe("Start counting again from now", () => {
  const ask = (over: Partial<Parameters<typeof RestartAsk>[0]> = {}) => textOf(renderToStaticMarkup(createElement(RestartAsk, { name: "App one", limits: spendingOf(body()).limits, second: false, busy: false, error: "", onGo: () => {}, onClose: () => {}, ...over })));
  it("shows what is used now of the money limits only, and that Costs keeps it", () => {
    const text = ask();
    expect(text).toContain("Start counting again for App one?");
    expect(text).toContain("Dollars a day $120.50 used now of $300");
    expect(text).not.toContain("Tokens");
    expect(text).toContain("Only its dollars count from zero. Costs still shows everything it spent.");
    expect(ask({ second: true })).toContain("Only its dollars count from zero, once it is approved.");
    expect(text).toMatch(/Cancel Start counting again$/);
  });
  it("says when a second person has to approve, and a failure in the service's words", () => {
    expect(ask({ second: true })).toMatch(/Ask a second person$/);
    expect(ask({ error: "This app has no money limit." })).toContain("The count was not restarted: This app has no money limit.");
  });
  it("sends the reason and no figure of its own; 200 is done", async () => {
    const asked = stubFetch(() => answer(200, { spending: body() }));
    await expect(restartCount("a1", " month end ")).resolves.toBe("done");
    expect(asked).toEqual([{ url: "/api/workloads/a1/spending/restart", method: "POST", body: { reason: "month end" } }]);
    await restartCount("a1", "");
    expect(asked[1].body).toEqual({});
  });
  it("202 waits for a second person and is never taken for done", async () => {
    stubFetch(() => answer(202, { change: { id: "c1", state: "pending" }, waiting: ["a second person"] }));
    await expect(restartCount("a1", "")).resolves.toBe("waiting");
    expect(shown.waits).toHaveLength(1);
  });
  it("409 and an answer that says nothing are failures", async () => {
    stubFetch(() => answer(409, { error: "This app has no money limit.", code: "nothing_to_restart" }));
    await expect(restartCount("a1", "")).rejects.toThrow("This app has no money limit.");
    stubFetch(() => answer(200, {}));
    await expect(restartCount("a1", "")).rejects.toThrow("did not say whether");
  });
});

describe("a restart waiting for a second person, and the shared budgets that are gone, in words", () => {
  const change = { id: "c1", state: "pending", reason: "", target: { kind: "spend_restart", id: "a1" }, diff: { changes: [{ field: "since", label: "since", from: null, to: "the moment it is approved" }, { field: "used_usd", label: "used_usd", from: null, to: 310 }] } };
  it("the waiting notice", () => {
    const w = waitingOf({ change, waiting: ["x"] });
    expect(w?.rows[0]).toMatchObject({ label: "Dollars counted from", from: "the start of its window", to: "the moment it is approved" });
    expect(restartField("spend_restart", "since")?.words("2026-12-23T06:40:00Z")).toMatch(/^23 Dec 2026/);
    expect(w?.rows[1]).toEqual({ label: "Used", from: "", to: "$310" });
  });
  it("the changes view and the inbox's way to the app", () => {
    const d = { field: "used_usd", label: "used_usd", from: null, to: 310, added: null, removed: null, changed: null };
    expect(diffCells(d, "spend_restart")).toEqual({ from: "", to: "$310" });
    expect(diffCells(d)).toEqual({ from: "unset", to: "310" });
    expect(targetLine({ kind: "spend_restart", id: "a1" })).toBe("Start counting again, a1");
    expect(rollbackWords(true, "spend_restart").confirm).toBe("Roll back");
    expect(pageHref({ kind: "policy_change", id: "c1", detail: { target_kind: "spend_restart", target_id: "a1" }, subject: { type: "spend_restart", id: "a1" } } as unknown as Parameters<typeof pageHref>[0])).toBe("/workloads/a1?tab=policy#daily-limit");
  });
  it("an old change of a shared budget still reads", () => {
    expect(targetLine({ kind: "budget", id: "estate" })).toBe("Shared budget (since removed)");
  });

  it("names the app, not its id, in the dialog that approves a restart", async () => {
    const { Facts } = await import("@/components/inbox/answer-dialog");
    const item = { kind: "policy_change", id: "c1", detail: { target_kind: "spend_restart", target_id: "app-1", target_name: "Claims Desk", summary: ["Its dollars count from zero once this is approved"] } };
    const html = renderToStaticMarkup(createElement(Facts, { item: item as unknown as Parameters<typeof Facts>[0]["item"] }));
    expect(html).toContain("Claims Desk");
    expect(html).not.toContain("app-1");
  });

  it("says a waiting restart's used amount alone, with nothing it came from", async () => {
    const { WaitingBody } = await vi.importActual<typeof import("@/components/inbox/waiting")>("@/components/inbox/waiting");
    const html = renderToStaticMarkup(createElement(WaitingBody, { waiting: { id: "c1", reason: "", rows: [{ label: "Used", from: "", to: "$310" }] } }));
    expect(html).toContain("$310");
    expect(html).not.toContain("→");
  });

  it("names the app where a limit is edited, and rounds the time to wait for up", async () => {
    const { limitScope } = await import("@/lib/api/security-ui");
    const { stamp, stampUp, timesHere } = await import("@/lib/when");
    expect(limitScope({ scope_kind: "workload", scope_ref: "app-1", scope_name: "Claims Desk" })).toBe("Claims Desk");
    expect(limitScope({ scope_kind: "workload", scope_ref: "app-1" })).toBe("workload app-1");
    expect(stampUp("2026-12-23T11:55:45Z")).toBe(stamp("2026-12-23T11:56:00Z"));
    expect(stampUp("2026-12-23T11:55:00Z")).toBe(stamp("2026-12-23T11:55:00Z"));
    expect(view({ limits: [{ ...DAY, used: 412, reached: true, room_at: "2026-12-23T11:55:45Z" }] })).toContain(`Room again ${stamp("2026-12-23T11:56:00Z")}`);
    expect(timesHere("There is room again at 00:10 on 01 Jan UTC, or sooner", "2026-12-31T20:00:00Z")).toBe(`There is room again at ${stamp("2027-01-01T00:10:00Z")}, or sooner`);
  });

  it("shows a refusal's time in Approvals in the reader's own time zone", async () => {
    const { serviceItems } = await import("@/components/inbox/model");
    const { stamp } = await import("@/lib/when");
    const said = "'Claims Desk' has spent $181.00. There is room again at 15:43 on 23 Dec UTC, or sooner";
    const read = serviceItems([{ kind: "workload_budget_hold", id: "ar-1", title: said, asked_at: "2026-12-23T11:42:00Z", subject: { type: "workload", id: "app-1", name: "Claims Desk" }, detail: {}, decisions: [] }]);
    expect(JSON.stringify(read)).toContain(`room again at ${stamp("2026-12-23T15:43:00Z")}, or`);
  });
});
