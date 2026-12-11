import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useControls } from "@/lib/controls-status";
import { answer, page, stubFetch, type Asked } from "./harness";

/**
 * W-security-ui-21: GET /api/controls on the first load of each page that mounts useControls. The pages and how many
 * useControls each mounts on its first render are read from the source (the chips, ControlRef and ControlMark, read
 * nothing; only the control modal opened on a click does). Each page's consumers are then mounted together, as a first
 * load mounts them, and the requests counted. The same file run against I1's lib/controls-status.ts gives the "before"
 * figures in the ledger.
 */

const root = join(__dirname, "..", "..");
const src = (f: string) => readFileSync(join(root, f), "utf8");
const calls = (f: string) => (src(f).match(/\buseControls\(/g) ?? []).length;

/** Page -> the components its first render mounts that call useControls. */
const PAGES: Record<string, string[]> = {
  "/guardrails": ["components/guardrails.tsx"],
  "/policy": ["components/policy-baseline.tsx"],
  "/compliance": ["components/compliance.tsx"],
  "/observability/controls?agent=": ["components/controls-in-force.tsx"],
};

let p: ReturnType<typeof page>;
let asked: Asked[];
beforeEach(() => {
  p = page();
  asked = stubFetch(() => answer(200, { controls: [] }));
});
afterEach(() => p.close());

describe("GET /api/controls per first page load", () => {
  it("the chips read nothing; only the control modal opened on a click reads the controls", () => {
    const ref = src("components/control-ref.tsx");
    expect(calls("components/control-ref.tsx")).toBe(1);
    expect(ref.slice(ref.indexOf("function ControlDetailLive"), ref.indexOf("export function ControlRef"))).toContain("useControls(");
  });

  for (const [path, files] of Object.entries(PAGES)) {
    it(`${path}: one request on first load`, async () => {
      const n = files.reduce((s, f) => s + calls(f), 0);
      expect(n, path).toBe(1);
      p.mount(...Array.from({ length: n }, () => () => (useControls(), null)));
      await p.wait(0);
      expect(asked.filter((a) => a.url === "/api/controls")).toHaveLength(1);
    });
  }

  it("two screens mounted together share one request; a screen mounted after it landed reads afresh", async () => {
    p.mount(
      () => (useControls(), null),
      () => (useControls(), null),
    );
    await p.wait(0);
    expect(asked).toHaveLength(1);
    p.mount(() => (useControls(), null));
    await p.wait(0);
    expect(asked).toHaveLength(2);
  });
});
