import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { answer, stage, teardown, type Stage } from "./onboarding/stub-dom";

// The agents read (`GET /api/agents` through lib/api/l2's typed client) is counted at the function the hook calls.
const agentsRead = vi.hoisted(() => vi.fn(async () => [{ id: "triage", name: "Triage", deployed_version: 2, retired: false }]));
vi.mock("@/lib/api/l2", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api/l2")>()), listAgents: agentsRead }));
import { useOfferPicker } from "@/components/onboarding/use-offer-picker";
import { FIRST_RUN_FAST_MS, FIRST_RUN_SLOW_MS, firstRunCadence, useFirstRun } from "@/components/onboarding/use-first-run";
import { useApprovalView } from "@/components/onboarding/use-approval-view";

/**
 * Onboarding's wave 3 hooks mounted for real (tests/onboarding/stub-dom.ts): the peers page reads the deployed agents
 * only when the offer picker opens (W3-onboarding-05); the first-run panel polls through the shell's read hook at the
 * run's cadence, pauses while hidden and reads withheld content as withheld (W3-onboarding-09, -10); a tool server's
 * approval view keeps the server as the approver opened it (W3-onboarding-16).
 */

let s: Stage;
beforeEach(() => {
  s = stage();
});
afterEach(() => teardown());

/* ═══════════════════ peers: /api/agents only on open (W3-onboarding-05) ═══════════════════ */

describe("the peers page reads the agents only when the offer picker opens (W3-onboarding-05)", () => {
  const got = {} as { v: ReturnType<typeof useOfferPicker> };
  const keep = (v: ReturnType<typeof useOfferPicker>) => void (got.v = v);
  function Probe() {
    keep(useOfferPicker());
    return null;
  }

  it("makes no GET /api/agents on mount, and one when the picker is opened", async () => {
    agentsRead.mockClear();
    s.serve(() => answer(200, {}));
    s.mount(createElement(Probe));
    await s.wait(60_000);
    expect(agentsRead).not.toHaveBeenCalled();
    expect(s.calls).toEqual([]);
    expect(got.v.picking).toBe(false);
    expect(got.v.agents).toBeNull();
    await import("react").then(({ act }) => act(async () => void (await got.v.open())));
    expect(agentsRead).toHaveBeenCalledTimes(1);
    expect(got.v.picking).toBe(true);
    expect(got.v.agents?.map((a) => a.id)).toEqual(["triage"]);
  });
});

/* ═══════════════════ the first-run panel (W3-onboarding-09, -10) ═══════════════════ */

const RUN = (state: string, over: Record<string, unknown> = {}) => ({ id: "run-1", state, agent: "w-fifth", started_at: "2026-12-11T09:00:00Z", journal: { entries: [] }, ...over });

describe("the first-run panel polls through the shell's read hook (W3-onboarding-09)", () => {
  const got = {} as { v: ReturnType<typeof useFirstRun> };
  const keep = (v: ReturnType<typeof useFirstRun>) => void (got.v = v);
  function Probe({ id }: { id: string }) {
    keep(useFirstRun(id));
    return null;
  }

  it("the cadence: fast while running, slow while waiting on a person, none once settled or unread", () => {
    expect([firstRunCadence(RUN("running")), firstRunCadence(RUN("suspended")), firstRunCadence(RUN("completed")), firstRunCadence(RUN("failed")), firstRunCadence(null)]).toEqual([FIRST_RUN_FAST_MS, FIRST_RUN_SLOW_MS, 0, 0, 0]);
  });

  it("reads on load, polls while running, sends nothing while hidden, reads once on return, stops once settled, and leaves nothing after unmount", async () => {
    let state = "running";
    s.serve(() => answer(200, RUN(state)));
    s.mount(createElement(Probe, { id: "run-1" }));
    await s.wait(0);
    expect(s.calls).toEqual(["/api/runs/run-1"]);
    expect(got.v.run?.state).toBe("running");
    await s.wait(FIRST_RUN_FAST_MS);
    expect(s.calls).toHaveLength(2);

    s.setVisible(false);
    await s.wait(30_000);
    expect(s.calls).toHaveLength(2);
    s.setVisible(true);
    await s.wait(0);
    expect(s.calls).toHaveLength(3);

    // Waiting on a person: the slow cadence.
    state = "suspended";
    await s.wait(FIRST_RUN_FAST_MS);
    expect(s.calls).toHaveLength(4);
    expect(got.v.run?.state).toBe("suspended");
    await s.wait(FIRST_RUN_FAST_MS);
    expect(s.calls).toHaveLength(4);
    await s.wait(FIRST_RUN_SLOW_MS - FIRST_RUN_FAST_MS);
    expect(s.calls).toHaveLength(5);

    // Settled: never asked again, visible or not.
    state = "completed";
    await s.wait(FIRST_RUN_SLOW_MS);
    expect(got.v.run?.state).toBe("completed");
    const settled = s.calls.length;
    await s.wait(120_000);
    s.setVisible(false);
    s.setVisible(true);
    await s.wait(0);
    expect(s.calls).toHaveLength(settled);

    s.unmount();
    expect(vi.getTimerCount()).toBe(0);
    expect(s.doc.count("visibilitychange")).toBe(0);
  });

  it("reads a record whose content was withheld as withheld, never as a marker object (W3-onboarding-10)", async () => {
    const marker = { withheld: "needs replay.read" };
    s.serve(() => answer(200, RUN("failed", { error: marker, suspension: { node: "review", approvers: ["lead"], prompt: marker } })));
    s.mount(createElement(Probe, { id: "run-1" }));
    await s.wait(0);
    expect(got.v.withheld).toBe(true);
    expect(got.v.run?.error).toBeUndefined();
    expect(got.v.run?.suspension?.prompt).toBeUndefined();
    expect(got.v.run?.suspension?.approvers).toEqual(["lead"]);
    expect(JSON.stringify(got.v.run)).not.toContain("withheld");
  });

  it("a record with strings is read as it is", async () => {
    s.serve(() => answer(200, RUN("failed", { error: "the model endpoint refused the call" })));
    s.mount(createElement(Probe, { id: "run-1" }));
    await s.wait(0);
    expect(got.v.withheld).toBe(false);
    expect(got.v.run?.error).toBe("the model endpoint refused the call");
  });
});

/* ═══════════════════ the approval view keeps what the approver opened (W3-onboarding-16) ═══════════════════ */

type Server = { id: string; registration_digest: string; pin: { digest: string; tools: string[] } | null };
const S1: Server = { id: "case-desk", registration_digest: "sha256:reg", pin: { digest: "sha256:pin-1", tools: ["lookup"] } };
const S2: Server = { id: "case-desk", registration_digest: "sha256:reg", pin: { digest: "sha256:pin-2", tools: ["lookup", "close"] } };

describe("the approval view draws and binds the server as the approver opened it (W3-onboarding-16)", () => {
  const got = {} as { v: ReturnType<typeof useApprovalView<Server>> };
  const keep = (v: ReturnType<typeof useApprovalView<Server>>) => void (got.v = v);
  function Probe({ server }: { server: Server }) {
    keep(useApprovalView(server, () => undefined));
    return null;
  }

  it("a list read landing while the dialog is open changes neither the tools drawn nor the digests sent", async () => {
    s.mount(createElement(Probe, { server: S1 }));
    await import("react").then(({ act }) => act(() => got.v.open()));
    // The live list moves under the open dialog.
    s.rerender(createElement(Probe, { server: S2 }));
    expect(got.v.shown.pin?.tools).toEqual(["lookup"]);
    expect(got.v.reviewed).toEqual({ registration: "sha256:reg", pin: "sha256:pin-1" });
    expect(got.v.reviewed.pin).toBe(got.v.shown.pin?.digest);
    // Opening again starts from the server as it is now.
    await import("react").then(({ act }) => act(() => got.v.open()));
    expect(got.v.shown.pin?.tools).toEqual(["lookup", "close"]);
    expect(got.v.reviewed.pin).toBe("sha256:pin-2");
  });
});
