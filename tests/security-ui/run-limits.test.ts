import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { LimitsList, saveLimit } from "@/components/security/limits";
import { limitsOf } from "@/lib/api/security-ui";
import { answer, html, stubFetch, textOf } from "./harness";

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
    expect(buttons.every((b) => b.includes("disabled=\"\"") && b.includes("Needs the &quot;configure&quot; permission"))).toBe(true);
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
