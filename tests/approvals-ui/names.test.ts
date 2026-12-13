import { describe, expect, it } from "vitest";
import { serviceItems } from "@/components/inbox/model";
import { measureLabel, usedLine } from "@/components/budget-holds-parts";
import { served } from "./i2-inbox";

/* W-approvals-ui-10, -12, W3-approvals-ui-20: names and measure words as the service sends them. */

describe("who asked", () => {
  it("a use case row shows the served asked_by name (approvals/inbox.py `_register_names`), with no list read under it", () => {
    const [item] = serviceItems([served("use_case", "uc-1", { asked_by: { sub: "s1", email: "lead@example.com", name: "Team Lead" } })]);
    expect(item.asked_by?.name).toBe("Team Lead");
  });
});

describe("a native hold's measure", () => {
  it("reads a plain measure word, and the title is the service's own", () => {
    expect(measureLabel("cost_usd")).not.toContain("_");
    expect(measureLabel("cost_usd")).not.toBe("cost usd");
    expect(usedLine({ measure: "cost_usd", used: 1.2, limit: 1 } as never)).not.toContain("cost_usd");
    const [hold] = serviceItems([served("budget_hold", "h1", { title: "Run r1 paused at a budget: spent $1.20 of $1.00", detail: { limit: 1, used: 1.2, scope: "run" } })]);
    expect(hold.title).toBe("Run r1 paused at a budget: spent $1.20 of $1.00");
  });
});
