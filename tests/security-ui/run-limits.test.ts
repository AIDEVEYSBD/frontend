import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { LimitsList, saveLimit } from "@/components/security/limits";
import { limitsOf } from "@/lib/api/security-ui";
import { RunLimitsPanel, stoppedBy, type LimitEntry, type RunSpec } from "@/components/run-limits";
import { runRecordView } from "@/components/runs";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { answer, html, isOff, stubFetch, textOf } from "./harness";

/** Run limits on /guardian over pipeline's limits routes (contracts/05 §2.4, contracts/16 §4), stubbed with recorded answers. */

const me = vi.hoisted(() => ({ permissions: ["view", "configure"] as string[] }));
vi.mock("@/lib/use-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/use-session")>()),
  useSession: () => ({ session: { appRoles: me.permissions.includes("configure") ? ["administrator"] : ["auditor"], permissions: me.permissions }, loaded: true, failure: null, can: (x: string) => me.permissions.includes(x), signOut: async () => {} }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  me.permissions = ["view", "configure"];
});

/** GET /api/limits as contracts/05 §2.4 gives it: LimitView with standing, a tool column (contracts/16 §4). */
const RECORDED = {
  items: [
    { id: "lim-1", scope_kind: "deployment", scope_ref: "", metric: "cost_usd", tool: "", window_type: "rolling", window: "day", amount: 50, action: "hold", unpriced: "refuse", code: "over_budget", source: "console", disabled_at: null, standing: { used: null, amount: 50, window_start: "2026-12-09T08:00:00Z", resets_at: null } },
    { id: "lim-2", scope_kind: "workload", scope_ref: "sast", metric: "tool_calls", tool: "repo.scan", window_type: "rolling", window: "day", amount: 200, action: "refuse", unpriced: "refuse", code: "tool_budget", source: "console", disabled_at: null, standing: { used: 12, amount: 200, window_start: "2026-12-09T08:00:00Z", resets_at: "2026-12-10T08:00:00Z" } },
  ],
  scoped: false,
};

const list = () => html(createElement(LimitsList, { ...limitsOf(RECORDED)!, onEdit: () => {} }));

describe("run limits", () => {
  it("a limit with used: null shows \"unknown\", never 0", () => {
    const row = list().match(/<tr[^>]*data-limit="lim-1"[\s\S]*?<\/tr>/)?.[0] ?? "";
    expect(textOf(row)).toContain("unknown / $50");
    expect(textOf(row)).not.toMatch(/\$0\b|\b0 \//);
  });

  it("the edit modal posts the limit", async () => {
    const asked = stubFetch(() => answer(200, { ...RECORDED.items[0], amount: 80 }));
    const l = limitsOf(RECORDED)!.items[0];
    await expect(saveLimit(l, { amount: "80", action: "hold", disabled: false })).resolves.toBe("saved");
    expect(asked).toEqual([{ url: "/api/limits/lim-1", method: "PATCH", body: { amount: 80 } }]);
    await expect(saveLimit(l, { amount: "50", action: "hold", disabled: false })).resolves.toBe("unchanged");
    expect(asked).toHaveLength(1);
  });

  it("a refused edit says the service's sentence with its door", async () => {
    stubFetch(() => answer(400, { error: "amount must be greater than 0", field: "amount" }));
    await expect(saveLimit(limitsOf(RECORDED)!.items[0], { amount: "-1", action: "hold", disabled: false })).rejects.toMatchObject({ status: 400, text: "amount must be greater than 0" });
  });

  it("the auditor sees no enabled edit", () => {
    me.permissions = ["view"];
    const buttons = list().match(/<(?:button|a)[^>]*>(?:(?!<\/(?:button|a)>)[\s\S])*Edit(?:(?!<\/(?:button|a)>)[\s\S])*<\/(?:button|a)>/g) ?? [];
    expect(buttons).toHaveLength(2);
    expect(buttons.every((b) => isOff(b) && b.includes("Needs the &quot;configure&quot; permission"))).toBe(true);
  });

  it("a tool limit shows its tool", () => {
    const row = list().match(/<tr[^>]*data-limit="lim-2"[\s\S]*?<\/tr>/)?.[0] ?? "";
    expect(row).toContain('data-tool="repo.scan"');
    expect(textOf(row)).toContain("tool calls · tool repo.scan");
    expect(textOf(row)).toContain("12 / 200");
  });

  it("an empty scoped answer says none you can see", () => {
    expect(textOf(html(createElement(LimitsList, { items: [], scoped: true, onEdit: () => {} })))).toBe("None you can see.");
  });
});

describe("a run error withheld from a reader without replay.read (W3-security-ui-23)", () => {
  // Engine's withheld_record output, as access-ui recorded it (tests/access-ui/fixtures/withheld-run.json).
  const FIX = JSON.parse(readFileSync(join(__dirname, "..", "access-ui", "fixtures", "withheld-run.json"), "utf8")) as { withheld: { record: Record<string, unknown> } };
  const SPEC: RunSpec = { body: null, from: "none", loading: false, agentDigest: "", runDigest: "", system: "scan-agent" };
  const withheld = { withheld: "needs replay.read" };
  const budgetEntry = (detail: unknown) => ({ id: "e9", t: 1, kind: "denied", detail, data: { control: "budget" } }) as unknown as LimitEntry;

  it("stoppedBy names no stop reason for a non-string error or entry detail, and never throws", () => {
    expect(FIX.withheld.record.error).toEqual(withheld);
    expect(stoppedBy(FIX.withheld.record.error, [])).toBeNull();
    expect(stoppedBy(withheld, [budgetEntry(withheld)])).toBeNull();
    expect(stoppedBy(null, [])).toBeNull();
    // A string reason is still read.
    expect(stoppedBy("run exceeded its budget of 40 tool calls", [])?.kind).toBe("tool_calls");
  });

  it("RunLimitsPanel renders a withheld error and says why it stopped is withheld, never [object Object]", () => {
    const view = runRecordView(FIX.withheld.record as never);
    const out = textOf(html(createElement(RunLimitsPanel, { runId: "run-w1", spec: SPEC, facts: view.facts, entries: [budgetEntry(withheld)], error: FIX.withheld.record.error as { withheld: string }, live: false, open: true })));
    expect(out).toContain("Why it stopped is withheld: content needs the replay.read permission");
    expect(out).not.toContain("[object Object]");
    expect(out).not.toContain("needs replay.read\"");
  });

  it("a string error that names no limit says nothing about withheld content", () => {
    const view = runRecordView(FIX.withheld.record as never);
    const out = textOf(html(createElement(RunLimitsPanel, { runId: "run-w1", spec: SPEC, facts: view.facts, entries: [], error: "the agent crashed", live: false, open: true })));
    expect(out).not.toContain("withheld");
  });
});

describe("GET /api/limits as the I2 service serves it (W3-security-ui-27)", () => {
  const recorded = JSON.parse(readFileSync(join(__dirname, "fixtures", "i2", "limits.json"), "utf8")) as { request: string; status: number; body: { items: Record<string, unknown>[] } };
  const read = limitsOf(recorded.body)!;
  const row = (h: string, id: string) => h.slice(h.indexOf(`data-limit="${id}"`), h.indexOf("</tr>", h.indexOf(`data-limit="${id}"`)));
  const draw = (items = read.items) => html(createElement(LimitsList, { items, scoped: false, onEdit: () => {} }));

  it("reads code and a numeric amount from each recorded limit", () => {
    expect([recorded.request, recorded.status]).toEqual(["GET /api/limits", 200]);
    expect(read.items).toHaveLength(4);
    expect(read.items.map((l) => l.code)).toEqual(["over_budget", "over_budget", "tool_budget", "token_limit"]);
    expect(read.items.every((l) => typeof l.amount === "number")).toBe(true);
  });

  it("draws a disabled limit as disabled, never unknown or 0", () => {
    const off = read.items.find((l) => l.disabled)!;
    expect(off.standing).toBeNull();
    const text = textOf(row(draw(), off.id));
    expect(text).toContain("disabled");
    expect(text).not.toMatch(/unknown|\b0 \//);
    expect(row(draw(), off.id)).toContain('data-used="disabled"');
  });

  it("draws the code beside its action, and a tool limit names its tool", () => {
    const tool = read.items.find((l) => l.tool)!;
    const text = textOf(row(draw(), tool.id));
    expect(text).toContain("tool repo.scan");
    expect(text).toContain("refuse tool_budget");
    expect(textOf(row(draw(), read.items[0].id))).toMatch(/\$0(\.0+)? \/ \$50(\.0+)?/);
  });

  it("draws a used the service could not count as unknown (the recorded requests limit with used null)", () => {
    const counted = read.items.find((l) => l.metric === "requests")!;
    const unknown = { ...counted, standing: { ...counted.standing!, used: null } };
    const h = row(draw([unknown]), unknown.id);
    expect(textOf(h)).toContain("unknown / 200");
    expect(h).toContain('data-used="unknown"');
  });
});
