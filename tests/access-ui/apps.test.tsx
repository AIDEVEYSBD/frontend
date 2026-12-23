/**
 * The Apps page: one row per app joined to what it is, people, groups and machines apart, and what each dialog says before
 * a change is sent. Drawn from the service's own answers.
 */
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/access/apps", useRouter: () => ({ replace: () => {}, push: () => {} }), useSearchParams: () => new URLSearchParams() }));

import { appListOf } from "@/lib/api/access-apps";
import { readGrant, type App } from "@/lib/api/access-ui";
import { MachineLimit } from "@/components/access/apps/machine-limit";
import { NameAgain, nameRetired, stillUsed } from "@/components/access/apps/dialogs";
import { Sent } from "@/components/access/apps/sent";
import { APP_NAME_RULE, belongsText, codeName, findApps, holdersByRole, holdersOf, holdersText, partCode, roleTaken, rolesHolding, sameNamed, ACTION_NAME_RULE, ROLE_NAME_RULE } from "@/components/access/apps/logic";

const agent = { id: "a1", name: "Claims helper", kind: "Agent", retired: false };
const app = (o: object) => ({ name: "claims", label: "Claims", built_in: false, retired_at: null, belongs_to: null, maybe: null, roles: 2, actions: 3, holders: { people: 1, groups: 0, machines: 2 }, waiting: 0, ...o });
const list = (apps: object[], without: object[] = [], waiting: object[] = []) => appListOf({ apps, without, waiting });

describe("the list of apps", () => {
  it("says what each app is, without telling what the caller may not open", () => {
    const [linked, hidden, none, saros] = list([
      app({ belongs_to: agent }),
      app({ name: "b", belongs_to: { id: null, name: null, kind: null, retired: null } }),
      app({ name: "c" }),
      app({ name: "saros", built_in: true }),
    ]).apps;
    expect(belongsText(linked)).toBe("Agent: Claims helper");
    expect(belongsText(hidden)).toBe("An agent or app you cannot open");
    expect(belongsText(none)).toBe("Not a registered agent or app");
    expect(belongsText(saros)).toBe("This console");
    expect(belongsText({ ...linked, belongsTo: { ...agent, retired: true } })).toBe("Agent: Claims helper (retired)");
  });
  it("counts who has access, and never reads an unread count as nobody", () => {
    expect(holdersText({ people: 1, groups: 0, machines: 2 })).toBe("1 person, 2 machines");
    expect(holdersText({ people: 0, groups: 0, machines: 0 })).toBe("Nobody yet");
    expect(holdersText(null)).toBeNull();
    expect(list([app({ holders: null, waiting: null })]).apps[0]).toMatchObject({ holders: null, waiting: null });
  });
  it("refuses an answer that is not the list, so it never shows as empty", () => {
    expect(() => appListOf({})).toThrow();
    expect(() => appListOf({ apps: [{}], without: [], waiting: [] })).toThrow();
  });
  it("finds an app by its name or by what it is", () => {
    const apps = list([app({ belongs_to: agent }), app({ name: "other", label: "Other" })]).apps;
    expect(findApps(apps, "helper agent").map((a) => a.name)).toEqual(["claims"]);
    expect(findApps(apps, "").length).toBe(2);
  });
});

describe("adding an app", () => {
  it("makes the name in code from the words typed, always one the service takes", () => {
    expect(codeName("Claims helper")).toBe("claims-helper");
    expect(codeName("  2nd Désk (EU) ")).toBe("nd-desk-eu");
    for (const s of ["Claims helper", "x".repeat(200), "A b - ", `${"ab ".repeat(40)}`]) expect(codeName(s), s).toMatch(APP_NAME_RULE);
  });
  it("notices a registered agent of the same name, so one app is not entered twice", () => {
    expect(sameNamed(["claims-HELPER", ""], [agent])?.id).toBe("a1");
    expect(sameNamed(["Other", ""], [agent])).toBeNull();
    expect(sameNamed(["", ""], [{ ...agent, name: "--" }])).toBeNull();
  });
});

describe("who has access", () => {
  const grant = (o: object) => readGrant({ id: "g", app: "claims", role: "reader", scopes: [], global: true, granted_via: "R1", state: "live", principal: { kind: "user", id: "u1", label: "ana@example.com" }, ...o });
  const eu = [{ id: "v", type: "region", value: "EU", label: "Europe", ref: "region:EU" }];
  it("lists each once with all they hold, and says everywhere only where it is so", () => {
    const [ana, ...rest] = holdersOf([grant({}), grant({ id: "g2", role: "lead", scopes: eu, global: false, state: "pending" })], null);
    expect(rest).toEqual([]);
    expect(ana.access.map((a) => [a.role, a.where, a.everywhere, a.waiting])).toEqual([["Reader", "Everywhere", true, false], ["Lead", "Europe", false, true]]);
  });
  it("keeps people, groups and machines apart, and names a machine by what it is", () => {
    const all = holdersOf([
      grant({}),
      grant({ id: "g2", principal: { kind: "group", id: "x", label: "Claims team" } }),
      grant({ id: "g3", principal: { kind: "machine", id: "m", label: "api_key Nightly export" }, granted_via: "gcp-iam" }),
    ], null);
    expect(all.map((h) => [h.kind, h.name, h.sort])).toEqual([["user", "ana@example.com", null], ["group", "Claims team", null], ["machine", "Nightly export", "API key"]]);
    expect(all[2].access[0].source).toBe("Given from Google Cloud IAM");
  });
});

describe("people who can do nothing now", () => {
  it("marks them and leaves them out of every count", () => {
    const g = (id: string, out?: string) => readGrant({ id, app: "claims", role: "reader", scopes: [], global: true, granted_via: "R", state: "live", principal: { kind: "user", id, label: id, ...(out ? { out } : {}) } });
    const all = [g("a"), g("b", "disabled"), g("c", "held out")];
    expect(holdersOf(all, null).map((h) => h.out)).toEqual([null, "disabled", "held out"]);
    expect(holdersByRole(all).get("reader")).toEqual({ people: 1, groups: 0, machines: 0 });
  });
});

describe("a machine and Saros's own roles", () => {
  const app = { name: "saros", label: "Saros", actions: [{ name: "view", means: "Read every page." }, { name: "iam", means: "Change identity.", peopleOnly: true }], roles: [{ name: "admin", label: null, builtIn: true, actions: ["view", "iam"] }, { name: "only", label: null, builtIn: false, actions: ["iam"] }] } as never as App;
  it("says what a machine never gets, where it is given and where it is listed", () => {
    expect(renderToStaticMarkup(h(MachineLimit, { app, role: app.roles![0] }))).toContain("A machine can never do this in Saros, whatever its role: Change identity. It gets the rest of the role.");
    expect(renderToStaticMarkup(h(MachineLimit, { app, role: app.roles![1] }))).toContain("This role gives it nothing.");
    expect(renderToStaticMarkup(h(MachineLimit, { app, role: { ...app.roles![0], actions: ["view"] } }))).toBe("");
    const g = (kind: string, role: string) => readGrant({ id: kind + role, app: "saros", role, scopes: [], global: true, granted_via: "R", state: "live", principal: { kind, id: kind, label: kind === "machine" ? "api_key Nightly" : "ana" } });
    const [person] = holdersOf([g("user", "admin")], [app]), [machine] = holdersOf([g("machine", "admin")], [app]);
    expect(person.access[0].kept).toBeNull();
    expect(machine.access[0].kept).toEqual({ never: ["Change identity"], rest: true });
  });
});

describe("ending an app", () => {
  it("knows a refusal because something still names it from any other refusal", () => {
    expect(stillUsed({ state: "error", status: 409, message: "x", body: { error: "x", references: { sso_clients: 1 } } })).toBe(true);
    expect(stillUsed({ state: "error", status: 409, message: "x", body: { error: "x", code: "last_admin" } })).toBe(false);
    expect(stillUsed({ state: "ok", data: {} })).toBe(false);
    expect(stillUsed(null)).toBe(false);
  });
  it("keeps what was sent on screen until it is closed", () => {
    const html = renderToStaticMarkup(h(Sent, { text: "Sent. Waiting for a second admin.", onClose: () => {} }));
    expect(html).toContain("Waiting for a second admin.");
    expect(html).toContain('role="status"');
    expect(html).toContain("Close");
  });
});

describe("roles and actions", () => {
  const roles = [{ name: "reader", label: "Reader", builtIn: false, actions: ["view"] }, { name: "lead", label: null, builtIn: false, actions: ["view", "close"] }];
  it("makes names in code the service takes", () => {
    expect(partCode("Case reviewer")).toBe("case_reviewer");
    for (const s of ["Close a case", "É tude", "x".repeat(99)]) {
      expect(partCode(s), s).toMatch(ROLE_NAME_RULE);
      expect(partCode(s), s).toMatch(ACTION_NAME_RULE);
    }
  });
  it("names the roles that hold an action, so removing it is never silent", () => {
    expect(rolesHolding({ roles }, "view")).toEqual(["Reader", "lead"]);
    expect(rolesHolding({ roles }, "export")).toEqual([]);
  });
  it("notices a name taken by another role, and not its own", () => {
    expect(roleTaken({ roles }, " reader ")).toBe(true);
    expect(roleTaken({ roles }, "Reader", "reader")).toBe(false);
  });
  it("counts each holder once a role, and nobody who only waits", () => {
    const g = (id: string, role: string, who: string, state = "live") => readGrant({ id, app: "claims", role, scopes: [], global: true, granted_via: "R", state, principal: { kind: "user", id: who, label: who } });
    const by = holdersByRole([g("1", "reader", "a"), g("2", "reader", "a"), g("3", "reader", "b"), g("4", "lead", "c", "pending")]);
    expect(by.get("reader")).toEqual({ people: 2, groups: 0, machines: 0 });
    expect(by.has("lead")).toBe(false);
  });
});

describe("the name of a retired app", () => {
  const no = (body: object, status = 409) => ({ state: "error", status, message: "x", body }) as unknown as Parameters<typeof nameRetired>[0];
  it("asks which app gets it, only when the service says a retired one has it", () => {
    expect(nameRetired(no({ code: "name_retired", retired_at: "2026-12-18T10:00:00Z" }))).toBe("2026-12-18T10:00:00Z");
    expect(nameRetired(no({ code: "name_retired", retired_at: null }))).toBe("");
    expect([nameRetired(no({ error: "there is already an app 'x'" })), nameRetired(null)]).toEqual([null, null]);
  });
  it("offers the retired one only when it can come back", () => {
    const html = (back: boolean) => renderToStaticMarkup(h(NameAgain, { name: "claims", back, value: null, onPick: () => {} }));
    expect(html(true)).toContain("Bring the retired one back");
    expect(html(true)).toContain("Give the name to this new one");
    expect(html(false)).not.toContain("Bring the retired one back");
  });
});
