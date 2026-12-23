import { describe, expect, it } from "vitest";
import { withoutAddress } from "@/lib/api/client";
import { notDiscovered } from "@/components/add-server-dialog";
import { attachedKey, consequence, consequences, endWords, endedLine, isEndable } from "@/components/sessions-parts";
import type { Session } from "@/lib/api/pending";
import { approvers, waitsForAdmins } from "@/components/access/people-logic";
import { liftWords, savedWords } from "@/lib/use-waits";
import type { App, Grant } from "@/lib/api/access-ui";

/** Sentences that said something else than what happens (found on the sandbox, 2026-12-23). */

const session = (client: string, target: string): Session =>
  ({ id: "s", kind: "agent", principal: { id: "helpdesk", name: "Helpdesk", kind: "agent" }, client: { name: "key", kind: client }, target: { id: target, name: target, kind: "api" }, state: "active" }) as unknown as Session;

describe("ending a session", () => {
  it("of an application says it is blocked, not that its key is revoked", () => {
    const app = session("api_key", "gateway");
    expect(consequence(app)).toMatch(/^Blocks Helpdesk until an admin unblocks it/);
    expect(endWords([app])).toMatchObject({ go: "Block app", title: "Block Helpdesk?" });
    expect(endWords([app, session("api_key", "api")]).go).toBe("Block 1 app, end 1 session");
    expect(consequence(app)).not.toMatch(/is blocked/);
    expect(endedLine(app)).toMatch(/is blocked/);
    expect(consequence(app)).not.toMatch(/for good/);
    expect(consequences([app])).toBe("Blocks Helpdesk until an admin unblocks it.");
    expect(consequence(session("api_key", "api"))).toMatch(/^Ending it revokes .* for good/);
  });
  it("of an attached agent is not offered, and says where to stop it", () => {
    const own = session("sdk", "api");
    expect([attachedKey(own), isEndable(own)]).toEqual([true, false]);
    expect(consequence(own)).toMatch(/Stop its open runs instead, or block the agent on its record/);
  });
});

describe("a failure shown to a reader", () => {
  it("never prints the link of an outside answer", () => {
    const said = withoutAddress("this link was made for somebody else (403 from GET /api/answer/s3cr3t-token)");
    expect(said).toBe("this link was made for somebody else");
    expect(withoutAddress("the backend did not answer GET /api/answer/s3cr3t-token (502)")).not.toMatch(/s3cr3t/);
  });
  it("says once that a tool server could not be discovered", () => {
    expect(notDiscovered("the server could not be discovered: no answer in 30 s (502 from POST /api/mcp)")).toBe("The server could not be discovered: no answer in 30 s");
    expect(notDiscovered("nothing answered")).toBe("The server could not be discovered: nothing answered");
  });
});

describe("the artifact rail on a run's page", () => {
  it("scrolls instead of squeezing its cards in a short window", async () => {
    const { readFileSync } = await import("node:fs");
    const rail = readFileSync("components/runs.tsx", "utf8").split("artifact rail ──")[1].match(/className="([^"]*xl:overflow-y-auto[^"]*)"/)?.[1] ?? "";
    expect(rail).toContain("[&>*]:shrink-0");
  });
});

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
