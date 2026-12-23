import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { familyModeRows, modeChange, policyDoorFor, reviewShowsMode, screeningChange, workloadModesOf } from "@/lib/api/security-ui";
import { targetKindsOf, type PolicyChange } from "@/lib/api/l9";
import { ScreeningCard, changeBlocked, modeFieldsOf } from "@/components/security/screening-modes";
import { proposeScreening } from "@/components/screening-profile";
import { html, textOf } from "./harness";

/** Screening modes per workload and per family, the workload's controls card, and the outside-blocks line. */

const me = vi.hoisted(() => ({ permissions: ["view", "configure"] as string[] }));
/** The service's own check of its screener, answering: what the lines about screening and child safety are read from. */
vi.mock("@/components/screener-health", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/screener-health")>()),
  useScreenerHealth: () => ({ status: "ready", data: { ok: true, implementation: "model_armor", fail_closed: true, detail: { child_safety: true } } }),
}));

vi.mock("@/lib/use-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/use-session")>()),
  useSession: () => ({ session: { appRoles: me.permissions.includes("configure") ? ["administrator"] : ["auditor"], permissions: me.permissions }, loaded: true, can: (x: string) => me.permissions.includes(x), signOut: async () => {} }),
}));

afterEach(() => vi.unstubAllGlobals());

describe("screening mode per control family", () => {
  const [agent] = workloadModesOf({ workloads: [{ id: "sast", kind: "agent", name: "SAST", approval: { state: "approved" }, screening_mode: "enforce", screening_modes: { pii: "monitor" } }] })!;

  it("a recorded policy with screening_modes: {pii: \"monitor\"} shows PII in monitor and the others at the workload mode", () => {
    const rows = familyModeRows(agent.mode, agent.modes!);
    const pii = rows.find((r) => r.family === "pii")!;
    expect(pii).toMatchObject({ mode: "monitor", own: true });
    expect(rows.filter((r) => r.family !== "pii" && !r.fixed).every((r) => r.mode === "enforce" && !r.own)).toBe(true);
    const text = textOf(html(createElement(ScreeningCard, { w: agent })));
    expect(text).toContain("pii Monitor and alert set for this family");
    expect(text).toContain("Prompt injection and jailbreak Enforce follows the workload");
  });

  it("child safety shows enforce with no switch", () => {
    const monitorAll = familyModeRows("monitor", { child_safety: "monitor" });
    expect(monitorAll.find((r) => r.family === "child_safety")).toMatchObject({ mode: "enforce", fixed: true, own: false });
    expect(textOf(html(createElement(ScreeningCard, { w: { mode: "monitor", modes: {} } })))).toContain("Child safety Enforce always enforce");
  });

  it("a change sends only the families that changed", () => {
    expect(modeFieldsOf(agent, "enforce", { pii: "monitor", injection: "monitor" })).toEqual({ screening_modes: { injection: "monitor" } });
    expect(modeFieldsOf(agent, "monitor", { pii: "monitor" })).toEqual({ screening_mode: "monitor" });
    expect(modeFieldsOf(agent, "enforce", { pii: "monitor", child_safety: "monitor" })).toEqual({});
    expect(screeningChange(agent, { screening_modes: { injection: "monitor" } }, "probe week")).toEqual({
      via: "review",
      body: { target: { kind: "attached", id: "sast" }, proposed: { screening_modes: { injection: "monitor" } }, effective_at: null, reason: "probe week" },
    });
  });

  it("a register that does not state screening_modes reads as not stated, never as none set", () => {
    const [old] = workloadModesOf({ workloads: [{ id: "pt", kind: "agent", screening_mode: "enforce" }] })!;
    expect(old.modes).toBeNull();
    expect(textOf(html(createElement(ScreeningCard, { w: old })))).toContain("Per-family modes: not stated by this service yet.");
  });
});

describe("an approved agent's mode change goes through review in either direction", () => {
  it("enforce to monitor and monitor to enforce are both reviewed for an approved agent; both apply at once before approval", () => {
    const approved = { id: "sast", kind: "agent" as const, approved: true };
    const awaiting = { id: "pt", kind: "agent" as const, approved: false };
    expect(modeChange(approved, "monitor", "r")?.via).toBe("review");
    expect(modeChange(approved, "enforce", "r")?.via).toBe("review");
    expect(modeChange(awaiting, "monitor", "")?.via).toBe("now");
    expect(modeChange(awaiting, "enforce", "")?.via).toBe("now");
  });
});

describe("an application's screening mode", () => {
  const app = (mode: string | null) => workloadModesOf({ workloads: [{ id: "chat", kind: "application", name: "Chat", screening_mode: mode }] })![0];
  const noDoor = targetKindsOf({ targets: [{ kind: "attached", fields: ["screening", "screening_mode"] }] });
  const withDoor = targetKindsOf({ targets: [{ kind: "attached", fields: ["screening"] }, { kind: "application", fields: ["budget", "screening_mode"] }] });

  it("a null mode with no door means disabled with the reason", () => {
    expect(policyDoorFor(noDoor, "application", "screening_mode")).toBe(false);
    expect(changeBlocked(app(null), false)).toMatch(/states no screening mode/);
    expect(changeBlocked(app("enforce"), false)).toMatch(/not available on this service yet/);
    expect(modeChange(app("enforce"), "monitor", "r", false)).toBeNull();
  });

  it("a stated mode with a door sends the change through the reviewed path", () => {
    expect(policyDoorFor(withDoor, "application", "screening_mode")).toBe(true);
    expect(changeBlocked(app("enforce"), true)).toBe("");
    expect(modeChange(app("enforce"), "monitor", "pilot", true)).toEqual({ via: "review", body: { target: { kind: "application", id: "chat" }, proposed: { screening_mode: "monitor" }, effective_at: null, reason: "pilot" } });
  });
});

describe("a reviewed mode change counts only when the reviewer sees it", () => {
  it("a recorded 2xx POST /api/policy/changes answer whose diff shows screening_mode reads \"sent for review\", and one whose diff lacks it reads as a failure", async () => {
    const shows = { id: "pc-7", state: "proposed", diff: { same: false, changes: [{ field: "screening_mode", from: "enforce", to: "monitor" }] } } as unknown as PolicyChange;
    const hides = { id: "pc-8", state: "proposed", diff: { same: true, changes: [] } } as unknown as PolicyChange;
    expect(reviewShowsMode(shows)).toBe(true);
    expect(reviewShowsMode(hides)).toBe(false);
    const base = { target: { kind: "attached" as const, id: "sast" }, effective_at: null, reason: "r" };
    await expect(proposeScreening(base, { screening_mode: "monitor" }, async () => shows, () => {})).resolves.toBe(shows);
    await expect(proposeScreening(base, { screening_mode: "monitor" }, async () => hides, () => {})).rejects.toThrow(/does not show the screening mode to the reviewer.*pc-8/);
  });
});

