import { describe, expect, it } from "vitest";
import { estateShapeError } from "@/components/control";

/** GET /api/control is drawn only when it carries what the page draws: every window's figures, overall and per agent.
    A short answer is said in a line, never crashed on (the page once fell over reading "7d" of an answer without windows). */

const WINS = ["24h", "7d", "30d", "90d", "all"];
const win = { totals: { runs: 0, cost: 0, unpricedCalls: 0, tokens: 0, denials: 0, kills: 0, avgMs: null, gatesAnswered: 0 }, days: [], models: [], latency: null };
const agentWin = { runs: 0, avgMs: null, cost: 0, unpricedCalls: 0, tokens: 0, models: [] };
const estate = (over: Record<string, unknown> = {}) => ({
  windows: Object.fromEntries(WINS.map((w) => [w, win])),
  agents: [{ id: "a", byWindow: Object.fromEntries(WINS.map((w) => [w, agentWin])) }],
  ...over,
});

describe("the estate answer's shape", () => {
  it("draws a whole answer", () => {
    expect(estateShapeError(estate())).toBe("");
    expect(estateShapeError(estate({ agents: [] }))).toBe("");
  });

  it("says what is missing instead of crashing", () => {
    expect(estateShapeError(null)).toBe("GET /api/control answered with something that is not the estate");
    expect(estateShapeError({ agents: [] })).toBe("GET /api/control answered without the figures for 24h, 7d, 30d, 90d, all");
    const { "30d": _gone, ...rest } = estate().windows;
    void _gone;
    expect(estateShapeError(estate({ windows: rest }))).toBe("GET /api/control answered without the figures for 30d");
    expect(estateShapeError(estate({ agents: undefined }))).toBe("GET /api/control answered without its list of agents");
    expect(estateShapeError(estate({ agents: [{ id: "a", byWindow: { "7d": agentWin } }, { id: "b" }] }))).toBe(
      "GET /api/control answered without every window's figures for 2 agents",
    );
  });

  it("is what the page checks before it draws", async () => {
    const src = (await import("node:fs")).readFileSync("components/control.tsx", "utf8");
    expect(src).toMatch(/const shapeError = a\.state === "ok" \? estateShapeError\(a\.data\) : "";\s*if \(a\.state === "ok" && !shapeError\) \{\s*setRaw\(a\.data\)/);
  });
});

describe("downloads from an API address (W-security-ui-V2-07)", () => {
  it("are plain anchors with download, never a prefetching Next link", async () => {
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { createElement } = await import("react");
    const { DownloadLink } = await import("@/components/control");
    const html = renderToStaticMarkup(createElement(DownloadLink, { href: "/api/logs", children: "Download NDJSON" }));
    expect(html).toMatch(/^<a href="\/api\/logs" download=""/);
    expect(html).toContain("bg-raise");
  });

  it("no Button in this team's pages links to an API address (a Button href is a Next link)", async () => {
    const fs = await import("node:fs");
    const files = ["components/control.tsx", "components/finops.tsx", "components/guardian.tsx", "components/policy.tsx", "components/compliance.tsx", "components/run-limits.tsx", "components/guardrails.tsx"];
    for (const f of files) {
      const src = fs.readFileSync(f, "utf8");
      expect(src.match(/<Button[^>]*href=\{?[`"]\/api\//g) ?? [], f).toEqual([]);
    }
  });
});
