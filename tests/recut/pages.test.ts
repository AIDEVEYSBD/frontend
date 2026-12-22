import { describe, expect, it } from "vitest";
import { noAccessCopy, roleWords } from "@/components/shell/no-access-copy";
import { giveProblems, emptyGive } from "@/components/access/give-access";
import { withDefaults, summaryOf, defaultModel, gateFor } from "@/components/onboard/defaults";
import { emptyDraft, type CatalogueModel } from "@/components/onboarding/logic";
import { onboardOf, signinApps } from "@/components/onboarding/register";
import { descendants, roleKey, valueKey } from "@/components/access/roles-page";
import type { App, ScopeValue } from "@/lib/api/access-ui";

describe("the no-access screen says what the service answered, never a fixed list", () => {
  it("names the roles that exist and who can give access", () => {
    const c = noAccessCopy({ name: "New Person", email: "new.person" }, { roles: [{ name: "platform_admin", may: ["Change access", "See everything"] }, { name: "case_reviewer", may: [] }], admins: ["Admin One"] });
    expect(c.signedInAs).toBe("New Person (new.person)");
    expect(c.roles).toEqual([{ name: "Platform admin", may: "Change access, See everything" }, { name: "Case reviewer", may: "" }]);
    expect(c.ask).toContain("Admin One");
    expect(c.second).toMatch(/second administrator approves/);
  });
  it("says a sentence in place of the lists when they are not answered, and when nobody can give access", () => {
    const none = noAccessCopy({ name: "N", email: "" }, null);
    expect(none.roles).toBeNull();
    expect(none.ask).toMatch(/Ask a Saros administrator/);
    expect(noAccessCopy({ name: "N", email: "" }, { roles: [], admins: [] }).ask).toMatch(/Nobody can give access right now/);
    expect(roleWords("auditor")).toBe("Auditor");
  });
});

describe("Give access: each step says what it still needs", () => {
  const now = Date.parse("2026-12-17T00:00:00Z");
  it("asks who, app and role, where, and the ticket the service requires", () => {
    expect(giveProblems(0, emptyGive(), now)).toEqual(["Choose who gets access."]);
    expect(giveProblems(1, emptyGive("user:u1"), now)).toEqual(["Choose the app.", "Choose the role."]);
    expect(giveProblems(2, { ...emptyGive("user:u1", "saros"), role: "auditor" }, now)).toEqual(["Choose Everywhere, or pick where it applies."]);
    expect(giveProblems(2, { ...emptyGive("user:u1", "saros"), role: "auditor", scopes: [] }, now)).toEqual([]);
    expect(giveProblems(3, { ...emptyGive("user:u1", "saros"), role: "auditor", scopes: [], ends: "2026-01-01" }, now)).toEqual(["The end date must be in the future.", "Give the ticket that asked for this access."]);
  });
});

describe("the AI paths start from defaults", () => {
  const models: CatalogueModel[] = [
    { id: "gone", label: "Gone", cleared_for: ["internal"], price_in: 1, price_out: 1, withdrawn: "withdrawn" },
    { id: "public-only", label: "P", cleared_for: ["public"], price_in: 1, price_out: 1, withdrawn: "" },
    { id: "ok-model", label: "OK", cleared_for: ["public", "internal"], price_in: 1, price_out: 1, withdrawn: "" },
  ];
  it("picks a served model cleared for the data, and never a level: nobody chose one", () => {
    expect(defaultModel(models, "internal")).toBe("ok-model");
    const app = withDefaults(emptyDraft("application", "o"), models);
    expect(app.models).toEqual(["ok-model"]);
    expect(app.autonomy).toBe("");
    expect(app.gateAt).toBe("");
  });
  it("leaves an agent's level Not set until a person picks one, and then pre-sets only a gate that level accepts (item 92)", () => {
    const agent = withDefaults(emptyDraft("agent", "o"), models);
    expect([agent.autonomy, agent.gateAt]).toEqual(["", ""]);
    expect(summaryOf("usecase", agent, "agent")).toMatch(/autonomy level not set/);
    // Each level also asks for what the ones below it do: from L3 every write waits for a person.
    expect(["", "L0", "L1", "L2", "L3", "L4", "L5"].map(gateFor)).toEqual(["", "", "destructive", "risky", "write", "write", "write"]);
  });
  it("keeps what the person set", () => {
    const set = withDefaults({ ...emptyDraft("agent", "o"), autonomy: "L3", models: ["mine"] }, models);
    expect(set.models).toEqual(["mine"]);
    expect(set.gateAt).toBe("");
  });
});

describe("Apps and agents", () => {
  it("lists apps that only sign people in: no workload, not Saros", () => {
    const app = (name: string, extra: Partial<App> = {}): App => ({ name, id: null, label: null, workloadId: null, builtIn: false, actions: [], roles: [], scopes: [], ...extra });
    expect(signinApps([app("saros", { builtIn: true }), app("case-desk"), app("chat-app", { workloadId: "w-1" })]).map((a) => a.name)).toEqual(["case-desk"]);
  });
  it("opens the Onboard wizard from the address the retired /onboarding lands on", () => {
    expect(onboardOf(new URLSearchParams("onboard=1"))).toEqual({ open: true, start: undefined });
    expect(onboardOf(new URLSearchParams("onboard=1&kind=application&edit=app-1"))).toEqual({ open: true, start: "chatbot", edit: { id: "app-1", kind: "application" } });
    expect(onboardOf(new URLSearchParams("tab=agent")).open).toBe(false);
  });
});

describe("Roles and permissions", () => {
  it("makes short names from the words typed", () => {
    expect(roleKey("Case reviewer")).toBe("case_reviewer");
    expect(valueKey(" Germany (DE) ")).toBe("Germany DE");
  });
  it("never offers a value, or anything beneath it, as its own new parent", () => {
    const v = (id: string, parentId: string | null): ScopeValue => ({ id, type: "t", value: id, label: null, parentId, ref: `t:${id}` });
    expect([...descendants("a", [v("a", null), v("b", "a"), v("c", "b"), v("d", null)])].sort()).toEqual(["b", "c"]);
  });
});

describe("the person's directory facts", () => {
  it("say the directory's attributes in plain words, with no ids", async () => {
    const { directoryAttributes } = await import("@/components/access/people-logic");
    expect(directoryAttributes({ department: "Claims", job_title: "Analyst", manager_oid: "0000-1111", nested: { a: 1 }, empty: "" })).toEqual(["Department: Claims", "Job title: Analyst"]);
    expect(directoryAttributes(null)).toEqual([]);
  });
});

describe("Apps and agents without the register", () => {
  it("still lists what the other parts hold, each saying its registration was not read", async () => {
    const { joinRows, halfLine } = await import("@/components/apps/rows");
    const rows = joinRows({ rows: null }, { rows: [{ id: "bot", name: "Bot", class: "chatbot", source: "application", owner: "o", removed_at: null } as never] }, { rows: [] }, { rows: null }, null);
    expect(rows.map((r) => r.id)).toEqual(["bot"]);
    expect(halfLine(rows[0])).toBe("Its registration could not be read.");
  });
});
