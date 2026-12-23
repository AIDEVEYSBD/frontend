import { describe, expect, it } from "vitest";
import { filterRows, type AccessRow } from "@/components/access/people-logic";

describe("people kept out", () => {
  it("a disabled person counts as kept out", () => {
    const row = (state: string, held: boolean) => ({ key: state, kind: "user", id: state, name: state, email: null, signedIn: null, grants: [], waiting: 0, reviewDue: false, held, ends: null, user: { state } }) as unknown as AccessRow;
    expect(filterRows([row("disabled", false), row("active", false), row("active", true)], "held", "").length).toBe(2);
  });
});
