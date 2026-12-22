import { describe, expect, it } from "vitest";
import { intervalOptions } from "@/lib/knowledge";

describe("how often a source is fetched again", () => {
  it("offers never first, then the intervals by length", () => {
    expect(intervalOptions().map((o) => o.value)).toEqual(["", "1", "7", "30", "90", "180", "365"]);
  });
  it("keeps an interval set elsewhere that is not among those offered", () => {
    expect(intervalOptions(14).map((o) => o.value)).toEqual(["", "1", "7", "14", "30", "90", "180", "365"]);
    expect(intervalOptions(7)).toHaveLength(7);
  });
});
