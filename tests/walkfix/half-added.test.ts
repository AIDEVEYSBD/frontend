import { describe, expect, it } from "vitest";
import { halfAdded, missingToAdd } from "@/components/onboard/wizard";

describe("someone picked on the access step and not yet on the list", () => {
  it("nothing picked holds nobody back", () => {
    expect(halfAdded(null)).toBe("");
    expect(halfAdded({ principal: "", role: "", where: null })).toBe("");
    expect(missingToAdd({ principal: "", role: "", where: null })).toBe("");
  });
  it("says what is missing, and Next says they are not on the list", () => {
    const a = { principal: "user:1", role: "agent", where: null };
    expect(missingToAdd(a)).toBe("Still to choose: where it applies.");
    expect(halfAdded(a)).toContain("not on the list yet");
    expect(missingToAdd({ ...a, where: [] })).toContain("where it applies");
  });
  it("a whole pick that was never added is still said", () => {
    const a = { principal: "user:1", role: "agent", where: "everywhere" as const };
    expect(missingToAdd(a)).toBe("");
    expect(halfAdded(a)).toContain("Press Add to the list");
  });
});
