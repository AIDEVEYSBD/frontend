import { describe, expect, it } from "vitest";
import { giveBody, giveSteps, newDraft } from "@/components/access/manage/logic";
import { emptyGive } from "@/components/access/give-access";

describe("where a role applies", () => {
  it("a Saros role for a person or a group is everywhere and never asked; an app's role and a machine are asked", () => {
    for (const kind of ["user", "group"] as const) {
      const d = { ...newDraft(kind, `${kind}:1`, "x", "saros"), role: "auditor" };
      expect(giveSteps(d)).toEqual(["Who", "Role", "Until when", "Review"]);
      expect(giveBody(d)).toMatchObject({ everywhere: true });
    }
    expect(giveSteps(newDraft("machine", "machine:1", "x", "saros"))).toContain("Where");
    expect(giveSteps(newDraft("user", "user:1", "x", "desk"))).toContain("Where");
    expect(newDraft("user", "user:1", "x", "desk").where).toBeNull();
    expect([emptyGive("user:1", "saros").where, emptyGive("user:1", "desk").where]).toEqual(["everywhere", null]);
  });
});
