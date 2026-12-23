import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { workloadControlsOf } from "@/lib/api/security-ui";
import { WorkloadControlsList } from "@/components/security/workload-controls";
import { answer, html, page, stubFetch, textOf } from "./harness";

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

describe("controls in force for an attached agent", () => {
  const recorded = {
    workload_id: "sast",
    kind: "agent",
    controls: [
      { key: "write_tools", label: "Write tools", value: "refuse", source: "control_defaults" },
      { key: "screening_mode", label: "Screening mode", value: "monitor", source: "workload_policy" },
      { key: "second_person", value: "on", source: "code_default" },
      { key: "unpriced_models", value: "count_zero", source: "stored" },
    ],
  };

  it("the card renders each control's value and its source from a recorded answer", () => {
    const text = textOf(html(createElement(WorkloadControlsList, { controls: workloadControlsOf(recorded)!.controls })));
    expect(text).toContain("Write tools Refuse deployment default");
    expect(text).not.toContain("CONTROL_DEFAULTS");
    expect(text).toContain("Screening mode Monitor and alert this workload's policy");
    expect(text).toContain("second_person On code default");
    expect(text).toContain("unpriced_models count_zero set on this deployment");
  });

  it("an auditor sees no enabled write control: the card has none", () => {
    me.permissions = ["view"];
    const out = html(createElement(WorkloadControlsList, { controls: workloadControlsOf(recorded)!.controls }));
    expect(out).not.toMatch(/<button|<input|<select/);
    me.permissions = ["view", "configure"];
  });

  describe("read for real", () => {
    let p: ReturnType<typeof page>;
    beforeEach(() => (p = page()));
    afterEach(() => p.close());

    it("an unserved address (501, or \"this service has no address\") shows one \"not available\" line", async () => {
      const asked = stubFetch(() => answer(404, { error: "this service has no address GET /api/controls/workload/sast" }));
      // WorkloadControls reads this address through useResource; the stub DOM cannot hold its markup, so the read is probed alone.
      const { useResource } = await import("@/components/shell/resource");
      let status = "";
      const Probe = () => {
        status = useResource("/api/controls/workload/sast").status;
        return null;
      };
      p.mount(Probe);
      await p.wait(0);
      expect(asked.map((a) => a.url)).toEqual(["/api/controls/workload/sast"]);
      expect(status).toBe("unavailable");
      const { UnavailableBlock } = await import("@/components/shell/states");
      const line = textOf(html(createElement(UnavailableBlock, { error: { method: "GET", path: "/api/controls/workload/sast", status: 404 }, what: "Controls in force for this workload" })));
      expect(line).toBe("Controls in force for this workload: not available on this service yet GET /api/controls/workload/sast answers 404");
    });
  });
});

describe("controls in force, in screening's own words", () => {
  it("an answer with screening_mode, per-family modes, policy fields and source names as screening writes them renders each row's source", () => {
    const answer = {
      workload_id: "chat",
      kind: "application",
      state: "approved",
      screening_mode: { value: "monitor", source: "workload policy" },
      screening_modes: { child_safety: { value: "enforce", source: "code (always enforced)" }, pii: { value: "monitor", source: "workload mode" } },
      policy: { data_class: { value: "confidential", source: "workload policy" } },
      controls: [
        { key: "write_tools", value: "refuse", source: "CONTROL_DEFAULTS" },
        { key: "second_person", value: "on", source: "code default" },
        { key: "unpriced_models", value: "refuse", source: "stored" },
      ],
    };
    const text = textOf(html(createElement(WorkloadControlsList, { controls: workloadControlsOf(answer)!.controls })));
    expect(text).toContain("Screening mode Monitor and alert this workload's policy");
    expect(text).toContain("Screening mode: Child safety Enforce always enforced");
    expect(text).toContain("Screening mode: pii Monitor and alert follows the workload's mode");
    expect(text).toContain("Policy: data class Confidential this workload's policy");
    expect(text).toContain("write_tools Refuse deployment default");
    expect(text).toContain("second_person On code default");
    expect(text).toContain("unpriced_models Refuse set on this deployment");
  });
});
