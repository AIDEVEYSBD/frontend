import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";

vi.mock("@/components/drill", () => import("./support"));

import { ApproveDialog } from "@/components/approve";
import { gateOf } from "@/lib/api/l5";
import { servedAccess } from "@/lib/gates";
import { button, html, textOf } from "./support";

/* W-approvals-ui-01, -53: the run-gate dialog answers to the service's reading of who may answer (`can_answer`,
   `why_not`, `nobody_can_answer`), never to the person's roles alone; it mounts in the drill modal. */

const GATE = { run: "r-1", agent: "ticket-router", node: "close", asks: "Close ticket INC-1042?", shape: "decision", approvers: ["platform_admin"], deadline: "2026-12-11T09:00:00Z" };
const gate = gateOf(GATE);
const render = (readings: Record<string, unknown>) =>
  html(createElement(ApproveDialog, { gates: [gate], readings: readings as never, onClose() {}, onAnswered() {} }));

describe("the gate dialog follows the service's reading", () => {
  it("the starter rule: can_answer false disables Approve and Refuse and shows why_not in one line", () => {
    const m = render({ "r-1": { can_answer: false, why_not: "You started this run, so a second person answers its gate.", nobody_can_answer: false, nobody_why: null } });
    expect(button(m, "Approve")?.disabled).toBe(true);
    expect(button(m, "Refuse")?.disabled).toBe(true);
    expect(textOf(m)).toContain("You started this run, so a second person answers its gate.");
  });

  it("the author rule: a platform admin who wrote the approved version is barred too (no role pass)", () => {
    const m = render({ "r-1": { can_answer: false, why_not: "You wrote or changed this agent's approved version, so a second person answers.", nobody_can_answer: false, nobody_why: null } });
    expect(button(m, "Approve")?.disabled).toBe(true);
    expect(textOf(m)).toContain("You wrote or changed this agent's approved version");
  });

  it("nobody can answer: buttons off, 'Nobody can answer this' and the person's own reason", () => {
    const m = render({ "r-1": { can_answer: false, why_not: "You started this run.", nobody_can_answer: true, nobody_why: "nobody can answer this item: all barred" } });
    expect(button(m, "Approve")?.disabled).toBe(true);
    expect(button(m, "Refuse")?.disabled).toBe(true);
    expect(textOf(m)).toContain("Nobody can answer this");
    expect(textOf(m)).toContain("You started this run.");
  });

  it("can_answer true leaves the buttons on and says nothing extra", () => {
    const m = render({ "r-1": { can_answer: true, why_not: null, nobody_can_answer: false, nobody_why: null } });
    expect(button(m, "Approve")?.disabled).toBe(false);
    expect(button(m, "Refuse")?.disabled).toBe(false);
  });

  it("without readings (runs, control), the buttons wait for the service's reading instead of deciding by role", () => {
    vi.stubGlobal("fetch", () => new Promise(() => {}));
    const m = html(createElement(ApproveDialog, { gates: [gate], onClose() {}, onAnswered() {} }));
    expect(button(m, "Approve")?.disabled).toBe(true);
    expect(textOf(m)).toContain("Reading who may answer");
    vi.unstubAllGlobals();
  });

  it("mounts in the drill modal (role dialog, aria-modal)", () => {
    const m = render({ "r-1": { can_answer: true, why_not: null, nobody_can_answer: false, nobody_why: null } });
    expect(m).toContain('role="dialog"');
    expect(m).toContain('aria-modal="true"');
  });
});

describe("servedAccess", () => {
  const two = [gate, gateOf({ ...GATE, run: "r-2" })];
  it("a reading that cannot be had leaves the buttons on and says so; a gate the inbox does not list too", () => {
    expect(servedAccess([gate], { state: "failed", message: "the inbox store did not answer." })).toMatchObject({ ok: true, tone: "neutral" });
    expect(servedAccess([gate], { state: "ok", readings: {} }).lines[0]).toContain("does not list this gate");
  });
  it("a batch is barred by any gate the service bars, naming that run", () => {
    const a = servedAccess(two, { state: "ok", readings: { "r-1": { can_answer: true, why_not: null, nobody_can_answer: false }, "r-2": { can_answer: false, why_not: "You started this run.", nobody_can_answer: false } } });
    expect(a).toEqual({ ok: false, tone: "warn", lines: ["r-2: You started this run."] });
  });
  it("an unlisted or unread gate ahead of a barred gate does not switch the buttons on (verify-1 D1)", () => {
    const barred = { can_answer: false, why_not: "You started this run.", nobody_can_answer: false };
    expect(servedAccess(two, { state: "ok", readings: { "r-2": barred } })).toEqual({ ok: false, tone: "warn", lines: ["r-2: You started this run."] });
    const unread = { can_answer: null, why_not: null, nobody_can_answer: null };
    expect(servedAccess(two, { state: "ok", readings: { "r-1": unread, "r-2": barred } })).toEqual({ ok: false, tone: "warn", lines: ["r-2: You started this run."] });
    const nobody = { can_answer: false, why_not: "All approvers are barred.", nobody_can_answer: true };
    expect(servedAccess(two, { state: "ok", readings: { "r-2": nobody } })).toMatchObject({ ok: false, tone: "err", lines: ["r-2: Nobody can answer this", "All approvers are barred."] });
  });
  it("the dialog itself keeps Approve off for a batch of [unlisted, barred]", () => {
    const m = html(createElement(ApproveDialog, { gates: two, readings: { "r-2": { can_answer: false, why_not: "You started this run.", nobody_can_answer: false } } as never, onClose() {}, onAnswered() {} }));
    expect(button(m, "Approve 2")?.disabled).toBe(true);
    expect(button(m, "Refuse 2")?.disabled).toBe(true);
    expect(textOf(m)).toContain("r-2: You started this run.");
  });
  it("with no gate barred, an unlisted gate in a batch is named and the buttons stay on", () => {
    const fine = { can_answer: true, why_not: null, nobody_can_answer: false };
    expect(servedAccess(two, { state: "ok", readings: { "r-1": fine } })).toEqual({ ok: true, tone: "neutral", lines: ["r-2: The service's inbox does not list this gate now; it checks when you answer."] });
  });
  it("a batch of two agents or two shapes is refused before any reading", () => {
    expect(servedAccess([gate, gateOf({ ...GATE, run: "r-3", agent: "other" })], { state: "reading" }).lines[0]).toContain("one agent");
  });
});
