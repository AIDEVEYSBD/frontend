import { describe, expect, it } from "vitest";
import { rowOf } from "@/lib/api/onboarding";

/** A blocked one says who blocked it by name; without a name on file it says the address. */
const by = (blocked: Record<string, unknown>) => rowOf({ id: "a", kind: "agent", name: "A", state: "blocked", blocked }).blockedBy?.by;
describe("who blocked it", () => {
  it("is a name first", () => {
    expect(by({ reason: "x", by: "pat@example.com", by_name: "Pat Admin", at: "t" })).toBe("Pat Admin");
    expect(by({ reason: "x", by: "pat@example.com", by_name: "", at: "t" })).toBe("pat@example.com");
  });
});
