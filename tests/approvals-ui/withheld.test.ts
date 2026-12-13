import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import type { Root } from "react-dom/client";

vi.mock("@/components/drill", () => import("./support"));

/* W3-approvals-ui-05: a gate served to a reader without replay.read (governance/runs.py `withheld_gate`, I2 runs.py:472-479)
   shows one short withheld line in place of each withheld field, keeps who, when, the approvers and the shape, and never
   prints "[object Object]" or the marker itself. The inbox row's title, which approvals builds with Python's `str()`, is
   read the same way. */

import { ApproveDialog, useGates, type GatesRead } from "@/components/approve";
import { openItem } from "@/lib/api/approvals-ui";
import { mount, pass, stage, unstage } from "./mount";
import { gateOf } from "@/lib/api/l5";
import { clearWithheld, shownText, withheldText } from "@/lib/gates";
import { answeredOf, serviceItems } from "@/components/inbox/model";
import { html, textOf } from "./support";
import { served } from "./i2-inbox";

const WITHHELD = { withheld: "needs replay.read" };
const LINE = "Content withheld: needs replay.read";

/** A waiting gate (`PendingGate`) as `_gate` builds it. */
const GATE = {
  run: "run-w1",
  agent: "claims-bot",
  node: "pay",
  asks: "Pay out claim 8812 (EUR 14,200)?",
  shape: "verdicts",
  verdicts: ["approve", "reject"],
  items: [{ index: 0, item: { id: "c-8812", title: "Claim 8812", amount: 14200 } }],
  approvers: ["claims:reviewer"],
  waiting_since: "2026-12-11T09:00:00Z",
  deadline: "2026-12-11T11:00:00Z",
  decided: { amount: 14200 },
  evidence: {
    decided: { amount: 14200 },
    presented: { claim: "8812" },
    tainted_by: ["retrieval.search"],
    trail: [{ id: "e1", t: 1, kind: "tool", node: "lookup", title: "lookup_claim", detail: "claim 8812 found", summary: "EUR 14,200", tainted: false }],
  },
  started_by: { sub: "s-1", email: "starter@example.com", name: "Starter" },
};

/** `withheld_gate(gate)`, field for field. */
function withheld(gate: typeof GATE): Record<string, unknown> {
  const evidence = gate.evidence;
  const trail = evidence.trail.map((t) => ({ ...t, title: String(t.kind || ""), detail: WITHHELD, summary: WITHHELD }));
  return { ...gate, asks: WITHHELD, items: gate.items.map((i) => ({ ...i, item: WITHHELD })), decided: WITHHELD, evidence: { ...evidence, decided: WITHHELD, presented: WITHHELD, trail } };
}

const readings = { "run-w1": { can_answer: false, why_not: "You may not read this gate's content.", nobody_can_answer: false, nobody_why: null } };

describe("a gate whose content is withheld", () => {
  it("shows the withheld line for each withheld field, and keeps who, when, approvers and shape", () => {
    const g = clearWithheld(gateOf(withheld(GATE)));
    expect(g.asks).toBe(LINE);
    expect(g.items.map((i) => i.title)).toEqual([LINE]);
    expect(g.evidence.trail.map((t) => t.detail)).toEqual([LINE]);
    expect(g.evidence.presented).toEqual({});
    expect(g.decided).toEqual({});
    expect(g.warning).toBe(LINE);
    expect(g.approvers).toEqual(["claims:reviewer"]);
    expect(g.shape).toBe("verdicts");
    expect(g.waiting_since).toBe("2026-12-11T09:00:00Z");
    const m = html(createElement(ApproveDialog, { gates: [g], readings, onClose() {}, onAnswered() {} }));
    const t = textOf(m);
    expect(t).toContain(LINE);
    expect(t).not.toContain("[object Object]");
    expect(t).not.toContain('{"withheld"');
    // Every "withheld:" on screen is the one line, never the marker's own key.
    expect(t.match(/withheld:/g)?.length).toBe(t.match(/Content withheld: needs replay\.read/g)?.length);
  });

  it("a gate with nothing withheld comes back as it was", () => {
    const g = gateOf(GATE);
    expect(clearWithheld(g)).toBe(g);
  });

  it("the reason is kept: a reader that passed the marker through String() would lose it", () => {
    expect(withheldText(WITHHELD)).toBe(LINE);
    expect(withheldText("[object Object]")).toBe("Content withheld");
    expect(withheldText('{"withheld": "needs replay.read"}')).toBe(LINE);
    expect(withheldText("Pay it?")).toBeNull();
    expect(shownText({ a: 1 })).toBe('{"a":1}');
  });
});

describe("the inbox row and the answered list", () => {
  it("a run gate titled with the marker as Python's str() writes it reads as withheld", () => {
    const [i] = serviceItems([served("run_gate", "run-w1", { title: "{'withheld': 'needs replay.read'}" })]);
    expect(i.title).toBe(LINE);
    const [a] = answeredOf([{ kind: "run_gate", id: "run-w1:4", title: "{'withheld': 'needs replay.read'}", answered_at: "2026-12-11T10:00:00Z", approved: true }]);
    expect(a.title).toBe(LINE);
  });
});

/* V1-02 (w3-approvals-ui-verify-1 N2): the two real paths a withheld gate reaches the dialog by, with nothing cleared by
   the test itself. Each is fed `GET /api/approvals` as I2 serves it to a reader without replay.read (`withheld_gate`),
   and the dialog is drawn from what the path hands over. */
describe("the dialog paths, fed the served withheld gate", () => {
  let root: Root | null = null;
  const servedList = { pending: [withheld(GATE)], closed: [] };
  const stubApprovals = () =>
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const ok = url.split("?")[0] === "/api/approvals";
      return new Response(JSON.stringify(ok ? servedList : { error: `unexpected ${url}` }), { status: ok ? 200 : 500, headers: { "content-type": "application/json" } });
    });
  const drawn = (g: unknown) => textOf(html(createElement(ApproveDialog, { gates: [g as never], readings, onClose() {}, onAnswered() {} })));
  const shownWithheld = (t: string) => {
    expect(t).toContain(LINE);
    expect(t).not.toContain("[object Object]");
    expect(t).not.toContain('{"withheld"');
  };

  afterEach(() => {
    if (root) act(() => root!.unmount());
    root = null;
    vi.useRealTimers();
    vi.unstubAllGlobals();
    unstage();
  });

  it("useGates hands the dialog the withheld line (the /control and attention path)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    const doc = stage();
    stubApprovals();
    let read: GatesRead | null = null;
    root = mount(doc, () => {
      read = useGates(true, 8000);
      return null;
    });
    await pass(0, (ms) => vi.advanceTimersByTimeAsync(ms));
    const gates = (read as GatesRead | null)?.gates ?? [];
    expect(gates).toHaveLength(1);
    expect(gates[0].asks).toBe(LINE);
    shownWithheld(drawn(gates[0]));
  });

  it("opening a run gate from the inbox hands the dialog the withheld line", async () => {
    stubApprovals();
    const [item] = serviceItems([served("run_gate", "run-w1")]);
    const opened = await openItem(item);
    expect(opened.missing).toBeUndefined();
    expect(opened.gate?.asks).toBe(LINE);
    shownWithheld(drawn(opened.gate));
  });
});
