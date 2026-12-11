import { describe, expect, it } from "vitest";
import { useCaseFacts, withFacts, serviceItems, holdFacts } from "@/components/inbox/model";
import { measureLabel, usedLine } from "@/components/budget-holds-parts";

/* W-approvals-ui-10, -12: names and measure words as the service sends them. */

describe("who asked", () => {
  it("a use case row shows the served asked_by name, never a list's raw email in its place", () => {
    const [item] = withFacts(
      serviceItems([{ kind: "use_case", id: "uc-1", title: "Use case", asked_by: { sub: "s1", email: "lead@example.com", name: "Team Lead" } }]),
      useCaseFacts([{ id: "uc-1", state: "awaiting_approval", registered_by: "lead@example.com" }]),
    );
    expect(item.asked_by?.name).toBe("Team Lead");
  });
});

describe("a native hold's measure", () => {
  it("reads a plain measure word, and the title is the service's own", () => {
    expect(measureLabel("cost_usd")).not.toContain("_");
    expect(measureLabel("cost_usd")).not.toBe("cost usd");
    const [hold] = holdFacts([{ id: "h1", state: "waiting", run: "r1", measure: "cost_usd", limit: 1, used: 1.2 }]);
    expect(usedLine({ measure: String(hold.detail.measure), used: 1.2, limit: 1 } as never)).not.toContain("cost_usd");
    const [served] = serviceItems([{ kind: "budget_hold", id: "h1", title: "Run r1 paused at a budget: spent $1.20 of $1.00" }]);
    expect(served.title).toBe("Run r1 paused at a budget: spent $1.20 of $1.00");
  });
});
