import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: () => {} }), useSearchParams: () => new URLSearchParams() }));

import { RowOf } from "@/components/block-boundary";
import { DrillTable } from "@/components/drill";

/** One bad record costs its own place, never the list. What a boundary does in a browser is walked there; this holds the table's cells. */
describe("a list with one bad row", () => {
  it("keeps the row, says which value could not be read, and draws the others", () => {
    const rows = [{ id: "a", at: "2026-12-23" }, { id: "b", at: null as unknown as string }, { id: "c", at: "2026-12-24" }];
    const html = renderToStaticMarkup(h(DrillTable<(typeof rows)[number]>, { rows, keyOf: (r) => r.id, columns: [{ label: "Id", cell: (r) => r.id }, { label: "At", cell: (r) => r.at.slice(5) }] }));
    expect(html.match(/<tr/g)).toHaveLength(4);
    expect(html).toContain("could not be read");
    expect(html).toContain("12-24");
  });
  it("a good row is drawn as it is, with nothing round it", () => {
    expect(renderToStaticMarkup(h(RowOf, { what: "This run", draw: () => "fine" }))).toBe("fine");
  });
});

describe("the estate's figures with a part missing", async () => {
  const { figuresOf, leaders, rankAgents, rankPeople, rankTools } = await import("@/components/overview-data");
  const whole = () => ({
    runs: { total: 1, by_state: { completed: 1 } }, spend: { cost_usd: 1, unpriced_calls: 0, unpriced_models: [] }, now: { waiting: 0 }, trend: { failed: [0] },
    rank: { agents: [{ id: "a", name: "A", runs: 1, cost_usd: 1 }, { id: "b", name: "B", runs: 1, cost_usd: 1 }], people: [{ key: "p", name: "P", kind: "person", runs: 1, cost_usd: 1 }, { key: "q", name: "Q", kind: "person", runs: 1, cost_usd: 1 }], tools: [{ tool: "t", calls: 1, ms: 1 }, { tool: "u", calls: 1, ms: 1 }] },
  });
  it("names the part, so the page says it and stays", () => {
    expect(figuresOf(whole()).runs.total).toBe(1);
    for (const cut of ["runs.total", "runs.by_state", "spend", "now", "trend.failed", "rank.agents", "rank.people", "rank.tools"]) {
      const f = whole() as Record<string, any>;
      const [a, b] = cut.split(".");
      if (b) f[a][b] = null;
      else f[a] = null;
      expect(() => figuresOf(f), cut).toThrow(cut);
    }
  });
  it("a row without its name stays in the ranking", () => {
    const f = whole() as Record<string, any>;
    f.rank.agents[0].name = null; f.rank.people[0].name = null; f.rank.tools[0].tool = null;
    const g = figuresOf(f);
    expect([rankAgents(g, "runs"), rankPeople(g, "runs"), rankTools(g, "calls")].map((r) => leaders(r).of)).toEqual([2, 2, 2]);
    expect(leaders(rankPeople(g, "runs")).top.map((r) => r.label)).toContain("name could not be read");
  });
});

describe("a figure the answer left out", () => {
  it("is said, never zero", async () => {
    const { figuresLack, fmtCount, fmtMoney, fmtMs } = await import("@/components/overview-data");
    for (const f of [fmtCount, fmtMoney, fmtMs]) expect(f(null as never)).toBe("could not be read");
    expect(figuresLack({ refusals: { total: null } } as never, ["refusals.total", "firings.total"])).toBe("GET /api/estate answered without refusals.total, firings.total");
    expect(figuresLack({ refusals: { total: 0 } } as never, ["refusals.total"])).toBe("");
  });
});
