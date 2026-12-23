import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TOOL_FIELDS, changeOff, changedFields, draftOfLimit, limitsOf, modeOf, needsReview, toolPolicyOf, toolPolicyRows } from "@/lib/app-tool-policy";
import { ServerListControl, isServerList, serverListWords } from "@/components/security/server-list-control";

const stored = { grants: ["notify.send", "web.fetch"], gate_at: "write", review_before_sinks: true, argument_limits: [{ tool: "notify.send", arg: "amount", max: 100 }], mass_action: { max: 3 } };

describe("an application's tool policy", () => {
  it("reads what is stored, and what is not as not set", () => {
    const p = toolPolicyOf(stored);
    expect(p).toEqual({ ...stored, mass_action: 3 });
    expect(toolPolicyOf({})).toEqual({ grants: [], gate_at: null, review_before_sinks: false, argument_limits: [], mass_action: null });
    const rows = Object.fromEntries(toolPolicyRows(toolPolicyOf({}), "enforce"));
    expect(rows["Tools it may call"]).toBe("None");
    expect(rows["After outside content"]).toContain("waits for one approval");
    expect(rows["Repeated calls"]).toContain("10");
    expect(rows["Repeated calls"]).toContain("(default)");
    expect(Object.fromEntries(toolPolicyRows(p, "enforce"))["Argument limits"]).toBe("notify.send, amount: at most 100");
  });

  it("says nothing waits in Monitor and alert, and only its own gate while nobody chose", () => {
    const p = toolPolicyOf(stored);
    const said = (mode: unknown) => Object.fromEntries(toolPolicyRows(p, modeOf({ mode })));
    for (const row of ["Waits for a person", "Review before sending", "After outside content", "Repeated calls"]) expect(said("monitor")[row]).toContain("recorded, not held");
    expect(said(null)["Waits for a person"]).toBe("Every call rated write or above");
    expect(said(null)["Repeated calls"]).toContain("not applied until Enforce is chosen");
  });

  it("sends only what changed", () => {
    const p = toolPolicyOf(stored);
    expect(changedFields(p, p)).toEqual({});
    expect(changedFields(p, { ...p, grants: [...p.grants].reverse() })).toEqual({});
    expect(changedFields(p, { ...p, gate_at: null, mass_action: null, argument_limits: [] })).toEqual({ gate_at: null, mass_action: null, argument_limits: [] });
    expect(changedFields(p, { ...p, mass_action: 5 })).toEqual({ mass_action: { max: 5 } });
  });

  it("refuses a limit that says nothing or names no granted tool", () => {
    const good = draftOfLimit({ tool: "notify.send", arg: "to", allowed: ["desk", "ops"] });
    expect(limitsOf([good], ["notify.send"])).toEqual({ limits: [{ tool: "notify.send", arg: "to", allowed: ["desk", "ops"] }], problems: [] });
    const bad = [{ ...good, tool: "" }, { ...good, arg: " " }, { ...good, allowed: "" }, { ...good, min: "x" }, { ...good, min: "5", max: "1" }];
    expect(limitsOf(bad, ["notify.send"])).toMatchObject({ limits: [], problems: { length: 5 } });
  });

  it("is off for an approved application only while no reviewed change can carry it", () => {
    expect(changeOff(false, true, [])).toBe("");
    expect(changeOff(true, false, [])).toBe("");
    expect(changeOff(true, true, ["models", "grants"])).toContain("cannot review");
    expect(changeOff(true, true, ["models", ...TOOL_FIELDS])).toBe("");
  });

  it("knows the refusal that asks for a reviewed change", () => {
    expect(needsReview(409, { control: "policy_change" })).toBe(true);
    expect(needsReview(409, { control: "x" })).toBe(false);
    expect(needsReview(400, { control: "policy_change" })).toBe(false);
  });
});

describe("the tool servers a control names", () => {
  it("says Not set until someone says", () => {
    expect([serverListWords(""), serverListWords("none"), serverListWords("scada, dcs")]).toEqual(["Not set", "None", "scada, dcs"]);
    expect([isServerList("ot_tool_servers"), isServerList("safety_tool_servers"), isServerList("model_locations")]).toEqual([true, true, false]);
    const html = renderToStaticMarkup(<ServerListControl label="Tool servers that reach OT systems" value="" disabled={false} onChange={() => undefined} />);
    expect(html).toContain("Not set");
  });
});
