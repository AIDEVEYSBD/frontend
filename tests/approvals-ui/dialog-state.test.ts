import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { emptyTitle, focusFallback, keptTicks } from "@/components/inbox/inbox-page";

/* W-approvals-ui-52, -55, -58, -62, -65, -36 (inbox part): what the page keeps while a dialog is open. */

describe("the opened item", () => {
  it("keeps the gate record it was opened on (the dialog renders from what was opened, not the polled read)", () => {
    const src = readFileSync("components/inbox/inbox-page.tsx", "utf8");
    expect(src).toContain("gates={[opened.gate]}");
    expect(src).not.toMatch(/gates=\{\[read\./);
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
    expect(readFileSync("components/inbox/inbox-page.tsx", "utf8").match(/af-list af-list-tall/g)).toHaveLength(1);
    expect(readFileSync("components/inbox/answered.tsx", "utf8").match(/af-list af-list-tall/g)).toHaveLength(1);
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
