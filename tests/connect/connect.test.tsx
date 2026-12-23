/**
 * Connect's screens from the service's answer: every value with where it came from or who sets it, one set of addresses at a time,
 * no link for a team member, and a new key drawn only where it is shown once.
 */
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: () => {} }) }));

import type { ConnectKey, ConnectPage } from "@/lib/api/connect";
import { ConnectBody } from "@/components/connect/connect";
import { localTimes, refOf, stopsText } from "@/components/connect/words";
import { stopped } from "@/components/connect/secrets";
import { whoText } from "@/components/connect/parts";
import { standingWords } from "@/components/connect/state";

const value = (key: string, group: "address" | "identity", v: string | null, more: object = {}) => ({ key, group, label: key, what: "What it is.", value: v, source: "the register", unset: v ? null : "Not set. DevOps sets IT.", note: null, ...more });

const page = (over: Partial<ConnectPage> = {}): ConnectPage => ({
  app: { ref: "one", id: "one", name: "One", sort: "agent", kind: "Agent", retired: false },
  via: "team",
  may: { key: true, secret: true, first_secret: true, test: true, env: true, team: false },
  values: [value("address_cluster", "address", "http://saros.inside.svc", { where: "cluster" }), value("address_outside", "address", null, { where: "outside" }), value("app_id", "identity", "one")],
  addresses: { cluster: { address: "http://saros.inside.svc", note: "" }, outside: { address: null, note: "Not set." } },
  env_file: "saros-one.env",
  own_side: [
    { id: "network", do: "Let your namespace send traffic to Saros", detail: "Ask your Saros admin to confirm it.", value: "inside", unset: null },
    { id: "address", do: "Point your app at it", detail: "", value: null, unset: "Not known. DevOps sets IT." },
  ],
  models: { allowed: Array.from({ length: 7 }, (_, i) => ({ id: `model-${i}`, label: "", location: null, kind: "chat" })), default: "model-0" },
  granted: { tools: [], datasets: [], stores: [] },
  keys: [{ id: "k1", prefix: "afatt_abcdefgh", state: "live", created_at: "2026-12-01T00:00:00Z", created_by: "a@example.com", expires_at: null, last_used_at: null }],
  signin: null,
  signin_unread: false,
  access_admins: { role: "Access admin", people: ["Ana Rao", "Ben Osei", "Chidi Nwosu", "Dana Weiss"], link: null },
  approval: null,
  owed: [{ id: "approval", what: "Approval", state: "waiting", detail: "Its key does not work until then.", who: { role: "A second platform admin", people: ["A", "B", "C", "D"], link: null }, action: "Approve it", for_owner: true }],
  standing: { state: "stopped", stops: 1, last_at: null, key_unused: false },
  notices: [],
  channels: { on: [], says: "Shown in Saros only: no email or webhook is configured on this deployment." },
  ...over,
});
const draw = (p: ConnectPage) => renderToStaticMarkup(h(ConnectBody, { page: p, onChanged: () => {} }));

describe("an app that is not approved", () => {
  const approvers = { role: "Platform admin", people: ["Ana Rao"], link: null };
  it("says its calls are refused, that testing works, and who approves", () => {
    const html = draw(page({ approval: { state: "awaiting", since: "2026-12-22T21:14:35Z", approvers, enforced: true } }));
    expect(html).toContain("Its calls are refused until then, and testing its connection works now.");
    expect(html).toContain("Who can approve: Platform admin: Ana Rao");
  });
  it("one that was already calling is warned about, not said to be refused", () => {
    const html = draw(page({ approval: { state: "awaiting", since: null, approvers, enforced: false } }));
    expect(html).toContain("<b>Not approved yet.</b> Its calls go on meanwhile.");
    expect(html).toContain("Who can approve: Platform admin: Ana Rao");
    expect(html).not.toContain("refused");
  });
});

describe("what is not a fault is not drawn as one", () => {
  it("no default model: the names it may use, not in red", () => {
    const model = { ...value("model", "identity", null, { unset: "No default model: name one of these." }), group: "models" as const };
    const at = (allowed: ConnectPage["models"]["allowed"]) => draw(page({ values: [model], models: { allowed, default: null } })).split('data-value="model"')[1].slice(0, 700);
    const some = at([{ id: "chat-a", label: "", location: null, kind: "chat" }]);
    expect(some).toContain("name one of these.");
    expect(some).toContain("chat-a");
    expect(some).not.toContain("--ar-err");
    expect(at([])).toContain("--ar-err");
  });
  it("a key that was made and has not called yet", () => {
    const key = { id: "key", what: "Its key", state: "not known" as const, detail: "A key was made.", who: { role: "The app's team" }, action: "", for_owner: false };
    const at = (key_unused: boolean) => draw(page({ owed: [key], standing: { state: "ready", stops: 0, last_at: null, key_unused } }));
    expect(at(true)).toContain("not used yet");
    expect(at(false)).toContain("not known");
  });
});

describe("what it comes to", () => {
  const item = (id: string, state: "done" | "missing", detail = "") => ({ id, what: id, state, detail, who: { role: "Access admin" }, action: "", for_owner: true });
  it("a working app is said to work, with its last call, though its team is not named", () => {
    const html = draw(page({ owed: [item("approval", "done", "Approved by Ana Rao, 2026-12-22T21:14:35Z."), item("team", "missing")], standing: { state: "working", stops: 0, last_at: "2026-12-22T21:14:35Z", key_unused: false } }));
    expect(html).toContain("<b>Connected and working.</b> Last call answered 2");
    expect(html).not.toContain("before this app works");
    expect(html).toContain("1 of 2 done");
  });
  it("counts only what stops it", () => {
    const html = draw(page({ owed: [item("models", "missing"), item("team", "missing")], standing: { state: "stopped", stops: 1, last_at: null, key_unused: false } }));
    expect(html).toContain("1 thing to settle before this app works.");
  });
});

describe("not connected yet", () => {
  it("says Saros is ready only when the service does", () => {
    const at = (state: ConnectPage["standing"]["state"], stops = 0) => draw(page({ owed: [], standing: { state, stops, last_at: null, key_unused: false } }));
    expect(at("ready")).toContain("<b>Not connected.</b> Saros is ready for this app. Next step: its team connects it.");
    for (const html of [at("unconnected"), at("stopped", 2)]) {
      expect(html).toContain("<b>Not connected.</b>");
      expect(html).not.toContain("Saros is ready");
    }
    expect(at("stopped", 2)).toContain("2 things to settle before this app works.");
  });
  it("is grey, and an app that worked and is stopped is not called unconnected", () => {
    expect(standingWords({ state: "ready", stops: 0, last_at: null, key_unused: false }, false)?.tone).toBe("neutral");
    expect(standingWords({ state: "stopped", stops: 1, last_at: "2026-12-22T21:14:35Z", key_unused: false }, false)).toMatchObject({ tone: "warn", word: "Stopped" });
    expect(standingWords({ state: "retired", stops: 0, last_at: null, key_unused: false }, false)).toBeNull();
  });
});

describe("naming the app's team", () => {
  const team = { id: "team", what: "People on the app's team", state: "missing" as const, detail: "Nobody is named.", who: { role: "Access admin", people: ["Ana Rao"], link: "/workloads?open=one&rec=connect" }, action: "Name the app's team", for_owner: true };
  it("is a button in place for who may, never a link back to this page", () => {
    const html = draw(page({ owed: [team], may: { ...page().may, team: true } }));
    expect(html).toMatch(/<button[^>]*>Name the app&#x27;s team/);
    expect(html).not.toContain("rec=connect");
  });
  it("is said with who does it for everyone else", () => {
    const html = draw(page({ owed: [team] }));
    expect(html).not.toMatch(/<button[^>]*>Name the app/);
    expect(html).toContain("Name the app&#x27;s team. Access admin: Ana Rao");
  });
});

describe("the Connect page", () => {
  it("shows the chosen place's address, its source, and what the team does on its side", () => {
    const html = draw(page());
    expect(html).toContain("http://saros.inside.svc");
    expect(html).toContain("From the register.");
    expect(html).not.toContain('data-value="address_outside"');
    expect(html).toContain("On your side");
    expect(html).toContain("Not known. DevOps sets IT.");
  });
  it("offers a secret nobody was shown once, to the team or owner alone, and asks nothing about an old one", () => {
    const one = { client_id: "sso_1", name: "Desk", state: "active", secret: true, secret_shown: "nobody" as const, last_sign_in_at: null, secrets: [{ which: "current" as const, id: null, created_at: null, last_used_at: null, last_used_from: null, stops_at: null, unused: false }] };
    const at = (first_secret: boolean, shown: "nobody" | "setup" | "made" = "nobody") => draw(page({ may: { ...page().may, first_secret }, signin: { app: "desk", clients: [{ ...one, secret_shown: shown }] } }));
    expect(at(true)).toContain("Your secret is ready.");
    expect(at(true)).toContain("Show it once");
    expect(at(true)).not.toContain("Replace the secret");
    expect(at(true)).not.toContain("was shown the first secret");
    expect(at(false)).not.toContain("Show it once");
    expect(at(false)).toContain("Only the app&#x27;s team or its owner can show it, once.");
    expect(at(true, "setup")).toContain("The admin who set it up was shown the first secret.");
    expect(at(true, "made")).toContain("Its secret was shown once, to whoever made it.");
    expect(at(true, "made")).toContain("Replace the secret");
  });
  it("says a replaced key was not used yet, never that none works", () => {
    const left = { state: "unconnected" as const, stops: 0, last_at: "2026-12-22T21:14:35Z" };
    expect(standingWords({ ...left, key_unused: true }, false)).toMatchObject({ word: "Not connected yet", said: "Its new key hasn't been used." });
    expect(standingWords({ ...left, key_unused: false }, false)?.said).toBe("None of its keys works now.");
  });
  it("lists each sign-in secret that works with its own time, and stops one or all", () => {
    const secret = (which: "current" | "old", id: string | null, stops_at: string | null) => ({ which, id, created_at: "2026-12-01T00:00:00Z", last_used_at: null, last_used_from: null, stops_at, unused: false });
    const client = { client_id: "sso_1", name: "Desk", state: "active", secret: true, secret_shown: "setup" as const, last_sign_in_at: null, secrets: [secret("current", null, null), secret("old", "os-1", "2026-12-24T00:00:00Z"), secret("old", "os-2", "2026-12-30T00:00:00Z")] };
    const html = draw(page({ signin: { app: "desk", clients: [client] } }));
    expect(html.match(/data-secret-fact="old"/g)).toHaveLength(2);
    expect(html).toContain("Stop all old secrets now");
    expect(html).toContain("Replace the secret");
    expect(html).toContain("If you do not have it, replace it.");
    expect(html).toContain("Only an access admin can run Test sign-in.");
    expect(html).toContain("Ana Rao, Ben Osei, Chidi Nwosu, Dana Weiss");
    expect(html).not.toMatch(/<button[^>]*>Test sign-in/);
  });
  it("tells a team with no sign-in who registers it, by name, and what to send", () => {
    const html = draw(page({ signin: { app: "desk", clients: [] } }));
    for (const said of ["Only an access admin can register it.", "Return address", "Sign-out address", "Ana Rao, Ben Osei, Chidi Nwosu, Dana Weiss"]) expect(html).toContain(said);
    expect(draw(page({ signin: { app: "desk", clients: [] }, access_admins: { role: "Access admin", people: [], link: null } }))).toContain("Nobody is an access admin on this Saros now.");
    expect(draw(page({ signin: { app: "desk", clients: [], saml: {} } }))).not.toContain("is not registered");
    expect(draw(page())).not.toContain("data-sign-in");
  });
  it("says who sets a value it does not have, and shows no copy button for it", () => {
    const html = draw(page({ addresses: { cluster: { address: null, note: "" }, outside: { address: "https://x.example.com", note: "" } } }));
    expect(html).toContain('data-value="address_outside"');
    expect(html).toContain("Not set. DevOps sets IT.");
    expect(html).not.toContain('aria-label="Copy address_outside"');
    expect(html).not.toContain("On your side");
  });
  it("names who acts, and gives a team member no link", () => {
    const html = draw(page());
    expect(html).toContain("Approve it. A second platform admin: A, B, C and 1 more");
    expect(html).not.toContain("href=");
  });
  it("shows five models and puts the rest behind More", () => {
    const html = draw(page());
    expect(html).toContain("model-4");
    expect(html).not.toContain("model-5");
    expect(html).toContain("More models (2)");
  });
  it("has one primary button, and cannot revoke the only key", () => {
    const html = draw(page());
    expect(html.match(/data-v="primary"/g)).toHaveLength(1);
    expect(html).not.toContain("Revoke");
  });
  it("never says a message was sent", () => {
    const html = draw(page({ notices: [{ event: "key_made", what: "A new key was made.", by: "a@example.com", at: "2026-12-01T00:00:00Z", old_stops_at: "2026-12-02T00:00:00Z", queued: ["email"] }] }));
    expect(html).toContain("Queued for email.");
    expect(html.toLowerCase()).not.toMatch(/\bsent\b/);
  });
  it("retired: says so, and offers no action", () => {
    const html = draw(page({ app: { ...page().app, retired: true }, may: { key: false, secret: false, first_secret: false, test: false, env: false, team: false } }));
    expect(html).toContain("This app is retired");
    expect(html).not.toContain("Replace the key");
  });
});

describe("its words", () => {
  it("an old secret stops at once, an old key later", () => {
    expect(stopsText("2026-12-01T00:00:00Z", "2026-12-01T00:00:00Z")).toBe("The old one stopped at once.");
    expect(stopsText("2026-12-01T00:00:00Z", "2099-12-02T00:00:00Z")).toMatch(/^The old one works until 2 December 2099, /);
    expect(stopsText("2025-12-01T00:00:00Z", "2025-12-02T00:00:00Z")).toMatch(/^The old one stopped 2 December 2025, /);
    expect(stopsText("2026-12-01T00:00:00Z", null)).toBe("");
  });
  it("a role with nobody in it is still named", () => expect(whoText({ role: "DevOps", people: [] })).toBe("DevOps"));
});

describe("a broken address", () => {
  it("is kept as it stands, and never throws", () => {
    expect(refOf("app%3Adesk")).toBe("app:desk");
    for (const bad of ["%E0%A4%A", "%", "%zz"]) expect(refOf(bad)).toBe(bad);
  });
});

describe("times and keys", () => {
  it("writes each time in a service's sentence as the reader's own clock shows it", () => {
    const said = localTimes("It waits for approval since 2026-12-22T21:14:35.215Z. Another 2026-12-22T21:14:35+00:00.");
    expect(said).not.toMatch(/T21:14|Z\./);
    expect(said).toMatch(/^It waits for approval since .*2026.*\. Another .*2026.*\.$/);
    expect(localTimes("No time in it: 2026-12-22")).toBe("No time in it: 2026-12-22");
  });
  it("says so when a key just made was replaced by somebody else at the same moment", () => {
    const k = (id: string, state: ConnectKey["state"]): ConnectKey => ({ id, prefix: "x", state, created_at: "", created_by: "", expires_at: null, last_used_at: null });
    expect(stopped([k("mine", "expired"), k("theirs", "live")], "mine")).toBe(true);
    expect(stopped([k("mine", "overlap")], "mine")).toBe(false);
    expect(stopped([k("old", "live")], "mine"), "the list was read before it was made").toBe(false);
  });
});
