import { describe, expect, it } from "vitest";
import { newDraft, stepProblems } from "@/components/access/manage/logic";
import { emptyGive, giveProblems } from "@/components/access/give-access";

describe("where a role applies", () => {
  it("a Saros role for a person or a group takes no place; an app's role and a machine do", () => {
    const at = (kind: "user" | "group" | "machine", app: string) => stepProblems(2, { ...newDraft(kind, `${kind}:1`, "x", app), role: "r", where: ["country:IT"] }, 0);
    expect(at("user", "saros")).toHaveLength(1);
    expect(at("group", "saros")).toHaveLength(1);
    expect(at("machine", "saros")).toEqual([]);
    expect(at("user", "desk")).toEqual([]);
    expect(stepProblems(2, { ...newDraft("user", "user:1", "x", "saros"), where: "everywhere" }, 0)).toEqual([]);
    expect(giveProblems(2, { ...emptyGive("user:1", "saros"), where: ["country:IT"] }, 0)).toHaveLength(1);
  });
});
