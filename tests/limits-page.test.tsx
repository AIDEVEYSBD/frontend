import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/shell";
import type { AttachedRow } from "@/lib/attached";
import { attachedSplit } from "@/lib/policy";
import { restartField } from "@/lib/waiting";
import {
  OPEN_FIRST, startsRefusing, appsOf, appsShown, atWords, changeBody, differs, exactWords, fromTyped, grouped, inForceWords, limitsReadOf, lowestOf, movedTo, nowOf, numberWords, policyChange,
  policyField, scaleFor, scalesOf, settingsOf, sourceWords, typedIn, typedProblem, unreadApp, usedWords, waitingHref, waitingWords, type Limit,
} from "@/lib/limits-page";

const me = { permissions: ["view", "configure"] as string[] };
const params = { q: "" };
const asked: string[] = [];
const answers: Record<string, unknown> = {};
vi.mock("next/navigation", () => ({ usePathname: () => "/limits", useRouter: () => ({ replace: () => {}, push: () => {} }), useSearchParams: () => new URLSearchParams(params.q) }));
vi.mock("@/lib/use-session", async (real) => ({ ...(await real<object>()), useSession: () => ({ session: { permissions: me.permissions, appRoles: [] }, loaded: true, failure: null, left: false, can: (p: string) => me.permissions.includes(p), signOut: async () => {} }) }));
vi.mock("@/components/shell/resource", () => ({
  useResource: (path: string | null, read?: (b: unknown) => unknown) => {
    if (path) asked.push(path);
    const body = path ? answers[path] : undefined;
    const failed = body instanceof ApiError ? body : null;
    return { status: failed ? "error" : body === undefined ? "loading" : "ready", data: failed || body === undefined ? undefined : read ? read(body) : body, error: failed, scoped: null, retryAt: null, refreshing: false, reload: () => {} };
  },
}));
const { AppCard, GroupCard, LimitRows, LimitsView, UNREADABLE } = await import("@/components/limits/view");
const { mayChange } = await import("@/components/limits/app-edit");
const { WaitingLimits } = await import("@/components/limits/waiting");
const { policyRows } = await import("@/components/apps/agent-policy");
const { appPolicyRows } = await import("@/components/application-dashboard");

const row = (more: object = {}) => ({
  key: "runs_at_once", name: "Runs one app may have open", group: "runs", at: "Refused", whole: true, off: "", acts: [], act: null, at_add: false, editable: true, may_edit: true, note: "", fixed: "",
  unit: "runs", value: 10000, start: 10000, least: 1, most: 100000, source: "built_in", setting: "", set_by: "", waiting: null, ...more,
});
const BODY = {
  groups: [{ id: "money", label: "Money and tokens" }, { id: "runs", label: "Runs and tool calls" }, { id: "lists", label: "Lists" }],
  unreadable: "",
  two_people: true,
  limits: [
    row(),
    row({ key: "usd_per_day", name: "Dollars a day, for an app with no limit of its own", group: "money", unit: "USD", whole: false, value: 9000, start: 16000, source: "set", set_by: "Ana Roy <ana@example.com>", acts: ["alert", "stop"], act: "stop", waiting: { change: "pc-1", by: "Ana Roy", value: 20000, act: "alert" } }),
    row({ key: "db_pool", name: "Database connections", group: "runs", editable: false, may_edit: true, fixed: "More than the database allows would stop Saros." }),
  ],
};
const app = (more: object = {}) => ({
  id: "sast", name: "SAST", kind: "agent", approved: true, signin: "sast-app", policy: { limits: { cost_per_day_usd: 100, requests_per_minute: 60 } }, lowest: "usd_per_day", may_edit: true,
  limits: [
    { key: "usd_per_day", name: "Dollars a day", unit: "USD", value: 100, source: "own", default: 16000, at: "Refused", metric: "cost_usd", window: "day", used: 12.5, set_in: "policy", field: "cost_per_day_usd" },
    { key: "tokens_per_day", name: "Tokens a day", unit: "tokens", value: 1e9, source: "default", default: 1e9, at: "Refused", metric: "tokens", window: "day", used: null, set_in: "default" },
    { key: "session_max_minutes", name: "Longest sign-in", unit: "minutes", value: 60, source: "default", at: "Sign in again", set_in: "session", field: "max_minutes" },
    { key: "runs_at_once", name: "Runs one app may have open", unit: "runs", value: 10000, source: "default", at: "Refused", set_in: "default" },
  ],
  ...more,
});
const APPS = { apps: [app(), app({ id: "bot", name: "Help bot", kind: "application", policy: { rate_per_minute: null, budget: { amount_usd: 50, period: "week" } } })], unreadable: "", two_people: true, scoped: false };
const settings = settingsOf(BODY);
const by = (key: string): Limit => settings.limits.find((l) => l.key === key)!;
const text = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el).replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

afterEach(() => {
  me.permissions = ["view", "configure"];
  params.q = "";
  asked.length = 0;
  for (const k of Object.keys(answers)) delete answers[k];
});

describe("a limit's number in words", () => {
  it.each([
    [16000, "USD", "$16,000"], [100, "dollars a day", "$100 a day"], [30, "a minute", "30 a minute"], [0.8, "share", "80%"], [50, "%", "50%"],
    [8388608, "bytes", "8 MiB"], [65536, "bytes", "64 KiB"], [25_000_000, "bytes", "25 MB"], [1_300_000, "bytes", "1.2 MiB"], [1, "bytes", "1 byte"],
    [300, "seconds", "5 minutes"], [86400, "seconds", "24 hours"], [2592000, "seconds", "30 days"], [1440, "minutes", "24 hours"], [3000, "milliseconds", "3 seconds"], [1, "searches", "1 search"], [45, "seconds", "45 seconds"], [90, "seconds", "90 seconds"], [60, "minutes", "1 hour"], [6, "hours", "6 hours"], [1, "days", "1 day"],
    [1, "tries", "1 try"], [100, "entries", "100 entries"], [1, "runs", "1 run"], [null, "runs", "not known"],
  ])("%s %s reads %s", (value, unit, words) => expect(numberWords(value, unit)).toBe(words));

  it("a stored amount that can't be read says so, never a number", () => expect(inForceWords({ value: null, unit: "USD", off: "" })).toBe("Can't be read"));

  it("says the exact bytes only where the words round them", () => {
    expect(exactWords(1_300_000, "bytes")).toBe("1,300,000 bytes");
    expect(exactWords(25_000_000, "bytes")).toBe("");
    expect(exactWords(8388608, "bytes")).toBe("");
  });
  it("0 is said as what it means where it switches the limit off, and as 0 elsewhere", () => {
    expect(inForceWords({ value: 0, unit: "a minute", off: "Off" })).toBe("Off");
    expect(inForceWords({ value: 0, unit: "tries", off: "" })).toBe("0 tries");
  });
  it("is typed in the unit it is round in, and sent back exactly", () => {
    expect(typedIn(8388608, scaleFor("bytes", 8388608))).toBe("8");
    expect(scaleFor("bytes", 25_000_000).id).toBe("MB");
    expect(scaleFor("seconds", 0).id).toBe("seconds");
    const share = scalesOf("share")[0];
    for (const v of [0.8, 0.29, 0.07]) expect(fromTyped(typedIn(v, share), share)).toBe(v);
  });
  it("a number out of range, not whole or not a number is refused before it is sent", () => {
    const one = scalesOf("runs")[0];
    expect(typedProblem("", one, by("runs_at_once"))).toBe("Enter a number.");
    expect(typedProblem("1.5", one, by("runs_at_once"))).toBe("Enter a whole number.");
    expect(typedProblem("0", one, by("runs_at_once"))).toContain("From 1 run to 100,000 runs.");
    expect(typedProblem("5", one, by("runs_at_once"))).toBe("");
  });
});

describe("where a number comes from, and what waits", () => {
  it("names who set it, without the address", () => {
    expect(settings.limits.map(sourceWords)).toEqual(["As shipped", "Set by Ana Roy", "As shipped"]);
    expect(sourceWords({ source: "deployment", setBy: "" })).toBe("Deployment setting");
  });
  it("the act in force, and the waiting number with the act it moves", () => {
    const l = by("usd_per_day");
    expect(atWords(l)).toBe("Refuse");
    expect(atWords({ acts: ["raise", "stop"], act: "stop", at: "Alert, held for a person, or stopped" })).toBe("Stop");
    expect(waitingWords(l.waiting!, l.unit, l.act)).toBe("Waiting: $20,000, Alert only");
    // A number set where there was only an alert starts to refuse.
    expect(startsRefusing({ at: "Alert only, until someone sets a number", source: "built_in", acts: [] })).toBe(true);
    expect(startsRefusing({ at: "Refused", source: "set", acts: [] })).toBe(false);
    expect(startsRefusing(l)).toBe(false);
    // Same number, so what goes back is what happens at it.
    expect(waitingWords({ change: "c", by: "", value: 30, act: "", request: false }, "a minute", "", "", "", 30)).toBe("Waiting: back to the starting value");
    expect(waitingHref(l.waiting!)).toBe("/policy?change=pc-1");
    expect(waitingHref({ ...l.waiting!, request: true })).toBe("/approvals");
  });
});

describe("finding a limit", () => {
  it("keeps the groups' order and leaves out an empty one", () => {
    expect(grouped(settings, "", false).map((g) => g.id)).toEqual(["money", "runs"]);
    expect(grouped(settings, "open runs", false).flatMap((g) => g.limits.map((l) => l.key))).toEqual(["runs_at_once"]);
    expect(grouped(settings, "", false, "money").map((g) => g.id)).toEqual(["money"]);
  });
  it("a limit of a group nobody named is still shown", () => {
    const s = settingsOf({ ...BODY, limits: [row({ group: "new" })] });
    expect(grouped(s, "", false).map((g) => [g.label, g.limits.length])).toEqual([["Other", 1]]);
  });
  it("only what differs: somebody set it, or it stands at another number", () => {
    expect(settings.limits.filter(differs).map((l) => l.key)).toEqual(["usd_per_day"]);
    expect(differs({ source: "set", value: 5, start: 5, editable: true })).toBe(true);
    expect(differs({ source: "deployment", value: 6, start: 5, editable: false })).toBe(false);
    expect(appsShown(appsOf(APPS).apps, "", true)[0].limits.map((l) => l.key)).toEqual(["usd_per_day"]);
  });
  it("an app is found by its name with all its limits, or by a limit's name with that one", () => {
    const apps = appsOf(APPS).apps;
    expect(appsShown(apps, "sast", false).map((a) => [a.id, a.limits.length])).toEqual([["sast", 4]]);
    expect(appsShown(apps, "tokens", false).map((a) => a.limits.map((l) => l.key))).toEqual([["tokens_per_day"], ["tokens_per_day"]]);
  });
});

describe("a change", () => {
  it("sends what the person read; back to the starting value sends no act", () => {
    expect(changeBody(by("usd_per_day"), 500, "alert", " why ")).toEqual({ key: "usd_per_day", value: 500, act: "alert", read: { value: 9000, act: "stop" }, reason: "why" });
    expect(changeBody(by("runs_at_once"), null, "", "")).toEqual({ key: "runs_at_once", value: null, read: { value: 10000, act: null } });
  });
  it("409 changed is told apart from every other refusal, with the number that stands now", () => {
    const refused = (status: number, body: object) => new ApiError({ status, method: "POST", path: "/api/limits/settings", text: "x", unavailable: false, body });
    expect(nowOf(movedTo(refused(409, { code: "changed", now: { value: 7, act: "stop" } }))!.now)).toEqual({ value: 7, act: "stop" });
    expect(nowOf(movedTo(Object.assign(new Error("x"), { status: 409, body: { code: "changed", field: "limits.cost_per_day_usd", now: 7 } }))!.now).value).toBe(7);
    expect(movedTo(refused(409, { code: "daily_limit_elsewhere" }))).toBeNull();
    expect(movedTo(refused(400, { code: "changed" }))).toBeNull();
    expect(movedTo(new Error("no answer"))).toBeNull();
  });
  it("an agent's limits go as one, so its others stay and all are read; an app's budget goes with its period", () => {
    const [agent, bot] = appsOf(APPS).apps;
    expect(policyChange(agent, "cost_per_day_usd", 80, "day")).toEqual({
      proposed: { limits: { requests_per_minute: 60, cost_per_day_usd: 80 } },
      read: { "limits.requests_per_minute": 60, "limits.tokens_per_day": null, "limits.cost_per_day_usd": 100 },
    });
    expect(policyChange(agent, "cost_per_day_usd", null, "day").proposed).toEqual({ limits: { requests_per_minute: 60 } });
    expect(policyChange(bot, "budget", 40, "day")).toEqual({ proposed: { budget: { amount_usd: 40, period: "day" } }, read: { budget: { amount_usd: 50, period: "week" } } });
    expect(policyField(agent, agent.limits[1])).toBe("tokens_per_day");
    expect(policyField(bot, bot.limits[1])).toBe("");
  });
  it("a policy form sends the limits it read, and nothing for fields that are no limit", () => {
    expect(limitsReadOf("attached", { grants: [] }, { limits: { tokens_per_day: 5 } })).toBeUndefined();
    expect(limitsReadOf("attached", { limits: {} }, { limits: { tokens_per_day: 5 } })).toMatchObject({ "limits.tokens_per_day": 5 });
    expect(limitsReadOf("application", { budget: null, models: [] }, { budget: { amount_usd: 1, period: "day" } })).toEqual({ budget: { amount_usd: 1, period: "day" } });
    expect(limitsReadOf("guardian", { max_cost: 1 }, {})).toBeUndefined();
  });
});

describe("the page", () => {
  const page = () => text(createElement(LimitsView));
  it("shows every limit with its number, source and what waits; a fixed one with its reason and no Edit", () => {
    const out = text(createElement(LimitRows, { limits: settings.limits, onEdit: () => {} }));
    expect(out).toContain("$9,000 Waiting: $20,000, Alert only Refuse Set by Ana Roy Edit");
    expect(out).toContain("More than the database allows would stop Saros.");
    expect(out).toMatch(/As shipped Fixed\s*$/);
  });
  it("a record that is never deleted says so, and a subject links to the page its other numbers live on", () => {
    const kept = settingsOf({ ...BODY, groups: [{ id: "kept", label: "Kept" }], limits: [row({ key: "kept:runs", name: "Uploads no run used", group: "kept", unit: "days", value: 0, start: 0, off: "Kept, never deleted", at: "Nothing is deleted", editable: false, may_edit: false, fixed: "Set at deploy." })] });
    expect(text(createElement(LimitRows, { limits: kept.limits, onEdit: () => {} }))).toMatch(/Kept, never deleted Nothing is deleted/);
    const links = (id: string) => renderToStaticMarkup(createElement(GroupCard, { group: { id, label: id, limits: [] }, open: false, onToggle: () => {}, onEdit: () => {} })).match(/href="([^"]+)"/)?.[1];
    expect(["alerts", "runs", "calls", "sizes"].map(links)).toEqual(["/guardrails/alerts", "/evals", "/finops/catalogue", undefined]);
  });
  it("offers no Edit where the service says this person may not", () => {
    const out = renderToStaticMarkup(createElement(LimitRows, { limits: settingsOf({ ...BODY, limits: [row({ may_edit: false })] }).limits, onEdit: () => {} }));
    expect(out).not.toContain("<button");
    expect(out).not.toContain("Fixed");
  });
  it("says plainly when the limits could not be read, and still shows the numbers", () => {
    answers["/api/limits/settings"] = { ...BODY, unreadable: "the database is unreachable" };
    expect(page()).toContain(UNREADABLE);
    expect(page()).toContain("$9,000");
    answers["/api/limits/settings"] = BODY;
    expect(page()).not.toContain(UNREADABLE);
  });

  it("names each stored number that could not be used", () => {
    answers["/api/limits/settings"] = { ...BODY, unread: ["Cases in one evaluation: the stored number can't be used, so the starting value holds"] };
    expect(page()).toContain("so the starting value holds.");
    answers["/api/limits/settings"] = BODY;
    expect(page()).not.toContain("data-unread=");
  });
  it("somebody without the whole view gets the apps only, and Saros's own page is not even asked for", () => {
    me.permissions = [];
    answers["/api/limits/apps"] = { ...APPS, scoped: true };
    const out = page();
    expect(asked).toEqual(["/api/limits/apps"]);
    expect(out).toContain("SAST");
    expect(out).not.toContain("Defaults");
  });
  it("a refused read of Saros's own limits (403) shows the apps too", () => {
    answers["/api/limits/settings"] = new ApiError({ status: 403, method: "GET", path: "/api/limits/settings", text: "no", unavailable: false });
    answers["/api/limits/apps"] = APPS;
    expect(page()).toContain("Help bot");
  });
  it("?app= asks for that app alone and shows it open", () => {
    params.q = "app=sast";
    answers["/api/limits/apps?app=sast"] = { ...APPS, apps: [app()] };
    expect(page()).toContain("Tokens a day");
  });
  it("an app says which money limit it reaches first, and what is used; no restart where nothing can start again", () => {
    const a = appsOf(APPS).apps[0];
    expect(lowestOf(a)?.key).toBe("usd_per_day");
    const html = renderToStaticMarkup(createElement(AppCard, { app: a, open: true, onToggle: () => {}, mayIam: false, onEdit: () => {}, onRestart: () => {} }));
    expect(html).not.toContain("Start counting again");
    expect(html.replace(/<!-- -->/g, "").replace(/<[^>]+>/g, "")).toContain("Reached first: $100 a day, $12.50 used");
    expect(usedWords(a.limits[1])).toBe("Not known");
  });
  it("whoever can't see an app's runs reads its numbers, and that what it used is hidden", () => {
    const one = APPS.apps[0] as unknown as { limits: Record<string, unknown>[] };
    const hidden = { used: null, left: null, reached: null, room_at: null, resets_at: null, uncounted: null, runs_hidden: true };
    const a = appsOf({ ...APPS, apps: [{ ...one, runs_hidden: true, limits: one.limits.map((l) => ({ ...l, ...hidden })) }] }).apps[0];
    const said = renderToStaticMarkup(createElement(AppCard, { app: a, open: true, onToggle: () => {}, mayIam: false, onEdit: () => {}, onRestart: () => {} })).replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'");
    expect(said).toContain("$100");
    expect(said).toContain("You can't see its runs");
    for (const never of ["Not known", "Limit reached", " left", "$0"]) expect(said).not.toContain(never);
  });
  it("a reached limit says so, when there is room again, the raise in force and what is not counted, and its count can start again", () => {
    const body = { ...APPS.apps[0], counting_since: "2026-12-23T06:40:00Z" } as Record<string, unknown>;
    body.limits = [{ ...(body.limits as object[])[0], used: 160, reached: true, room_at: "2026-12-24T06:40:00Z", raised_to: 150, uncounted: 2, restartable: true }];
    const draw = (over: object) => text(createElement(AppCard, { app: appsOf({ ...APPS, apps: [{ ...body, ...over }] }).apps[0], open: true, onToggle: () => {}, mayIam: false, onEdit: () => {}, onRestart: () => {} }));
    const out = draw({});
    for (const s of ["Limit reached", "$150", "Raised for now from $100", "Room again 24 Dec 2026", "2 with no price, not counted", "Counting dollars since 23 Dec 2026", "Start counting again"]) expect(out).toContain(s);
    expect(draw({ may_edit: false })).not.toContain("Start counting again");
  });
  it("Technical is folded with its count; a search finds what is inside; only-what-differs hides the fixed", () => {
    const inside = [row({ key: "a", name: "Prices read every", group: "inside" }), row({ key: "b", name: "Database connections", group: "inside", editable: false, may_edit: false, fixed: "Matched to the database." })];
    const s = settingsOf({ ...BODY, limits: [...BODY.limits, ...inside], groups: [...BODY.groups, { id: "inside", label: "Technical" }] });
    const folded = text(createElement(GroupCard, { group: grouped(s, "", false).at(-1)!, open: false, onToggle: () => {}, onEdit: () => {} }));
    expect(folded).toContain("Technical 1 can be changed, 1 fixed");
    expect(folded).not.toContain("Database connections");
    expect(OPEN_FIRST).not.toContain("inside");
    expect(grouped(s, "matched database", false).map((g) => [g.id, g.limits.length])).toEqual([["inside", 1]]);
    expect(grouped(s, "", true).flatMap((g) => g.limits).every((l) => l.editable)).toBe(true);
  });
  it("offers a change only where this person may make it", () => {
    const a = appsOf(APPS).apps[0];
    expect(a.limits.map((l) => mayChange(a, l, false))).toEqual([true, true, false, false]);
    expect(a.limits.map((l) => mayChange(a, l, true))).toEqual([true, true, true, false]);
    expect(a.limits.map((l) => mayChange({ ...a, mayEdit: false }, l, false))).toEqual([false, false, false, false]);
  });
});

describe("an app's own page", () => {
  it("says what waits on a limit, with a link to the request, and nothing when nothing waits", () => {
    const one = appsOf({ apps: [app()] }).apps[0];
    expect(renderToStaticMarkup(createElement(WaitingLimits, { app: one }))).toBe("");
    one.limits[0].waiting = { change: "pc-9", by: "Ana Roy", value: 250, act: "", request: false };
    const html = renderToStaticMarkup(createElement(WaitingLimits, { app: one }));
    expect(html).toContain("pc-9");
    expect(text(createElement(WaitingLimits, { app: one }))).toContain("Dollars a day Waiting: $250");
  });

  it("limits that can't be read are said as that, and any save sets them again", () => {
    const agent = { id: "sast", grants: [], gate_at: "", injection: "block", models: [], fallbacks: [], limits: {}, limits_unread: true } as unknown as AttachedRow;
    const said = policyRows(agent, null, "", null).find(([k]) => k === "Limits")![1];
    expect(text(createElement("div", null, said))).toContain("Can't be read, so its calls are refused");
    const draft = { grants: [], gate_at: "", injection: "block", secret_name: "", limits: {} };
    expect(attachedSplit(agent, draft).reviewed).toEqual({ limits: {} });
    expect(attachedSplit({ ...agent, limits_unread: false }, draft).reviewed).toEqual({});
    const rows = appPolicyRows("chatbot", { data_class: "internal", models: [], rate_per_minute: null, budget: null, knowledge_stores: [] } as unknown as Parameters<typeof appPolicyRows>[1], null, null, ["budget"]);
    expect(rows.find(([k]) => k === "Budget")![1]).toContain("Can't be read");
    expect(rows.find(([k]) => k === "Requests a minute")![1]).not.toContain("Can't be read");
    const now = unreadApp("bot", "Help bot", "application", true);
    expect(now.limits.every((l) => mayChange(now, l, false))).toBe(true);
    expect(policyChange(now, "budget", null, "day")).toEqual({ proposed: { budget: null }, read: { budget: null } });
  });

  it("a tool limit a person set can be removed, and its change reads in words", () => {
    const [l] = settingsOf({ ...BODY, limits: [row({ key: "tool_rule:tb-1", removable: true, source: "set" })] }).limits;
    expect(l.removable).toBe(true);
    const words = restartField("tool_budget", "rule")!.words;
    const rule = { workload_id: "*", tool: "desk.*", metric: "calls", window_kind: "day", amount: 2000 };
    expect(words(rule)).toBe("2,000 tool calls of desk.* a day, for every app");
    expect(words(null)).toBe("removed");
  });
});
