import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { ScreenerLine } from "@/components/screener-health";
import { TogetherLine } from "@/components/finops";
import { RefusedList, refusalsOf } from "@/components/security/refusals";
import { html, textOf } from "./security-ui/harness";

const line = (health: object) => textOf(html(createElement(ScreenerLine, { health })));

describe("the screener's line", () => {
  it("says a screener that does not answer is not working in this environment, and whom an outage stops", () => {
    const t = line({ implementation: "model_armor", ok: false, fail_closed: true });
    expect(t).toContain("Not working in this environment");
    expect(t).toContain("an outage stops calls in Enforce, not in Monitor and alert");
  });
  it("says one nobody set up is not configured, with no error", () => {
    const t = line({ implementation: "model_armor", ok: false, configured: false, detail: { detail: "boom" } });
    expect(t).toContain("Not configured in this environment");
    expect(t).not.toContain("boom");
  });
});

describe("spend adds up with Saros's own calls", () => {
  const f = (cost_usd: number, calls: number) => ({ cost_usd, calls, unpriced_calls: 0, tokens_in: 0, tokens_out: 0 });
  const s = (own: boolean) => ({ by_agent: [{ agent: "a", ...f(1, 2) }], by_application: [], by_workload: [{ kind: "agent", workload: "a", label: "a", ...f(1, 2) }, ...(own ? [{ kind: null, workload: null, label: "none", ...f(0.5, 1) }] : [])], totals: f(1.5, 3) }) as never;
  it("counts them, and still says when something is missing", () => {
    expect(textOf(html(createElement(TogetherLine, { s: s(true) })))).toMatch(/Saros's own calls \(.*0\.50.*\) together add up/);
    expect(textOf(html(createElement(TogetherLine, { s: s(false) })))).toContain("do not add up");
  });
});

describe("calls refused inside runs", () => {
  it("lists every control that refused, detections or not", () => {
    const read = refusalsOf({ total: 3, entries: [], facets: { control: [{ value: "breaker", count: 2 }, { value: "operator.hold", count: 1 }] } });
    const out = html(createElement(RefusedList, { read, control: "", onPick: () => {} }));
    expect(out.match(/<button/g)).toHaveLength(2);
    expect(out).toContain('data-refused-total="3"');
  });
  it("is an error, never a zero, when the answer has no counts", () => {
    expect(() => refusalsOf({ entries: [] })).toThrow();
  });
});
