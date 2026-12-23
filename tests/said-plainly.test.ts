import { describe, expect, it } from "vitest";
import { nameOfRow } from "@/lib/api/names";
import { shownText } from "@/lib/guardrails-watch";
import { saidPlainly } from "@/lib/said-plainly";
import { notLookedAt } from "@/lib/screening-state";
import { stamp } from "@/lib/when";
import { policyDiff } from "@/lib/workload-ceremony";

const names = new Map([["desk-agent", nameOfRow({ id: "desk-agent", name: "desk-agent", title: "Desk agent" })]]);

describe("the service's sentences as a person reads them", () => {
  it("roles by label, moments in the reader's time, the agent by its name but never inside a run's id", () => {
    const due = "2026-12-23T18:56:58.000Z";
    expect(saidPlainly(`answered by platform_admin, governance_admin; due at ${due}`)).toBe(`answered by Platform admin, Governance admin; due at ${stamp(due)}`);
    expect(saidPlainly("desk-agent waits for a person: waiting at gate", "desk-agent", names)).toBe("Desk agent waits for a person: waiting at gate");
    expect(saidPlainly("desk-agent-2026-12-23T10-56-58-9nq6dx", "desk-agent", names)).toBe("desk-agent-2026-12-23T10-56-58-9nq6dx");
  });
  it("no setting names where no screener is set up", () => {
    expect(shownText("the screener could not be asked: SCREENER is model_armor and MODEL_ARMOR_TEMPLATE is not set")).toBe("the screener could not be asked: content screening is not configured in this environment");
  });
  it("a zero is no zero where nothing looked", () => {
    const off = { kind: "off", failClosed: true, said: "" } as const;
    expect(notLookedAt(off, { family: "injection", total: 0 })).toBe(true);
    expect(notLookedAt(off, { family: "sensitive_data", total: 1 })).toBe(false);
    expect(notLookedAt(off, { family: "tool_policy", total: 0 })).toBe(false);
    expect(notLookedAt({ kind: "answering", childSafety: true }, { family: "injection", total: 0 })).toBe(false);
  });
  it("a policy field holding nothing reads as not set", () => {
    const v = (number: number, rate: number | null) => ({ number, policy: { limits: { requests_per_minute: rate } } }) as unknown as Parameters<typeof policyDiff>[0];
    expect(policyDiff(v(1, null), v(2, 20))).toMatchObject({ kind: "diff", rows: [{ before: "Not set", after: "20" }] });
  });
});
