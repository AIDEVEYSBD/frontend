import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { ESTATE_WINDOWS, estateShapeError } from "@/components/security/estate-shape";
import { WINDOWS } from "@/components/window-pick";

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

  it("loads without the control room: this file and the shape module import neither components/control.tsx nor React (W3-security-ui-06)", () => {
    const me = readFileSync("tests/security-ui/estate-shape.test.ts", "utf8");
    // Every module a file loads: `from "x"`, `import("x")` and a bare `import "x"`.
    const imports = (src: string) => [...src.matchAll(/(?:from|import\(|^import)\s*["']([^"']+)["']/gm)].map((m) => m[1]);
    const isControl = (m: string) => /(^|\/)control(\.tsx)?$/.test(m);
    expect(imports(me).filter(isControl)).toEqual([]);
    const shape = readFileSync("components/security/estate-shape.ts", "utf8");
    expect(shape).not.toMatch(/^\s*["']use client["']/m);
    expect(imports(shape).filter((m) => m === "react" || isControl(m))).toEqual([]);
    expect(shape).toMatch(/^import type \{ Win \} from "@\/components\/window-pick";$/m);
  });

  it("checks the same windows the picker offers", () => {
    expect([...ESTATE_WINDOWS]).toEqual(WINDOWS.map((w) => w.id));
  });

  it("is what the page checks before it draws", async () => {
    const src = readFileSync("components/control.tsx", "utf8");
    expect(src).toContain('import { estateShapeError } from "./security/estate-shape";');
    expect(src).toMatch(/const shapeError = a\.state === "ok" \? estateShapeError\(a\.data\) : "";\s*if \(a\.state === "ok" && !shapeError\) \{\s*setRaw\(a\.data\)/);
  });
});

describe("downloads from an API address (W-security-ui-V2-07)", () => {
  it("are plain anchors with download, never a prefetching Next link", async () => {
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { createElement } = await import("react");
    const { DownloadLink } = await import("@/components/security/download-link");
    const html = renderToStaticMarkup(createElement(DownloadLink, { href: "/api/logs", children: "Download NDJSON" }));
    expect(html).toMatch(/^<a href="\/api\/logs" download=""/);
    expect(html).toContain("bg-raise");
  });

  it("no Button in this team's pages links to an API address (a Button href is a Next link)", async () => {
    const fs = await import("node:fs");
    const files = ["components/control.tsx", "components/security/download-link.tsx", "components/finops.tsx", "components/guardian.tsx", "components/policy.tsx", "components/compliance.tsx", "components/run-limits.tsx", "components/guardrails.tsx"];
    for (const f of files) {
      const src = fs.readFileSync(f, "utf8");
      expect(src.match(/<Button[^>]*href=\{?[`"]\/api\//g) ?? [], f).toEqual([]);
    }
  });
});
