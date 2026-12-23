import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NEW_KEY, inPlace, searched, toggled, type PickOption } from "@/components/pick/logic";
import { accessRows, approvers, appliesTo, filterRows, groupsOffered, addPeopleOffered, outcomeLine, sentLine, signedInOf, stillWaits, teamsOf, words, type SignedIn } from "@/components/access/people-logic";
import { addressProblems, httpsOnlyProblem, redirectProblem, setupBody, shortName, signinProblems, stepsFor, emptySignin, reviewLine } from "@/components/onboard/logic";
import type { App, Grant, User } from "@/lib/api/access-ui";

const opts = (n: number): PickOption[] => Array.from({ length: n }, (_, i) => ({ key: `k${i}`, title: `Option ${i}` }));

describe("pickers: New... first, five in place, the picked one kept", () => {
  it("puts New... at the top of the rows in place and of the search", () => {
    const { rows, more } = inPlace(opts(8), [], "New team…");
    expect(rows[0].key).toBe(NEW_KEY);
    expect(rows[0].title).toBe("New team…");
    expect(rows.length).toBe(6);
    expect(more).toBe(3);
    expect(searched(opts(8), "Option 7", "New team…").map((r) => r.key)).toEqual([NEW_KEY, "k7"]);
  });
  it("keeps a picked option from beyond the first five in place, in list order", () => {
    const { rows } = inPlace(opts(9), ["k8"]);
    expect(rows.map((r) => r.key)).toContain("k8");
    expect(rows.length).toBe(5);
    expect(rows[rows.length - 1].key).toBe("k8");
  });
  it("offers no New... when the list may not grow from here", () => {
    expect(inPlace(opts(2), []).rows.map((r) => r.key)).toEqual(["k0", "k1"]);
  });
  it("toggles keep the options' order", () => {
    expect(toggled(opts(4), ["k3"], "k1")).toEqual(["k1", "k3"]);
    expect(toggled(opts(4), ["k1", "k3"], "k1")).toEqual(["k3"]);
  });
});

const user = (id: string, extra: Partial<User> = {}): User => ({ id, subject: null, entraOid: null, entraTid: null, googleSub: null, email: null, name: id, state: "active", reviewFlag: null, held: null, createdAt: null, lastSeenAt: null, signIn: null, ...extra });
const grant = (id: string, principal: Grant["principal"], app: string, role: string, extra: Partial<Grant> = {}): Grant => ({
  id, principal, app, role, actions: null, scopes: [], global: true, ticket: "T-1", grantedBy: null, grantedAt: null, expiresAt: null, reviewDueAt: null,
  reviewFlag: null, reviewedAt: null, reviewedBy: null, revokedAt: null, revokedBy: null, revokeReason: null, state: "live", requestId: null, breakGlassReason: null, ...extra,
});
const signed = (sub: string, extra: Partial<SignedIn> = {}): SignedIn => ({ sub, email: null, name: null, team: null, team_from: null, disabled_at: null, last_seen: null, sessions: 0, ...extra });

describe("Users and access rows", () => {
  it("joins a user to the sign-in register by subject, else by address; a person added ahead has none", () => {
    expect(signedInOf(user("u1", { subject: "s-1" }), [signed("s-1")])?.sub).toBe("s-1");
    expect(signedInOf(user("u2", { email: "Person.A" }), [signed("other", { email: "person.a" })])?.sub).toBe("other");
    expect(signedInOf(user("u3", { entraOid: "o-3" }), [signed("s-1")])).toBeNull();
  });
  it("lists people and the directory groups that hold access, with waiting and review flags", () => {
    const now = Date.parse("2026-12-17T00:00:00Z");
    const grants = [
      grant("g1", { kind: "user", id: "u1", label: "u1" }, "saros", "platform_admin"),
      grant("g2", { kind: "user", id: "u1", label: "u1" }, "case-desk", "viewer", { state: "pending" }),
      grant("g3", { kind: "group", id: "grp-1", label: "Claims team" }, "case-desk", "editor"),
      grant("g4", { kind: "user", id: "u2", label: "u2" }, "case-desk", "viewer", { revokedAt: "2026-01-01T00:00:00Z", state: "revoked" }),
    ];
    const rows = accessRows([user("u1"), user("u2")], [], grants, { due: [grants[0]], flagged: [], expiring: [] }, now);
    const u1 = rows.find((r) => r.id === "u1")!;
    expect(u1.grants.length).toBe(2);
    expect(u1.waiting).toBe(1);
    expect(u1.reviewDue).toBe(true);
    expect(rows.find((r) => r.id === "u2")!.grants).toEqual([]);
    expect(rows.find((r) => r.kind === "group")!.name).toBe("Claims team");
    expect(filterRows(rows, "waiting", "").map((r) => r.id)).toEqual(["u1"]);
    expect(filterRows(rows, "none", "").map((r) => r.id)).toEqual(["u2"]);
  });
  it("names scopes by their labels, or says Everywhere", () => {
    expect(appliesTo({ global: true, scopes: [] })).toBe("Everywhere");
    expect(appliesTo({ global: false, scopes: [{ id: "1", type: "country", value: "de", label: "Germany", parentId: null, ref: "country:de" }] })).toBe("Germany");
  });
  it("teams come from the register, once each", () => {
    expect(teamsOf([signed("a", { team: "Claims" }), signed("b", { team: "Audit" }), signed("c", { team: "Claims" }), signed("d")])).toEqual(["Audit", "Claims"]);
  });
  it("words reads ids as words", () => expect(words("platform_admin")).toBe("Platform admin"));
});

describe("who can approve, from live roles and grants", () => {
  const apps: App[] = [{ name: "saros", id: null, label: "Saros", workloadId: null, builtIn: true, actions: [], scopes: [], roles: [
    { name: "platform_admin", label: null, builtIn: true, actions: ["view", "iam", "approve"] },
    { name: "access_admin", label: null, builtIn: false, actions: ["view", "iam", "approve"] },
    { name: "governance_admin", label: null, builtIn: true, actions: ["iam", "approve"] },
    { name: "auditor", label: null, builtIn: false, actions: ["view", "identity"] },
  ] }];
  it("lists every live platform admin, not whoever may only change access, the asker left out", () => {
    const grants = [
      grant("a", { kind: "user", id: "me", label: "Me" }, "saros", "platform_admin"),
      grant("b", { kind: "user", id: "u2", label: "Admin Two" }, "saros", "platform_admin"),
      grant("c", { kind: "user", id: "u3", label: "Access Three" }, "saros", "access_admin"),
      grant("d", { kind: "user", id: "u4", label: "Auditor Four" }, "saros", "auditor"),
      grant("f", { kind: "user", id: "u6", label: "Shut out Six" }, "saros", "governance_admin"),
      grant("e", { kind: "user", id: "u5", label: "Waiting Five" }, "saros", "platform_admin", { state: "pending" }),
    ];
    expect(approvers(apps, grants, { userId: "me" })).toEqual(["Admin Two"]);
    expect(approvers(apps, grants, { userId: "me" }, null, "any")).toEqual(["Access Three", "Admin Two"]);
    expect(approvers(null, grants, {})).toBeNull();
  });
  it("says who approves, or that nobody can yet, or that it is done", () => {
    expect(sentLine(true, ["Admin Two"])).toBe("Waiting for another platform admin: Admin Two. Nothing changes until one of them approves.");
    expect(sentLine(true, [])).toMatch(/there is none yet/);
    expect(sentLine(false, null)).toMatch(/^Done/);
  });
  it("offers groups and Add people only where the sign-in allows them", () => {
    expect(groupsOffered("iap")).toBe(false);
    expect(groupsOffered("oidc")).toBe(true);
    expect(addPeopleOffered("iap")).toBe(false);
    expect(addPeopleOffered("oidc")).toBe(true);
  });
});

describe("Onboard wizard: steps and address checks", () => {
  it("shows only the steps that apply", () => {
    expect(stepsFor("", ["A", "B"])).toEqual(["What is it?"]);
    expect(stepsFor("signin", ["A"])).toEqual(["What is it?", "Name and owner", "Sign-in addresses", "Actions and roles", "Who gets access", "Review"]);
    expect(stepsFor("agent", ["Models", "Review"])).toEqual(["What is it?", "Models", "Review"]);
  });
  it("checks https before anything is sent", () => {
    expect(redirectProblem("https://app.example.test/cb", "X")).toBe("");
    expect(redirectProblem("http://localhost:3000/cb", "X")).toBe("");
    expect(redirectProblem("http://app.example.test/cb", "X")).toMatch(/https/);
    expect(redirectProblem("https://*.example.test/cb", "X")).toMatch(/wildcard/);
    expect(httpsOnlyProblem("http://localhost/bc", "Sign-out notice address")).toMatch(/needs https/);
    expect(addressProblems({ redirects: "", logouts: "", backchannel: "", home: "" })).toHaveLength(1);
    expect(addressProblems({ redirects: "https://a.test/cb", logouts: "", backchannel: "http://a.test/bc", home: "https://a.test" })).toEqual([expect.stringMatching(/Sign-out notice address/)]);
  });
  it("needs no ticket, and every pick names one of the app's roles", () => {
    const d = { ...emptySignin("owner"), label: "Case Desk", redirects: "https://a.test/cb" };
    expect(signinProblems(4, d)).toEqual([]);
    const withAccess = { ...d, access: [{ principal: "user:u1", label: "U One", role: "viewer", where: "everywhere" as const }] };
    expect(signinProblems(4, withAccess)).toEqual([]);
    expect(setupBody(withAccess).grants?.[0]).not.toHaveProperty("granted_via");
    expect(signinProblems(4, { ...withAccess, ticket: "T-9", access: [{ ...withAccess.access[0], role: "ghost" }] })[0]).toMatch(/pick one of the app's roles/);
  });
  it("sends one set-up with the app, its sign-in and its access", () => {
    const d = { ...emptySignin("owner"), label: "Case Desk", redirects: "https://a.test/cb", home: "https://a.test", ticket: "T-9", access: [{ principal: "user:u1", label: "U One", role: "viewer", where: ["country:de"] }] };
    const b = setupBody(d);
    expect(b.name).toBe("case-desk");
    expect(b.client?.home_url).toBe("https://a.test");
    expect(b.grants).toEqual([{ principal: "user:u1", role: "viewer", scopes: ["country:de"], granted_via: "T-9" }]);
    expect(reviewLine(d, true)).toMatch(/cannot be one of the people given access/);
    expect(reviewLine(d, false)).toBe("This sets up the app, its sign-in and the access above at once.");
    expect(reviewLine({ access: [] }, true)).toMatch(/goes for approval as one request/);
    expect(reviewLine({ access: [] }, false)).not.toMatch(/approv/);
    expect(reviewLine({ access: [] }, null)).toMatch(/may wait/);
    expect(shortName("2nd Desk")).toBe("app-2nd-desk");
  });
});

describe("a change that waits stays on the People page", () => {
  it.each([null, "self", [], ["Admin Two"]] as const)("whoever may approve it (%j)", (who) => {
    for (const takes of ["platform_admin", "any"] as const) expect(stillWaits(`Access for Desk. ${sentLine(true, who as never, takes)}`)).toBe(true);
    expect(stillWaits(outcomeLine("Limits sent.", true, { approvers: { you: false, names: ["Bea"] } }))).toBe(true);
  });
  it("one that is done does not", () => {
    expect(stillWaits(sentLine(false, null))).toBe(false);
    expect(stillWaits(outcomeLine("Limits sent.", false, {}))).toBe(false);
    expect(readFileSync("components/access/manage/people-page.tsx", "utf8")).toContain("if (stillWaits(text)) setNote(text);");
  });
});
