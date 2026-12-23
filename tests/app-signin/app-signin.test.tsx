import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

vi.mock("@/lib/use-session", () => ({ useSession: () => ({ loaded: true, session: { permissions: ["identity", "iam"], appRoles: ["platform_admin"] } }) }));

import { samlSpOf, ssoClientOf, type SsoClient } from "@/lib/api/access-ui";
import { ToastProvider } from "@/components/kit/Toast";
import { changeAddresses, itemOf, readSetupCheck, replaceSecret, sayFailed, type AttemptStep, type SetupReport } from "@/lib/api/app-signin";
import { Checks, Connection, Standing, samlLine } from "@/components/app-signin/app-sign-in";
import { bodyOf, changeOf, plain } from "@/components/app-signin/setup-dialog";
import { OVERLAPS, SecretLines } from "@/components/app-signin/secret";
import { DeniedNotice } from "@/components/app-signin/denied-page";
import { IF_FAILING, deploymentFaults, quietText, verdict, whenHere, wordOf } from "@/components/app-signin/words";
import { FRAMELESS } from "@/components/shell/nav";

const ROOT = path.join(__dirname, "..", "..");
const text = (el: unknown) => renderToStaticMarkup(el as never).replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();
const step = (s: AttemptStep["step"], ok = true, fault: string | null = null): AttemptStep => ({ step: s, ok, fault, sentence: "", at: "2026-12-23T00:00:00.000Z", who_fixes: null });
const report = (over: Partial<SetupReport> = {}): SetupReport => ({ client_id: "sso_x", app: "case-desk", checked_at: "2026-12-23T00:00:00.000Z", home_url: null, secrets: [], ready: false, items: [], attempt: null, ...over });
const client: SsoClient = {
  client_id: "sso_x", app: "case-desk", name: "case-desk sign-in", kind: "confidential", auth_method: "client_secret_basic", redirect_uris: ["https://a.test/cb", "https://b.test/cb"],
  post_logout_redirect_uris: [], backchannel_logout_uri: "https://a.test/out", home_url: null, request_access: null, jwks_uri: null, secret_set: true, state: "active", version: 3, change_id: null,
  last_sign_in_at: null, for_the_app_team: null, not_configured: null,
};
const answer = (status: number, body: unknown) => vi.fn(async (_url: unknown, _init?: RequestInit) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
afterEach(() => vi.unstubAllGlobals());

describe("nothing unseen reads as good", () => {
  it("passes a test only when the app proved itself in it, and any failed step fails it", () => {
    expect(verdict(null)).toBe("waiting");
    expect(verdict(report())).toBe("waiting");
    expect(verdict(report({ attempt: { started_at: "", redirect_uri: "", steps: [step("authorize"), step("access")] } }))).toBe("waiting");
    expect(verdict(report({ attempt: { started_at: "", redirect_uri: "", steps: [step("authorize"), step("access"), step("token")] } }))).toBe("passed");
    expect(verdict(report({ attempt: { started_at: "", redirect_uri: "", steps: [step("authorize"), step("access", false, "no_access")] } }))).toBe("failed");
  });
  it("reads a state it does not know as not seen", () => expect(itemOf({ item: "secret", state: "splendid" }).state).toBe("unknown"));
  it("says set for a stored value, works only for something seen", () => {
    expect(wordOf({ item: "issuer", state: "ok" })).toBe("set");
    expect(wordOf({ item: "client_id", state: "ok" })).toBe("set");
    expect(wordOf({ item: "secret", state: "ok" })).toBe("works");
    expect(wordOf({ item: "issuer_answers", state: "unknown" })).toBe("not checked");
    expect(wordOf({ item: "secret", state: "unknown" })).toBe("not seen yet");
  });
  it("stands as works only when the service says ready", () => {
    expect(text(createElement(Standing, { client, report: report(), faults: 0 }))).toBe("not tested yet");
    expect(text(createElement(Standing, { client, report: report({ ready: true }), faults: 0 }))).toBe("works");
    expect(text(createElement(Standing, { client, report: report({ ready: true }), faults: 1 }))).toBe("needs fixing");
    expect(text(createElement(Standing, { client: { ...client, state: "pending" }, report: report({ ready: true }), faults: 0 }))).toBe("waiting for a second administrator");
  });
});

it("says that a change of a live sign-in waits, and who asked for it", () => {
  const card = (c: SsoClient) => text(createElement(ToastProvider, null, createElement(Connection, { app: "case-desk", client: c, main: true, again: () => {}, onMade: () => {} })));
  const line = "A change of this sign-in waits for a second admin, asked by ann@example.test.";
  expect(card(ssoClientOf({ ...client, change_waits: { asked_by: "ann@example.test" } }))).toContain(line);
  expect(card(ssoClientOf({ ...client, change_waits: null }))).not.toContain("waits for a second admin");
});

it("says that a change of the SAML sign-in waits, that it could not be read, or nothing", () => {
  const sp = (change_waits: unknown) => ({ state: "ok" as const, data: samlSpOf({ entity_id: "https://sp.test", change_waits }) });
  expect(samlLine(sp({ asked_by: "ann@example.test" }))).toBe("A change of this SAML sign-in waits for a second admin, asked by ann@example.test.");
  expect(samlLine(sp(null))).toBe("");
  expect(samlLine({ state: "ok", data: null })).toBe("");
  expect(samlLine({ state: "error", status: 500, message: "x" })).toContain("could not be read");
});

describe("a fault says what and who", () => {
  const faulty = itemOf({ item: "secret", state: "fault", fault: "secret_wrong", sentence: "The app's secret was refused.", who_fixes: "app_team" });
  it("names who fixes it and never the code", () => {
    const said = text(createElement(Checks, { report: report({ items: [faulty] }) }));
    expect(said).toContain("The app's secret was refused. To fix: the app's team.");
    expect(said).not.toContain("secret_wrong");
  });
  it("always points to the test, in fixed words, and says a time in the reader's own zone", () => {
    expect(text(createElement(Checks, { report: report({ items: [] }) }))).toBe(IF_FAILING);
    expect(whenHere("2026-12-24T04:00:00.000Z", "Asia/Kolkata")).toBe("24 December 2026, 09:30 IST");
    expect(whenHere("2026-12-24T04:00:00.000Z", "Asia/Calcutta")).toMatch(/09:30 IST$/);
    expect(whenHere("2026-12-24T04:00:00.000Z", "UTC")).toBe("24 December 2026, 04:00 UTC");
  });
  it("tells a deployment's own fault from an app's", () => {
    const issuer = itemOf({ item: "issuer", state: "fault", fault: "issuer_not_set", who_fixes: "devops" });
    expect(deploymentFaults([faulty, issuer])).toEqual([issuer]);
  });
  it("says why nobody may be arriving, and that the address is private when it is", () => {
    const issuer = itemOf({ item: "issuer", state: "ok", value: "https://saros-sandbox.autogrc.cloud/api/sdk/sso" });
    const inside = itemOf({ item: "issuer_answers", state: "unknown", sentence: "Not checked. It is a private address: only servers on the company's network can reach it." });
    expect(quietText([issuer])).toContain("cannot reach https://saros-sandbox.autogrc.cloud/api/sdk/sso. To fix: the app's team.");
    expect(quietText([issuer, inside])).toContain("must be on the company's network");
  });
  it("turns a failed call into words", () => {
    expect(sayFailed({ state: "error", status: null, message: "x" }, "Saving")).toMatch(/did not answer/);
    expect(sayFailed({ state: "error", status: 403, message: "x (403 from POST /api)" }, "Saving")).not.toMatch(/api|403/);
    expect(sayFailed({ state: "error", status: 500, message: "boom", body: { error: "stack" } }, "Saving")).toBe("Saving failed. Try again in a minute.");
    expect(sayFailed({ state: "error", status: 409, message: "x", body: { error: "the client changed" } }, "Saving")).toBe("The client changed.");
  });
  it("says the field's own name in the service's sentence", () => expect(plain("redirect_uris[0] must be https", "redirect_uris", "Return address")).toBe("Return address must be https."));
});

describe("changing addresses", () => {
  const form = { redirect: "https://new.test/cb", after: "", message: "", home: "https://a.test/", ask: "", proof: "client_secret_basic" as const };
  it("sends only what changed, keeps further addresses and takes away what was emptied", () => {
    expect(changeOf(bodyOf("case-desk", form, client), client)).toEqual({ redirect_uris: ["https://new.test/cb", "https://b.test/cb"], backchannel_logout_uri: null, home_url: "https://a.test/" });
    expect(changeOf(bodyOf("case-desk", { ...form, redirect: "https://a.test/cb", message: "https://a.test/out", home: "" }, client), client)).toEqual({});
  });
  it("writes with the version it read", async () => {
    const f = answer(200, { client_id: "sso_x" });
    vi.stubGlobal("fetch", f);
    await changeAddresses("case-desk", client, { home_url: null }, "why");
    expect(JSON.parse(String(f.mock.calls[0][1]?.body))).toEqual({ home_url: null, expected_version: 3, reason: "why" });
  });
});

describe("reading the check", () => {
  it("asks for this test's own attempt", async () => {
    const f = answer(200, { client_id: "sso_x", app: "case-desk", checked_at: "2026-12-23T00:00:00.000Z", ready: "yes", items: [], attempt: null });
    vi.stubGlobal("fetch", f);
    const r = await readSetupCheck("case-desk", "sso_x", { since: "2026-12-23T00:00:00.000Z" });
    expect(String(f.mock.calls[0][0])).toContain("/check?since=2026-12-23T00%3A00%3A00.000Z");
    expect(r.state === "ok" && r.data.ready).toBe(false); // only true is ready
  });
});

describe("the refusal page", () => {
  it("is mounted, frameless, and says how to ask", () => {
    expect(readFileSync(path.join(ROOT, "app/sso/denied/page.tsx"), "utf8")).toContain("DeniedPage");
    expect(FRAMELESS).toContain("/sso/denied");
    const said = text(createElement(DeniedNotice, { info: { app: "case-desk", display_name: "Case Desk", home_url: "https://desk.test/", request_access: "Ask Ada" } }));
    expect(said).toContain("You don't have access to Case Desk");
    expect(said).toContain("Ask Ada");
    expect(said).toContain("Back to Case Desk");
  });
});

it("uses the design system only: tokens, no raw colour, no typed symbol, no older component", () => {
  const dir = path.join(ROOT, "components/app-signin");
  for (const f of readdirSync(dir)) {
    const src = readFileSync(path.join(dir, f), "utf8");
    expect(src, f).not.toMatch(/#[0-9a-fA-F]{3,8}\b(?!;)/);
    expect(src, f).not.toMatch(/rgb\(|className="[^"]*(bg-|text-)/);
    expect(src, f).not.toMatch(/[→←✓✗×★⚠…]/);
    for (const m of src.matchAll(/import \{([^}]*)\} from "\.\.\/ui"/g)) expect(m[1].trim(), f).toBe("useGate");
  }
});

describe("replacing the secret", () => {
  it("offers the same overlaps as an agent key, a day first, and sends the one picked", async () => {
    expect(OVERLAPS.map((o) => o.hours)).toEqual([24, 168, 0]);
    const f = answer(200, { client_id: "sso_x", client_secret: "new", old_stops_at: "2026-12-24T00:00:00.000Z" });
    vi.stubGlobal("fetch", f);
    const kept = await replaceSecret("case-desk", client, 24, "why");
    expect(JSON.parse(String(f.mock.calls[0][1]?.body))).toEqual({ overlap_hours: 24, reason: "why" });
    expect(kept.state === "ok" && kept.data).toEqual({ secret: "new", oldStopsAt: "2026-12-24T00:00:00.000Z" });
    const now = await replaceSecret("case-desk", client, 0, "why");
    expect(now.state === "ok" && now.data.oldStopsAt).toBe(null);
  });
});

it("shows each secret's age and use, flags disuse, and promises no end", () => {
  const fact = { which: "current" as const, id: null, created_at: "2026-01-02T00:00:00.000Z", last_used_at: null, last_used_from: null, stops_at: null, unused: true };
  const said = text(createElement(SecretLines, { secrets: [fact, { ...fact, which: "old" as const, id: "os-1", last_used_at: "2026-01-03T00:00:00.000Z", last_used_from: "10.10.1.5, desk/1", stops_at: "2026-01-04T00:00:00.000Z", unused: false }], off: false, onStop: () => undefined }));
  expect(said).toMatch(/Client secret Made .*2026.*No use seen yet\. .*It works until you replace it\. unused for 90 days/);
  expect(said).not.toContain("Stop all old secrets now");
  const two = text(createElement(SecretLines, { secrets: [fact, { ...fact, which: "old" as const, id: "os-1" }, { ...fact, which: "old" as const, id: "os-2" }], off: false, onStop: () => undefined }));
  expect(two.match(/Stop the old secret now/g)).toHaveLength(2);
  expect(two).toContain("Stop all old secrets now");
  expect(said).toMatch(/Old client secret .*from 10\.10\.1\.5, desk\/1\. The old secret works until .* Stop the old secret now/);
});
