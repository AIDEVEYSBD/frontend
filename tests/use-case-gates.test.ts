import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GatesEditor } from "@/components/onboarding/gates";
import { attachBody, emptyDraft, gatePolicy, gatesBody, NEW_USE_CASE, type GateDraft } from "@/components/onboarding/logic";

// Deck item 21: the wizard writes the use case's gates into the agent's policy, where the tool broker enforces them.
const gate = (over: Partial<GateDraft> = {}): GateDraft => ({ name: "Release", approver_role: "soc_lead", threshold: "production", timeout: "60", on_timeout: "escalate", escalate_to: "head_of_soc", ...over });

describe("the gates of a new use case", () => {
  it("become gate rules of the agent's policy, the strictest risk first", () => {
    const risky = gate({ name: "Risky", approver_role: "ciso", on_timeout: "stop", timeout: "30", at_or_above: "risky" });
    expect(gatePolicy({ gates: [gate(), risky], gateAt: "" })).toEqual({
      gates: [
        { at_or_above: "risky", approvers: ["ciso"], timeout_s: 1800, on_timeout: "abort" },
        { at_or_above: "write", approvers: ["soc_lead"], timeout_s: 3600, on_timeout: "escalate", escalate_to: ["head_of_soc"] },
      ],
    });
  });

  it("keep the plain level for what no gate holds, and leave the policy as it was when there is none", () => {
    expect(gatePolicy({ gates: [gate({ at_or_above: "risky" })], gateAt: "write" })).toMatchObject({ gates: [{ at_or_above: "risky" }, { at_or_above: "write" }] });
    expect(gatePolicy({ gates: [], gateAt: "destructive" })).toEqual({ gate_at: "destructive" });
    // A gate still being filled in is not a rule yet.
    expect(gatePolicy({ gates: [gate({ approver_role: "" })], gateAt: "" })).toEqual({ gate_at: "" });
    const body = attachBody({ ...emptyDraft("agent", "o"), useCase: NEW_USE_CASE, gates: [gate()] }, []);
    expect(body).not.toHaveProperty("gate_at");
    expect(body.gates).toHaveLength(1);
  });

  it("send their risk only when one was picked", () => {
    expect(gatesBody([gate()])[0]).not.toHaveProperty("at_or_above");
    expect(gatesBody([gate({ at_or_above: "risky" })])[0]).toMatchObject({ at_or_above: "risky" });
  });

  it("the form says what is checked and what is only recorded", () => {
    const out = renderToStaticMarkup(createElement(GatesEditor, { gates: [gate()], onChange: () => {} }));
    expect(out).toContain("An agent is approved only if its policy holds each gate.");
    expect(out).toContain("Recorded for people; nothing enforces it.");
    expect(out).not.toMatch(/where a run waits|What sends a run/);
  });
});
