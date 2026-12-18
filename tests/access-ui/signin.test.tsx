import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * W3-access-ui-O-01 (Sign-in) and A-50 (RW-94 auth_time line): IAM -> Sign-in over authz's answers, recorded in a scratch copy of
 * authz's workspace against its Entra stand-in by fixtures/record_authz_signin_answers.py. No answer carries a client secret (the
 * recorder asserts it); the issuer and redirect URI are the stand-in's.
 */

let roles: { permissions: string[]; appRoles: string[] } = { permissions: ["view", "identity", "iam"], appRoles: ["platform_admin"] };
vi.mock("@/lib/use-session", () => ({ useSession: () => ({ loaded: true, session: roles }) }));
vi.mock("@/components/drill", () => ({
  DrillModal: ({ title, subtitle, children }: { title: string; subtitle?: string; children: unknown }) =>
    createElement("div", { role: "dialog", "aria-label": title }, createElement("p", null, subtitle ?? ""), children as never),
}));

import {
  activateSignIn,
  checkSignIn,
  readSignIn,
  revertSignIn,
  saveSignInDraft,
  signInDraftBody,
  signInTestPath,
  SIGNIN_RECOVERY_PATH,
  type SignInForm,
  type SignInStatus,
} from "@/lib/api/access-ui";
import {
  AUTH_TIME_LINE,
  PasteValues,
  SignInBody,
  SignInSteps,
  activatedLine,
  returnedDraftOf,
  shownTest,
  storeTestInTab,
  takeTestReturn,
  testLine,
  testPassedBy,
  TESTED_MESSAGE,
  TEST_IN_TAB_KEY,
  TEST_IN_TAB_TTL_MS,
} from "@/components/access/signin/setup";
import { ReasonProvider } from "@/components/access/editor/reason";

type Answer = { status: number; body?: unknown; location?: string; text?: string };
const A = JSON.parse(readFileSync(path.join(__dirname, "fixtures", "authz-signin-answers.json"), "utf8")) as Record<string, Answer>;
const reply = (a: Answer) => vi.fn(async () => new Response(JSON.stringify(a.body), { status: a.status, headers: { "content-type": "application/json" } }));
const router404 = () =>
  vi.fn(async (url: unknown, init?: RequestInit) => new Response(JSON.stringify({ error: `this service has no address ${init?.method ?? "GET"} ${new URL(String(url), "http://x").pathname}` }), { status: 404, headers: { "content-type": "application/json" } }));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/\s+/g, " ").trim();
const render = (el: unknown) => renderToStaticMarkup(createElement(ReasonProvider, null, el as never));
const buttons = (html: string) => html.match(/<button[^>]*>(?:(?!<\/button>)[\s\S])*<\/button>/g) ?? [];
const button = (html: string, label: string) => buttons(html).find((b) => b.includes(`>${label}<`));
const ok = <T,>(r: { state: string; data?: T }): T => {
  expect(r.state).toBe("ok");
  return (r as { data: T }).data;
};
const bodyOf = (f: ReturnType<typeof vi.fn>) => JSON.parse(String((f.mock.calls[0] as unknown as [string, RequestInit])[1].body));
const urlOf = (f: ReturnType<typeof vi.fn>) => String((f.mock.calls[0] as unknown as [string])[0]);
async function status(name: string): Promise<SignInStatus> {
  vi.stubGlobal("fetch", reply(A[name]));
  return ok(await readSignIn());
}
const steps = (s: SignInStatus, returnedFor: string | null = null) => render(createElement(SignInSteps, { status: s, reload: () => {}, returnedFor }));

afterEach(() => {
  vi.unstubAllGlobals();
  roles = { permissions: ["view", "identity", "iam"], appRoles: ["platform_admin"] };
});

describe("W3-access-ui-O-01: IAM -> Sign-in, read", () => {
  it("nothing stored: the deployment's settings are in use, the locked fields show their setting, Test and Activate wait for a draft", async () => {
    const s = await status("status_none");
    expect(s.active).toBeNull();
    expect(s.draft).toBeNull();
    const html = steps(s);
    const t = text(html);
    expect(t).toContain("In use Your deployment's own settings.");
    expect(html).toContain('data-locked="client_id"');
    // The setting's name is on hover, not printed.
    expect(t).toContain("Set by your deployment");
    expect(t).not.toContain("OIDC_CLIENT_ID");
    expect(html).toContain('title="Setting: OIDC_CLIENT_ID"');
    expect(html).toContain('title="Setting: OIDC_ISSUER"');
    expect(html).not.toContain('aria-label="Application (client) ID"');
    expect(t).toContain("Save a draft first.");
    for (const label of ["Test sign-in", "Activate"]) expect(button(html, label), label).toMatch(/disabled=""/);
    expect(button(html, "Revert to previous")).toBeUndefined();
  });

  it("the values to add in Entra come from the service, each with Copy; permissions say why and which needs admin consent", async () => {
    const s = await status("status_none");
    const html = render(createElement(PasteValues, { paste: s.paste, credential: "secret" }));
    const t = text(html);
    expect(t).toContain(`Redirect URI (Web) ${s.paste.redirect_uri}`);
    expect(t).toContain(`Front-channel logout URL ${s.paste.logout_url}`);
    expect(s.paste.permissions.map((p) => p.permission)).toEqual(["openid profile email", "User.Read.All"]);
    expect(t).toContain("User.Read.All");
    expect(t).toContain("read users and moves for sync; needs admin consent");
    expect((html.match(/aria-label="Copy[^"]*"|>Copy</g) ?? []).length).toBeGreaterThanOrEqual(4);
    expect(t).not.toContain("Federated audience");
  });

  it("A-50 / RW-94: the Entra step recommends the auth_time optional claim, in one line", async () => {
    const s = await status("status_none");
    const html = render(createElement(PasteValues, { paste: s.paste, credential: "secret" }));
    expect(text(html)).toContain(AUTH_TIME_LINE);
    expect(AUTH_TIME_LINE).toMatch(/auth_time/);
    expect(AUTH_TIME_LINE.split(/(?<=\.)\s/).length).toBe(1);
  });

  it("a federated credential shows the federated values to paste instead of a secret field", async () => {
    expect(A.federated_draft.status).toBe(201);
    const s = await status("status_none");
    const html = render(createElement(PasteValues, { paste: s.paste, credential: "google-workload-identity" }));
    expect(text(html)).toContain("Federated audience api://AzureADTokenExchange");
    expect(text(html)).toContain("Federated issuer https://accounts.google.com");
  });

  it("a draft: shown beside what is in use, the secret field is empty and says one is stored, Test and Activate are on", async () => {
    const s = await status("status_draft");
    expect(s.draft?.secret_set).toBe(true);
    expect(JSON.stringify(A.status_draft.body)).not.toMatch(/client_secret"|secret_ref/);
    const html = steps(s);
    expect(text(html)).toContain(`Draft tenant ${s.draft?.tenant_id}, client ${s.draft?.client_id}, client secret stored`);
    expect(html).toMatch(/type="password"[^>]*value=""|value=""[^>]*type="password"/);
    expect(html).toContain("A secret is stored; type a new one to replace it");
    expect(text(html)).toContain("activating needs a passed test");
    for (const label of ["Test sign-in", "Activate"]) expect(button(html, label), label).not.toMatch(/disabled=""/);
  });

  it("active with a previous configuration: Revert is offered, solid red", async () => {
    const s = await status("status_with_previous");
    expect(s.previous).not.toBeNull();
    const html = steps(s);
    const b = button(html, "Revert to previous");
    expect(b).toContain("bg-err text-on-solid");
    expect(text(html)).toContain(`Previous tenant ${s.previous?.tenant_id}`);
  });

  it("the recovery line names the deployment's administrators and links the recovery sign-in by path, never a host", async () => {
    const s = await status("status_active");
    expect(s.recovery_available).toBe(true);
    const html = steps(s);
    expect(text(html)).toContain(s.recovery);
    expect(html).toContain(`href="${SIGNIN_RECOVERY_PATH.replace(/&/g, "&amp;")}"`);
    expect(SIGNIN_RECOVERY_PATH.startsWith("/api/auth/login?bootstrap=1")).toBe(true);
    expect(text(html)).toContain(s.proven);
    expect(text(steps({ ...s, recovery_available: false }))).toContain("No recovery sign-in");
  });

  it("the auditor reads the page; every change is off with the iam reason, and the doors answer 403", async () => {
    roles = { permissions: ["view", "identity"], appRoles: ["auditor"] };
    const s = await status("status_auditor");
    const html = steps({ ...s, draft: (await status("status_draft")).draft });
    for (const label of ["Save draft", "Test sign-in", "Activate", "Check connection"]) expect(button(html, label), label).toContain('aria-disabled="true"');
    expect(A.draft_auditor.status).toBe(403);
    expect(A.check_auditor.status).toBe(403);
  });

  it("W3-access-ui-V3-01: without iam step 1 has no field to fill: the stored values as text, no secret input; with iam the four fields are there", async () => {
    const draft = (await status("status_draft")).draft;
    roles = { permissions: ["view", "identity"], appRoles: ["auditor"] };
    const s = { ...(await status("status_auditor")), draft, locked: {} };
    const html = steps(s);
    const step1 = html.slice(html.indexOf('data-step="1"'), html.indexOf('data-step="2"'));
    expect(step1).toContain("data-connect-read-only");
    expect(step1).not.toMatch(/<input|<textarea|<select|role="combobox"|type="password"/);
    const t = text(step1);
    expect(t).toContain(`Directory (tenant) ID ${draft?.tenant_id}`);
    expect(t).toContain(`Application (client) ID ${draft?.client_id}`);
    expect(t).toContain("Credential Client secret");
    expect(t).toContain("Client secret Stored; never shown.");
    expect(button(step1, "Save draft")).toContain('aria-disabled="true"');
    // A locked client id is still shown as the deployment sets it.
    const lockedHtml = steps({ ...s, locked: (await status("status_none")).locked });
    expect(text(lockedHtml)).toContain("Set by your deployment");
    expect(lockedHtml).toContain('title="Setting: OIDC_CLIENT_ID"');
    roles = { permissions: ["view", "identity", "iam"], appRoles: ["platform_admin"] };
    const admin = steps(s);
    const adminStep1 = admin.slice(admin.indexOf('data-step="1"'), admin.indexOf('data-step="2"'));
    for (const label of ["Directory (tenant) ID", "Application (client) ID", "Credential", "Client secret"]) expect(adminStep1, label).toContain(`aria-label="${label}"`);
    expect(adminStep1).toContain('type="password"');
    expect(adminStep1).not.toContain("data-connect-read-only");
  });

  it("W3-access-ui-V3-01: without iam and with nothing saved, step 1 says so once and shows only what the deployment sets, never a field as 'not set'", async () => {
    roles = { permissions: ["view", "identity"], appRoles: ["auditor"] };
    for (const name of ["status_auditor", "status_none"]) {
      const s = await status(name);
      expect(s.draft, name).toBeNull();
      expect(s.active, name).toBeNull();
      const html = steps(s);
      const step1 = html.slice(html.indexOf('data-step="1"'), html.indexOf('data-step="2"'));
      expect(step1, name).not.toMatch(/<input|<textarea|<select|role="combobox"|type="password"/);
      const t = text(step1);
      expect(t, name).toContain("No app registration is saved in Saros yet.");
      expect(t, name).toContain(`Application (client) ID ${s.locked.client_id?.value} Set by your deployment`);
      expect(step1, name).toContain('title="Setting: OIDC_CLIENT_ID"');
      expect(t, name).not.toMatch(/Not set|Directory \(tenant\) ID|Credential/);
      expect(button(step1, "Save draft"), name).toContain('aria-disabled="true"');
    }
  });

  it("a router 404 reads as not available; a failed read says so in the service's words", async () => {
    vi.stubGlobal("fetch", router404());
    const r = await readSignIn();
    expect(r.state).toBe("unavailable");
    expect(text(render(createElement(SignInBody, { read: r, reload: () => {} })))).toMatch(/not available on this service yet/i);
  });
});

describe("W3-access-ui-O-01: IAM -> Sign-in, write", () => {
  const FORM: SignInForm = { tenant_id: " t-1 ", client_id: "c-1", credential: "secret", client_secret: "typed" };

  it("the draft body sends a locked client id as the deployment sets it, and the secret only when typed with a secret credential", () => {
    expect(signInDraftBody(FORM, {})).toEqual({ tenant_id: "t-1", client_id: "c-1", credential: "secret", client_secret: "typed" });
    expect(signInDraftBody(FORM, { client_id: { value: "c-0", source: "set by your deployment", setting: "OIDC_CLIENT_ID" } }).client_id).toBe("c-0");
    expect(signInDraftBody({ ...FORM, client_secret: "" }, {})).not.toHaveProperty("client_secret");
    expect(signInDraftBody({ ...FORM, credential: "google-workload-identity" }, {})).not.toHaveProperty("client_secret");
  });

  it("save posts the draft; 201 gives the draft and the values to paste, never the secret", async () => {
    const f = reply(A.draft_saved);
    vi.stubGlobal("fetch", f);
    const d = ok(await saveSignInDraft(FORM, {}));
    expect(urlOf(f)).toBe("/api/auth/signin/draft");
    expect(bodyOf(f).client_secret).toBe("typed");
    expect(d.draft.secret_set).toBe(true);
    expect(d.paste.redirect_uri).toBeTruthy();
    expect(JSON.stringify(A.draft_saved.body)).not.toContain("stored-secret");
  });

  it("refusals keep the field they name: a locked client id (409), a bad tenant and a missing secret (400)", async () => {
    for (const [name, field, said] of [
      ["draft_locked", "client_id", "set by your deployment"],
      ["draft_bad_tenant", "tenant_id", "tenant_id is the directory (tenant) id"],
      ["draft_no_secret", "client_secret", "send client_secret"],
    ] as const) {
      vi.stubGlobal("fetch", reply(A[name]));
      const r = await saveSignInDraft(FORM, {});
      expect(r.state, name).toBe("error");
      if (r.state !== "error") continue;
      expect((r.body as { field?: string }).field).toBe(field);
      expect(r.message).toContain(said);
    }
  });

  it("activate before a passed test is refused in the service's words (409 not_tested)", async () => {
    vi.stubGlobal("fetch", reply(A.activate_not_tested));
    const r = await activateSignIn("d-1");
    expect(r.state).toBe("error");
    if (r.state === "error") expect(r.message).toContain("test this draft first");
  });

  it("the test sign-in opens the login door for this draft; only the service's redirect back counts as passed", () => {
    expect(signInTestPath("a b")).toBe("/api/auth/login?test=a%20b");
    expect(A.test_ok.location).toBe("/iam/sign-in?tested=ok");
    expect(A.test_other_person.status).toBe(403);
    const origin = "https://saros.example.com";
    expect(testPassedBy({ origin, data: { type: TESTED_MESSAGE, draft: "d-1" } }, origin, "d-1")).toBe(true);
    expect(testPassedBy({ origin: "https://elsewhere.example.com", data: { type: TESTED_MESSAGE, draft: "d-1" } }, origin, "d-1")).toBe(false);
    expect(testPassedBy({ origin, data: { type: TESTED_MESSAGE, draft: "d-1" } }, origin, null)).toBe(false);
    expect(testPassedBy({ origin, data: "closed" }, origin, "d-1")).toBe(false);
    const draft = { id: "d-1", state: "draft", tenant_id: "t", client_id: "c", issuer: "i", credential: "secret", secret_set: true };
    expect(testLine("waiting", draft)).not.toMatch(/passed/);
    expect(testLine("passed", draft)).toMatch(/passed/);
  });

  it("back from a passed test in this same tab (popup blocked) the draft's test step reads passed", async () => {
    const s = await status("status_draft");
    const html = steps(s, s.draft!.id);
    expect(text(html)).toContain("The test sign-in passed for this draft. Activate it.");
    expect(html).toMatch(/data-step="3" data-step-done="yes"/);
  });

  it("W3-access-ui-V1-01: ?tested=ok typed into the address is no pass; only a test this tab started, for this draft, counts", async () => {
    const now = 1_765_400_000_000;
    const entry = JSON.stringify({ draft: "d-1", at: now - 1000 });
    expect(returnedDraftOf("?tested=ok", null, now)).toBeNull();
    expect(returnedDraftOf("?tested=no", entry, now)).toBeNull();
    expect(returnedDraftOf("", entry, now)).toBeNull();
    expect(returnedDraftOf("?tested=ok", entry, now)).toBe("d-1");
    const s = await status("status_draft");
    for (const back of [null, "another-draft"]) {
      const html = steps(s, back);
      expect(text(html)).not.toContain("The test sign-in passed");
      expect(html).not.toMatch(/data-step="3" data-step-done="yes"/);
    }
    const src = readFileSync(path.join(__dirname, "..", "..", "components/access/signin/setup.tsx"), "utf8");
    // Test sign-in writes the draft before the window opens; the page takes (reads and drops) the entry and strips ?tested=ok.
    expect(src).toMatch(/storeTestInTab\(window\.sessionStorage, draft\.id, Date\.now\(\)\);\s*const w = window\.open\(/);
    expect(src).toContain("takeTestReturn(window.location.search, window.sessionStorage, Date.now())");
    expect(src).toContain('window.history.replaceState(window.history.state, "", window.location.pathname + window.location.hash)');
    expect(TEST_IN_TAB_KEY).toBe("saros-signin-test-in-tab");
  });

  /** A tab's sessionStorage, as the page sees it. */
  const tabStorage = () => {
    const m = new Map<string, string>();
    return { m, s: { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } };
  };

  it("W3-access-ui-V2-04 (b): the page drops the tab's entry every time it is shown, so a test that did not pass leaves nothing behind", () => {
    const now = 1_765_400_000_000;
    // A same-tab test (popup blocked) that came back without ?tested=ok: the page is shown, takes the entry, passes nothing.
    const tab = tabStorage();
    storeTestInTab(tab.s, "d-1", now);
    for (const search of ["", "?tested=no", "?error=access_denied"]) {
      storeTestInTab(tab.s, "d-1", now);
      expect(takeTestReturn(search, tab.s, now + 5000)).toEqual({ tested: false, draft: null });
      expect(tab.m.has(TEST_IN_TAB_KEY)).toBe(false);
    }
    // A later ?tested=ok typed into that tab: nothing is stored, so no pass.
    expect(takeTestReturn("?tested=ok", tab.s, now + 60_000)).toEqual({ tested: true, draft: null });
    // The real way back: the entry is there, the draft passes once, and the entry is gone at once.
    storeTestInTab(tab.s, "d-1", now);
    expect(takeTestReturn("?tested=ok", tab.s, now + 90_000)).toEqual({ tested: true, draft: "d-1" });
    expect(takeTestReturn("?tested=ok", tab.s, now + 91_000)).toEqual({ tested: true, draft: null });
    // A test left and never come back to this page: the entry goes stale after TEST_IN_TAB_TTL_MS.
    storeTestInTab(tab.s, "d-1", now);
    expect(takeTestReturn("?tested=ok", tab.s, now + TEST_IN_TAB_TTL_MS + 1)).toEqual({ tested: true, draft: null });
    // Unreadable, future-dated or shapeless entries pass nothing (the old bare id included).
    for (const stored of ["d-1", "{", JSON.stringify({ draft: "d-1", at: now + 10 }), JSON.stringify({ draft: "", at: now }), JSON.stringify({ at: now })])
      expect(returnedDraftOf("?tested=ok", stored, now)).toBeNull();
    const src = readFileSync(path.join(__dirname, "..", "..", "components/access/signin/setup.tsx"), "utf8");
    // The entry is taken before the address is looked at, and dropped again when the page comes back from the back-forward cache.
    expect(src).toMatch(/const \{ tested, draft: back \} = takeTestReturn\(window\.location\.search, window\.sessionStorage, Date\.now\(\)\);\s*if \(!tested\) return/);
    expect(src).toMatch(/if \(e\.persisted\) window\.sessionStorage\.removeItem\(TEST_IN_TAB_KEY\)/);
  });

  it("W3-access-ui-V2-04: where the service says tested_by_you, its record decides step 3; where it does not, the page's own test does", async () => {
    // Today's service does not say (recorded): null, and the page goes by its own test.
    const s = await status("status_draft");
    expect(s.draft!.tested_by_you).toBeNull();
    expect(shownTest("passed", null)).toBe("passed");
    expect(shownTest("untested", undefined)).toBe("untested");
    // Where it says: true is passed whatever the page holds; false never reads passed, a word from a window only waits for it.
    for (const t of ["untested", "waiting", "passed"] as const) expect(shownTest(t, true)).toBe("passed");
    expect(shownTest("passed", false)).toBe("waiting");
    expect(shownTest("waiting", false)).toBe("waiting");
    expect(shownTest("untested", false)).toBe("untested");
    // The same recorded draft with the field the authz patch adds (a variation of the recorded answer, not a recording).
    const said = (v: boolean) => {
      vi.stubGlobal("fetch", reply({ status: 200, body: { ...(A.status_draft.body as object), draft: { ...((A.status_draft.body as { draft: object }).draft), tested_by_you: v } } }));
      return readSignIn();
    };
    const yes = ok(await said(true));
    expect(yes.draft!.tested_by_you).toBe(true);
    expect(steps(yes, null)).toMatch(/data-step="3" data-step-done="yes"/);
    const no = ok(await said(false));
    // A tab that came back from its own test, but the service holds no pass: not passed.
    const html = steps(no, no.draft!.id);
    expect(html).not.toMatch(/data-step="3" data-step-done="yes"/);
    expect(text(html)).not.toContain("The test sign-in passed");
    const src = readFileSync(path.join(__dirname, "..", "..", "components/access/signin/setup.tsx"), "utf8");
    expect(src).toContain("const shown = shownTest(test, draft?.tested_by_you);");
    expect(src).toMatch(/setTest\("passed"\);[\s\S]{0,160}reloadRef\.current\(\);/);
  });

  // Strict, and blocked on authz (patch request: tested_by_you on GET /api/auth/signin's draft). Flips when the answers are re-recorded
  // from a tree that holds the patch (fixtures/authz-signin-answers.json).
  it.fails("W3-access-ui-V2-04 (blocked-on:authz): the service's draft says whether this person's test of it passed", () => {
    expect(typeof (A.status_draft.body as { draft: { tested_by_you?: unknown } }).draft.tested_by_you).toBe("boolean");
  });

  it("W3-access-ui-V2-04 (a): while a test waits, another tab at ?tested=ok passes nothing; only the window this page opened, for this draft, does", () => {
    const origin = "https://saros.example.com";
    const now = 1_765_400_000_000;
    const popup = { name: "the test window" };
    const otherTab = { name: "a tab the person typed the address into" };
    // The opener writes the entry, opens the window (which starts with a copy) and drops its own.
    const opener = tabStorage();
    storeTestInTab(opener.s, "d-1", now);
    const copy = tabStorage();
    copy.m.set(TEST_IN_TAB_KEY, opener.m.get(TEST_IN_TAB_KEY)!);
    opener.s.removeItem(TEST_IN_TAB_KEY);
    // The test window comes back with ?tested=ok: it names d-1 and the waiting page accepts it.
    const back = takeTestReturn("?tested=ok", copy.s, now + 30_000);
    expect(back.draft).toBe("d-1");
    expect(testPassedBy({ origin, data: { type: TESTED_MESSAGE, draft: back.draft }, source: popup }, origin, "d-1", popup)).toBe(true);
    // Over the channel (no source window; Entra's pages cut the opener) the draft is what counts.
    expect(testPassedBy({ origin, data: { type: TESTED_MESSAGE, draft: back.draft } }, origin, "d-1", popup)).toBe(true);
    // Another tab typed with ?tested=ok holds no entry, so it names no draft: refused over the channel and from any other window.
    const typed = takeTestReturn("?tested=ok", tabStorage().s, now + 30_000);
    expect(typed.draft).toBeNull();
    expect(testPassedBy({ origin, data: { type: TESTED_MESSAGE, draft: typed.draft } }, origin, "d-1", popup)).toBe(false);
    expect(testPassedBy({ origin, data: { type: TESTED_MESSAGE, draft: typed.draft }, source: otherTab }, origin, "d-1", popup)).toBe(false);
    expect(testPassedBy({ origin, data: { type: TESTED_MESSAGE } }, origin, "d-1", popup)).toBe(false);
    // The opener's own tab, typed with ?tested=ok after the window opened, has no entry either.
    expect(takeTestReturn("?tested=ok", opener.s, now + 30_000).draft).toBeNull();
    // A word about another draft passes nothing, even from the window this page opened.
    expect(testPassedBy({ origin, data: { type: TESTED_MESSAGE, draft: "d-old" }, source: popup }, origin, "d-1", popup)).toBe(false);
    // The window this page opened, with no copy (a browser that does not copy storage), still counts by being that window.
    expect(testPassedBy({ origin, data: { type: TESTED_MESSAGE, draft: null }, source: popup }, origin, "d-1", popup)).toBe(true);
    expect(testPassedBy({ origin, data: { type: TESTED_MESSAGE, draft: null }, source: popup }, origin, "d-1", null)).toBe(false);
    const src = readFileSync(path.join(__dirname, "..", "..", "components/access/signin/setup.tsx"), "utf8");
    // The channel speaks only with a draft; the window opened is remembered and the opener's own entry dropped.
    expect(src).toMatch(/if \(back && typeof BroadcastChannel !== "undefined"\)/);
    expect(src).toContain("ch.postMessage({ type: TESTED_MESSAGE, draft: back })");
    expect(src).toMatch(/if \(w\) \{\s*opened\.current = w;\s*window\.sessionStorage\.removeItem\(TEST_IN_TAB_KEY\);/);
    expect(src).toContain("testPassedBy(e, window.location.origin, waiting.current, opened.current)");
  });

  it("activate: 200 is active, 202 waits for a second administrator and names the request", async () => {
    vi.stubGlobal("fetch", reply(A.activate_ok));
    const a = ok(await activateSignIn("d-1"));
    expect(a.kind).toBe("active");
    expect(activatedLine(a)).toBe("Active. The next sign-in uses it.");
    vi.stubGlobal("fetch", reply(A.activate_pending));
    const p = ok(await activateSignIn("d-1"));
    expect(p).toMatchObject({ kind: "pending", request_id: (A.activate_pending.body as { request_id: string }).request_id });
    expect(activatedLine(p)).toMatch(/^Waiting for a second administrator \(request req_/);
  });

  it("revert: 200 restores the previous one; 409 says there is nothing to go back to", async () => {
    vi.stubGlobal("fetch", reply(A.revert_ok));
    expect(ok(await revertSignIn()).id).toBe((A.revert_ok.body as { active: { id: string } }).active.id);
    vi.stubGlobal("fetch", reply(A.revert_nothing));
    const r = await revertSignIn();
    expect(r.state).toBe("error");
    if (r.state === "error") expect(r.message).toContain("no previous sign-in configuration");
  });

  it("Check connection reads every line with its words; the draft is checked by name", async () => {
    const f = reply(A.check_draft);
    vi.stubGlobal("fetch", f);
    const c = ok(await checkSignIn("draft"));
    expect(urlOf(f)).toBe("/api/auth/signin/check?config=draft");
    expect(c.lines.map((l) => l.name)).toEqual(["discovery", "credential", "graph_permission", "clock", "redirect_uri"]);
    expect(c.lines.every((l) => l.said)).toBe(true);
    vi.stubGlobal("fetch", reply(A.check_auditor));
    expect((await checkSignIn("active")).state).toBe("error");
  });
});
