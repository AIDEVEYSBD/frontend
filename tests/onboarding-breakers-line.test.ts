import { describe, expect, it } from "vitest";
import { thresholdsLine } from "@/lib/breakers";

// W3-onboarding-V1-04 (verify-1 N1): the breakers page's threshold line, restored by W3-onboarding-15, says breakers are
// off when the cooldown is 0, whatever the two rules say (backend control/breakers.py `record`: with no cooldown nothing
// opens). access-ui's l7b tests pin the other lines; this one was asserted nowhere.
describe("the breakers' threshold line (W3-onboarding-V1-04)", () => {
  it("a cooldown of 0 reads as breakers off, with both rules set or none", () => {
    expect(thresholdsLine({ calls: 3, window_s: 60, failures: 2, cooldown_s: 0 })).toBe("Breakers are off: the cooldown is 0.");
    expect(thresholdsLine({ calls: 0, window_s: 0, failures: 0, cooldown_s: 0 })).toBe("Breakers are off: the cooldown is 0.");
  });

  it("with a cooldown the rules are named instead", () => {
    expect(thresholdsLine({ calls: 3, window_s: 60, failures: 2, cooldown_s: 300 })).not.toContain("off");
  });
});
