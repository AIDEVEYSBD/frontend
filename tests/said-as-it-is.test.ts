import { describe, expect, it } from "vitest";
import { approvers, waitsForAdmins } from "@/components/access/people-logic";
import { liftWords, savedWords } from "@/lib/use-waits";
import type { App, Grant } from "@/lib/api/access-ui";

/** Each sentence with two admins asked for, with one, and while the setting is not known. */
describe("what a screen says about a second admin", () => {
  it("the end of an access: only a platform admin's waits, and never one of an app", () => {
    expect(waitsForAdmins("saros", true, true)).toBe("It applies at once, unless it keeps someone a platform admin for longer: that waits for another platform admin.");
    expect(waitsForAdmins("saros", false, true)).toBe("It applies at once.");
    expect(waitsForAdmins("saros", false, false)).toContain("waits for another platform admin");
    expect(waitsForAdmins("saros", null, true)).toContain("may wait");
    expect(waitsForAdmins("casedesk", true, true)).toBe("It applies at once.");
  });
  it("saving a control", () => {
    expect(savedWords(true)).toContain("loosening waits for a second admin");
    expect(savedWords(false)).toBe("A change applies at once and is audited.");
    expect(savedWords(null)).toContain("may wait");
  });
  it("lifting the lockdown says it waits before it is sent", () => {
    expect(liftWords(true)).toContain("A second admin approves it first. The lockdown stays on until then");
    expect(liftWords(false)).toBe("Runs start again at once.");
    expect(liftWords(null)).toContain("may have to approve");
  });
  it("names as approver of a new platform admin only people who are one: no Governance admin, no machine", () => {
    const g = (label: string, role: string, kind: string) => ({ app: "saros", role, state: "granted", revokedAt: null, principal: { kind, id: label, label } }) as unknown as Grant;
    const apps = [{ name: "saros", roles: [{ name: "platform_admin" }] }] as unknown as App[];
    expect(approvers(apps, [g("Ada", "platform_admin", "user"), g("Bea", "governance_admin", "user"), g("robot", "platform_admin", "machine")], {})).toEqual(["Ada"]);
  });
});
