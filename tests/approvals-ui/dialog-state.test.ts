import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { emptyTitle, focusFallback, keptTicks, openedFor } from "@/components/inbox/inbox-page";
import { gateOf } from "@/lib/api/l5";
import { serviceItems } from "@/components/inbox/model";
import type { SourceState } from "@/lib/api/approvals-ui";

/* W-approvals-ui-52, -55, -58, -62, -65, -36 (inbox part): what the page keeps while a dialog is open. */

const [gateItem] = serviceItems([{ kind: "run_gate", id: "r1", title: "Gate" }]);
const ok: SourceState = { kinds: ["run_gate"], label: "Run gates", path: "/api/approvals", state: "ok", message: "" };

describe("the opened item", () => {
  it("takes the gate's own record from the read when it opens, and keeps it (the dialog renders from what was opened)", () => {
    const gate = gateOf({ run: "r1", agent: "a", node: "n", shape: "decision" });
    const opened = openedFor(gateItem, { gates: { r1: gate }, holds: {}, sources: [ok] });
    expect(opened.gate).toBe(gate);
    const src = readFileSync("components/inbox/inbox-page.tsx", "utf8");
    expect(src).toContain("gates={[opened.gate]}");
    expect(src).not.toMatch(/gates=\{\[read\.gates/);
  });
  it("a gate missing from the read opens the reason modal: the failed list's sentence, or that it may be answered", () => {
    expect(openedFor(gateItem, { gates: {}, holds: {}, sources: [{ ...ok, state: "failed", message: "the run store did not answer" }] }).missing).toBe("the run store did not answer");
    expect(openedFor(gateItem, { gates: {}, holds: {}, sources: [ok] }).missing).toContain("may have been answered or timed out");
    expect(readFileSync("components/inbox/answer-dialog.tsx", "utf8")).toMatch(/export function MissingDialog[\s\S]*href=\{pageHref\(i\)\}/);
  });
});

describe("ticks and focus", () => {
  it("after a read drops a ticked item, the ticks and the count are the same items", () => {
    const kept = keptTicks(new Set(["run_gate:r1", "peer:p1"]), [{ kind: "peer", id: "p1" }]);
    expect([...kept]).toEqual(["peer:p1"]);
    const same = new Set(["peer:p1"]);
    expect(keptTicks(same, [{ kind: "peer", id: "p1" }])).toBe(same);
  });
  it("focus goes to the first row's Answer, else the list, when the opener has gone", () => {
    const body = {};
    const first = { name: "first answer" };
    const list = { querySelector: (sel: string) => (sel === ".af-inbox-open" ? first : null) };
    expect(focusFallback({ isConnected: false }, body, list)).toBe(first);
    expect(focusFallback(body as never, body, list)).toBe(first);
    expect(focusFallback({ isConnected: false }, body, { querySelector: () => null })).toEqual({ querySelector: expect.any(Function) });
    expect(focusFallback({ isConnected: true }, body, list)).toBeNull();
  });
  it("both tables carry the tall list class", () => {
    expect(readFileSync("components/inbox/inbox-page.tsx", "utf8").match(/af-list af-list-tall/g)).toHaveLength(2);
  });
});

describe("empty inbox", () => {
  it("says 'None you can see' when the service scoped the inbox and nothing is left, else 'Nothing is waiting'", () => {
    expect(emptyTitle("mine", true, false)).toBe("None you can see");
    expect(emptyTitle("mine", false, false)).toBe("Nothing is waiting for you");
    expect(emptyTitle("others", null, false)).toBe("Nothing is waiting on others");
    expect(emptyTitle("mine", true, true)).toBe("Nothing is waiting for you");
  });
});
