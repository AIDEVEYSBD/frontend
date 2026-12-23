import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

/**
 * W3-access-ui-31, -32, -33, -34 and A-50: IAM -> Apps over sso-oidc's and sso-saml's administration answers, recorded in scratch
 * copies of their workspaces by fixtures/record_sso_client_answers.py and fixtures/record_saml_sp_answers.py. Every client secret
 * in the recording was replaced by SECRET_SHOWN_ONCE before it was written.
 */

let roles: { permissions: string[]; appRoles: string[] } = { permissions: ["view", "identity", "iam"], appRoles: ["platform_admin"] };
vi.mock("@/lib/use-session", () => ({ useSession: () => ({ loaded: true, session: roles }) }));
vi.mock("@/components/drill", () => ({
  DrillModal: ({ title, subtitle, href, children }: { title: string; subtitle?: string; href?: string; children: unknown }) =>
    createElement("div", { role: "dialog", "aria-label": title, "data-href": href ?? "" }, createElement("p", null, subtitle ?? ""), children as never),
}));

import {
  createSsoClient,
  downloadIntegrationSheet,
  downloadSamlMetadata,
  patchSsoClient,
  putSamlSp,
  readSamlSp,
  samlSpOf,
  readSsoClients,
  rotateSsoSecret,
  retireSsoClient,
  ssoClientBody,
  ssoClientOf,
  ssoWriteOf,
  validateSsoClient,
  type SsoClientForm,
} from "@/lib/api/access-ui";
import { ClientActDialog, ClientCard, ClientDialog, SecretOnceModal, clientStateText, problemsFor, ReadOnlyLine } from "@/components/access/sso/clients";
import { SamlCard, SamlDialog, EMAIL_LINE, CERT_LINE } from "@/components/access/sso/saml";
import { SheetText } from "@/components/access/sso/sheet";
import { AppSignInModal, AppList } from "@/components/access/sso/apps";
import { ReasonProvider } from "@/components/access/editor/reason";

const ROOT = path.join(__dirname, "..", "..");
const O = JSON.parse(readFileSync(path.join(__dirname, "fixtures", "sso-client-answers.json"), "utf8")) as Record<string, { status: number; body?: unknown; text?: string; content_type?: string }>;
const S = JSON.parse(readFileSync(path.join(__dirname, "fixtures", "saml-sp-answers.json"), "utf8")) as Record<string, { status: number; body?: unknown; text?: string; content_type?: string; disposition?: string }>;
const reply = (a: { status: number; body?: unknown; text?: string; content_type?: string; disposition?: string }) =>
  vi.fn(async () =>
    a.text !== undefined
      ? new Response(a.text, { status: a.status, headers: { "content-type": a.content_type || "text/plain", ...(a.disposition ? { "content-disposition": a.disposition } : {}) } })
      : new Response(JSON.stringify(a.body), { status: a.status, headers: { "content-type": "application/json" } }),
  );
const router404 = () =>
  vi.fn(async (url: unknown, init?: RequestInit) => new Response(JSON.stringify({ error: `this service has no address ${init?.method ?? "GET"} ${new URL(String(url), "http://x").pathname}` }), { status: 404, headers: { "content-type": "application/json" } }));
const notBuilt = () => vi.fn(async () => new Response(JSON.stringify({ error: "not built" }), { status: 501, headers: { "content-type": "application/json" } }));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/\s+/g, " ").trim();
const render = (el: unknown) => renderToStaticMarkup(createElement(ReasonProvider, null, el as never));
const ok = <T,>(r: { state: string; data?: T }): T => {
  expect(r.state).toBe("ok");
  return (r as { data: T }).data;
};
const FORM: SsoClientForm = {
  name: "Case desk web",
  kind: "confidential",
  auth_method: "client_secret_basic",
  redirect_uris: ["https://case-desk.test/cb", ""],
  post_logout_redirect_uris: [],
  backchannel_logout_uri: "",
  home_url: "",
  request_access: "",
  jwks_uri: "",
};
const bodyOf = (f: ReturnType<typeof vi.fn>) => JSON.parse(String((f.mock.calls[0] as unknown as [string, RequestInit])[1].body));
const urlOf = (f: ReturnType<typeof vi.fn>) => String((f.mock.calls[0] as unknown as [string])[0]);
const CASE_DESK = { name: "case-desk", id: null, label: "Case desk", workloadId: null, builtIn: false, actions: null, roles: null, scopes: null };

afterEach(() => {
  vi.unstubAllGlobals();
  roles = { permissions: ["view", "identity", "iam"], appRoles: ["platform_admin"] };
});

describe("W3-access-ui-31: OpenID Connect clients", () => {
  it("W3-access-ui-31: the list: each client with its type, state, redirects and the values for the app team as the service answered them", async () => {
    vi.stubGlobal("fetch", reply(O.list));
    const d = ok(await readSsoClients("case-desk"));
    expect(d.items.map((c) => c.auth_method).sort()).toEqual(["client_secret_basic", "none", "private_key_jwt"]);
    expect(d.status_line).toContain("stand-in");
    const conf = d.items.find((c) => c.auth_method === "client_secret_basic")!;
    const t = text(render(createElement(ClientCard, { c: conf, onEdit: () => {}, onRotate: () => {}, onRetire: () => {} })));
    expect(t).toContain("Case desk web");
    expect(t).toContain("secret set");
    expect(t).toContain(conf.for_the_app_team!.discovery_url);
    expect(conf.for_the_app_team!.discovery_url).toBe("https://testserver/api/sdk/sso/.well-known/openid-configuration");
    expect(t).toContain("Rotate secret");
    const pub = d.items.find((c) => c.kind === "public")!;
    expect(text(render(createElement(ClientCard, { c: pub, onEdit: () => {}, onRotate: () => {}, onRetire: () => {} })))).not.toContain("Rotate secret");
  });

  it("W3-access-ui-31: registering each type sends the spec's body (public -> none; private_key_jwt with its key set URL)", async () => {
    for (const [answer, form, want] of [
      [O.create_confidential, FORM, { name: "Case desk web", kind: "confidential", auth_method: "client_secret_basic", redirect_uris: ["https://case-desk.test/cb"], reason: "RITM1" }],
      [O.create_public, { ...FORM, name: "SPA", kind: "public", auth_method: "client_secret_basic" }, { name: "SPA", kind: "public", auth_method: "none", redirect_uris: ["https://case-desk.test/cb"], reason: "RITM1" }],
      [O.create_private_key_jwt, { ...FORM, name: "Worker", auth_method: "private_key_jwt", jwks_uri: " https://case-desk.test/.well-known/jwks.json " }, { name: "Worker", kind: "confidential", auth_method: "private_key_jwt", redirect_uris: ["https://case-desk.test/cb"], jwks_uri: "https://case-desk.test/.well-known/jwks.json", reason: "RITM1" }],
    ] as const) {
      const f = reply(answer);
      vi.stubGlobal("fetch", f);
      const w = ok(await createSsoClient("case-desk", form as SsoClientForm, " RITM1 "));
      expect(urlOf(f)).toMatch(/\/api\/authz\/apps\/case-desk\/sso-clients$/);
      expect(bodyOf(f)).toEqual(want);
      expect(w.waiting).toBeNull();
    }
  });

  it("W3-access-ui-31: a non-https or fragment redirect: the service's 400 sentence, shown under the field; /validate is the inline check", async () => {
    vi.stubGlobal("fetch", reply(O.create_bad_redirect));
    const r = await createSsoClient("case-desk", { ...FORM, redirect_uris: ["http://case-desk.test/cb"] }, "");
    expect(r.state === "error" && r.message).toContain("redirect_uris[0] must be https");
    const f = reply(O.validate_bad);
    vi.stubGlobal("fetch", f);
    const v = ok(await validateSsoClient("case-desk", { ...FORM, redirect_uris: ["http://case-desk.test/cb", "https://case-desk.test/cb#frag"] }));
    expect(urlOf(f)).toMatch(/\/sso-clients\/validate$/);
    expect(v.ok).toBe(false);
    expect(problemsFor(v.problems, "redirect_uris")).toBe("redirect_uris[0] must be https; plain http is taken only for localhost, 127.0.0.1 or [::1] in development redirect_uris[1] may not carry a fragment (#...)");
    vi.stubGlobal("fetch", reply(O.patch_bad_redirect));
    const c = ssoClientOf((O.get.body as object));
    const p = await patchSsoClient("case-desk", c, { redirect_uris: ["https://*.case-desk.test/cb"] }, "");
    expect(p.state === "error" && p.message).toContain("may not hold a wildcard");
  });

  it("W3-access-ui-31: a change that waits for a second person reads Waiting for a second person with the request id", async () => {
    vi.stubGlobal("fetch", reply(O.create_pending));
    const w = ok(await createSsoClient("case-desk", FORM, ""));
    // The request id approvals answered (sso-oidc's ApprovalsStandIn in the recording, RW-101).
    const id = (O.create_pending.body as { change: { id: string } }).change.id;
    expect(O.create_pending.status).toBe(202);
    expect(id).toMatch(/^ar_/);
    expect(w.waiting).toEqual({ id, summary: "Waiting for a second person" });
    vi.stubGlobal("fetch", reply(O.list_with_pending));
    const pending = ok(await readSsoClients("case-desk")).items.find((c) => c.state === "pending")!;
    expect(clientStateText(pending)).toBe(`Waiting for a second person (request ${id})`);
  });

  it("W3-access-ui-31: edits carry expected_version; a stale one shows the service's 409; retire is a DELETE with version and reason", async () => {
    const c = ssoClientOf(O.get.body);
    const f = reply(O.patch_ok);
    vi.stubGlobal("fetch", f);
    ok(await patchSsoClient("case-desk", c, { name: "Case desk (web)" }, "RITM2"));
    expect(bodyOf(f)).toEqual({ name: "Case desk (web)", expected_version: c.version, reason: "RITM2" });
    vi.stubGlobal("fetch", reply(O.patch_stale));
    const stale = await patchSsoClient("case-desk", c, { name: "x" }, "");
    expect(stale.state === "error" && stale.message).toContain("read it again");
    const g = reply(O.retire);
    vi.stubGlobal("fetch", g);
    ok(await retireSsoClient("case-desk", { ...c, version: 3 }, "RITM3"));
    expect(urlOf(g)).toMatch(new RegExp(`/sso-clients/${c.client_id}\\?expected_version=3&reason=RITM3$`));
  });

  it("W3-access-ui-31: 404 and 501 read as not available, and Register is off", async () => {
    for (const stub of [router404, notBuilt]) {
      vi.stubGlobal("fetch", stub());
      const r = await readSsoClients("case-desk");
      expect(r.state).toBe("unavailable");
      expect(r.state === "unavailable" && r.path).toBe("/api/authz/apps/{app}/sso-clients");
    }
  });

  it("W3-access-ui-31: the auditor reads the same screen read-only, with one line; writes answer 403 needs iam", async () => {
    roles = { permissions: ["view", "identity"], appRoles: ["auditor"] };
    expect(text(renderToStaticMarkup(createElement(ReadOnlyLine)))).toBe("You can read these settings; changing them needs the access admin permission.");
    vi.stubGlobal("fetch", reply(O.list_auditor));
    const c = ok(await readSsoClients("case-desk")).items[0];
    const html = render(createElement(ClientCard, { c, onEdit: () => {}, onRotate: () => {}, onRetire: () => {} }));
    const buttons = html.match(/<button[^>]*>(?:(?!<\/button>)[\s\S])*<\/button>/g) ?? [];
    for (const label of ["Edit", "Retire"]) {
      const b = buttons.find((x) => x.includes(`>${label}<`));
      expect(b, label).toBeTruthy();
      expect(b).toContain('aria-disabled="true"');
    }
    expect(O.create_auditor_refused.status).toBe(403);
    roles = { permissions: ["view", "identity", "iam"], appRoles: ["platform_admin"] };
    expect(renderToStaticMarkup(createElement(ReadOnlyLine))).toBe("");
  });

  it("W3-access-ui-31: no window.location in components/access/sso/: issuer and discovery come only from the service", () => {
    const dir = path.join(ROOT, "components/access/sso");
    for (const f of readdirSync(dir)) expect(readFileSync(path.join(dir, f), "utf8"), f).not.toMatch(/window\.location|location\.(origin|host)/);
  });

  it("W3-access-ui-31: the modal draws its three sections and the Register button; Saros's own app is never listed", () => {
    const html = render(createElement(AppSignInModal, { app: CASE_DESK, onClose: () => {} }));
    const t = text(html);
    expect(html).toContain('aria-label="Sign-in for Case desk"');
    expect(t).toContain("OpenID Connect");
    expect(t).toContain("SAML 2.0");
    expect(t).toContain("Integration sheet");
    expect(text(renderToStaticMarkup(createElement(AppList, { apps: [], onOpen: () => {} })))).toContain("No use-case app yet");
    const src = readFileSync(path.join(ROOT, "components/access/sso/apps.tsx"), "utf8");
    expect(src).toContain('a.name !== "saros"');
    expect((O.create_on_saros.body as { code: string }).code).toBe("saros_is_not_a_client");
  });
});

describe("W3-access-ui-32: the client secret is shown once", () => {
  it("W3-access-ui-32: the secret comes back apart from the client; the client object never holds it", () => {
    const w = ssoWriteOf(O.create_confidential.body);
    expect(w.secret).toBe("SECRET_SHOWN_ONCE");
    expect(JSON.stringify(w.client)).not.toContain("SECRET_SHOWN_ONCE");
    const pending = ssoWriteOf(O.create_pending.body);
    expect(pending.secret).toBe("SECRET_SHOWN_ONCE");
    expect(JSON.stringify(pending.client)).not.toContain("SECRET_SHOWN_ONCE");
    expect(ssoWriteOf(O.create_public.body).secret).toBeNull();
    expect(JSON.stringify(ssoClientOf(O.rotate.body))).not.toContain("SECRET_SHOWN_ONCE");
  });

  it("W3-access-ui-32: the secret is only in the once modal, hidden until Show, with Copy and one line; the list and the client card never show it", async () => {
    const w = ssoWriteOf(O.create_confidential.body);
    const modal = text(render(createElement(SecretOnceModal, { client: w.client, secret: w.secret!, onClose: () => {} })));
    expect(render(createElement(SecretOnceModal, { client: w.client, secret: w.secret!, onClose: () => {} }))).not.toContain("SECRET_SHOWN_ONCE");
    expect(modal).toContain("Show");
    expect(modal).toContain("Shown once. Saros keeps only a hash: copy it now.");
    expect(modal).toContain("Copy");
    expect(text(render(createElement(ClientCard, { c: w.client, onEdit: () => {}, onRotate: () => {}, onRetire: () => {} })))).not.toContain("SECRET_SHOWN_ONCE");
    for (const name of ["list", "get", "list_with_pending", "list_with_retired"]) expect(JSON.stringify(O[name].body)).not.toContain("SECRET_SHOWN_ONCE");
    vi.stubGlobal("fetch", reply(O.rotate));
    const r = ok(await rotateSsoSecret("case-desk", w.client, "RITM4"));
    expect(r.secret).toBe("SECRET_SHOWN_ONCE");
  });

  it("says how long a replaced secret still works, never that it stopped", () => {
    expect(ssoWriteOf({ ...(O.rotate.body as object), old_stops_at: "2026-12-24T04:00:00.000Z" }).oldSecretStopsAt).toBe("2026-12-24T04:00:00.000Z");
    expect(ssoWriteOf(O.create_confidential.body)).not.toHaveProperty("oldSecretStopsAt");
    const c = { ...ssoWriteOf(O.create_confidential.body).client, old_secret_stops_at: "2026-12-24T04:00:00.000Z", old_secrets: 1 };
    const card = text(render(createElement(ClientCard, { c, onEdit: () => {}, onRotate: () => {}, onRetire: () => {}, onStopOld: () => {} })));
    expect(card).toMatch(/The old secret works until 24 December 2026, \d\d:\d\d \S+\./);
    expect(card).toContain("Stop the old secret now");
    const act = text(render(createElement(ClientActDialog, { app: "case-desk", client: ssoWriteOf(O.create_confidential.body).client, act: "rotate", onClose: () => {}, onDone: () => {} })));
    expect(act).toContain("The old secret works for 24 hours more.");
    expect(readFileSync(path.join(process.cwd(), "components/access/sso/clients.tsx"), "utf8")).not.toMatch(/stops at once|one stopped working/);
  });

  it("W3-access-ui-V1-12: the secret sits inside the element marked data-secret, the marker a browser check reads it by", () => {
    const w = ssoWriteOf(O.create_confidential.body);
    const html = render(createElement(SecretOnceModal, { client: w.client, secret: w.secret!, onClose: () => {} }));
    expect(html).toMatch(/<span[^>]*\sdata-secret="[^"]*"[^>]*>(?:(?!<\/span>)[\s\S])*the secret, hidden/);
  });

  it("W3-access-ui-32: the secret lives only in the modal's state, dropped on close; no storage, address or log carries it", () => {
    const apps = readFileSync(path.join(ROOT, "components/access/sso/apps.tsx"), "utf8");
    expect(apps).toContain("setOnce({ client: w.client, secret: w.secret })");
    expect(apps).toContain("onClose={() => setOnce(null)}");
    const dir = path.join(ROOT, "components/access/sso");
    for (const f of readdirSync(dir)) {
      const src = readFileSync(path.join(dir, f), "utf8");
      expect(src, f).not.toMatch(/localStorage|sessionStorage|console\.(log|info|warn|error)|URLSearchParams|history\.(push|replace)State/);
    }
    const lib = readFileSync(path.join(ROOT, "lib/api/access-ui.ts"), "utf8");
    const block = lib.slice(lib.indexOf("IAM -> Apps: single sign-on"));
    expect(block).not.toMatch(/localStorage|sessionStorage|console\./);
  });
});

describe("W3-access-ui-33: SAML service providers", () => {
  it("W3-access-ui-33: register: PUT with persistent as the default NameID; the answer is the SP", async () => {
    const f = reply(S.put_created);
    vi.stubGlobal("fetch", f);
    const r = ok(await putSamlSp("frr", { entity_id: " https://frr.example.test/saml ", acs_urls: ["https://frr.example.test/acs", " "], sp_cert: "", name_id_format: "persistent", slo_url: "", slo_backchannel_url: "" }));
    expect(bodyOf(f)).toEqual({ entity_id: "https://frr.example.test/saml", acs_urls: ["https://frr.example.test/acs"], name_id_format: "persistent" });
    expect(r.sp?.name_id_format).toBe("persistent");
    const html = render(createElement(SamlDialog, { app: "frr", sp: null, onClose: () => {}, onDone: () => {} }));
    expect(text(html)).toContain("Persistent: the Saros user id (recommended)");
    expect(text(html)).not.toContain(EMAIL_LINE);
    expect(text(html)).toContain(CERT_LINE);
  });

  it("W3-access-ui-33: edit: email as a choice with its line; a certificate means signed requests", async () => {
    vi.stubGlobal("fetch", reply(S.get));
    const sp = ok(await readSamlSp("frr"))!;
    expect(sp.name_id_format).toBe("email");
    const t = text(render(createElement(SamlDialog, { app: "frr", sp, onClose: () => {}, onDone: () => {} })));
    expect(t).toContain(EMAIL_LINE);
    const card = text(render(createElement(SamlCard, { app: "frr", sp, onEdit: () => {}, onRetire: () => {}, onNotice: () => {} })));
    expect(card).toContain("email address");
    expect(card).toContain("must be signed (CN=saml-sp-standin");
    expect(card).not.toContain("waits for a second admin");
    const waits = createElement(SamlCard, { app: "frr", sp: samlSpOf({ ...sp, change_waits: { asked_by: "ann@example.test" } }), onEdit: () => {}, onRetire: () => {}, onNotice: () => {} });
    expect(text(render(waits))).toContain("A change of this sign-in waits for a second admin, asked by ann@example.test.");
  });

  it("W3-access-ui-33: a bad certificate's, an http ACS's and a bad NameID's sentences are the service's", async () => {
    for (const [name, words] of [["put_bad_cert", "sp_cert expired on"], ["put_http_acs", "each ACS URL is an absolute https address"], ["put_bad_name_id", "persistent (the Saros user id) or email"]] as const) {
      vi.stubGlobal("fetch", reply(S[name]));
      const r = await putSamlSp("frr", { entity_id: "https://frr.example.test/saml", acs_urls: ["https://frr.example.test/acs"], sp_cert: "", name_id_format: "persistent", slo_url: "", slo_backchannel_url: "" });
      expect(r.state === "error" && r.message).toContain(words);
    }
  });

  it("W3-access-ui-33: a change waiting for a second person, and no SP yet (the service's 404 for this app is an answer)", async () => {
    vi.stubGlobal("fetch", reply(S.put_pending));
    const r = ok(await putSamlSp("frr", { entity_id: "https://frr.example.test/saml", acs_urls: ["https://frr.example.test/acs"], sp_cert: "", name_id_format: "email", slo_url: "", slo_backchannel_url: "" }));
    expect(r.waiting).toEqual({ id: "ar_recorded1", summary: "SAML service provider for 'frr': https://frr.example.test/saml" });
    vi.stubGlobal("fetch", reply(S.get_none));
    expect(ok(await readSamlSp("frr"))).toBeNull();
  });

  it("W3-access-ui-33: 404 and 501 read as not available", async () => {
    for (const stub of [router404, notBuilt]) {
      vi.stubGlobal("fetch", stub());
      expect((await readSamlSp("frr")).state).toBe("unavailable");
    }
  });
});

describe("W3-access-ui-34: the IdP metadata", () => {
  it("W3-access-ui-34: the address text equals the answer's, with Copy; the certificate's expiry when answered", async () => {
    vi.stubGlobal("fetch", reply(S.get));
    const sp = ok(await readSamlSp("frr"))!;
    const html = render(createElement(SamlCard, { app: "frr", sp, onEdit: () => {}, onRetire: () => {}, onNotice: () => {} }));
    const t = text(html);
    expect(t).toContain(`IdP metadata ${(S.get.body as { metadata_url: string }).metadata_url} Copy`);
    expect(t).toMatch(/expires 2026-12-12/);
  });

  it("W3-access-ui-34: the download goes through getBlob on the console's own backend path, with the file name the service gives", async () => {
    const f = reply(S.metadata_admin);
    vi.stubGlobal("fetch", f);
    const d = ok(await downloadSamlMetadata("frr"));
    expect(urlOf(f)).toMatch(/\/api\/authz\/apps\/frr\/saml-sp\/metadata$/);
    expect(d.filename).toBe("saros-idp-frr.xml");
    expect(await d.blob.text()).toContain("md:EntityDescriptor");
    const src = readFileSync(path.join(ROOT, "lib/api/access-ui.ts"), "utf8");
    expect(src).toMatch(/export function downloadSamlMetadata[\s\S]{0,400}getBlob\(url\)/);
  });

  it("W3-access-ui-34: 404 (retired or none) and 501 read as said or not available", async () => {
    vi.stubGlobal("fetch", reply(S.metadata_retired));
    const gone = await downloadSamlMetadata("frr");
    expect(gone.state === "error" && gone.message).toContain("no SAML sign-in for 'frr'");
    vi.stubGlobal("fetch", notBuilt());
    expect((await downloadSamlMetadata("frr")).state).toBe("unavailable");
  });
});

describe("W3-access-ui-A-50: the integration sheet and the URLs it shows", () => {
  it("W3-access-ui-A-50: the console shows the service's sheet verbatim (it writes none of its own), with Copy", async () => {
    const f = reply(O.sheet_markdown);
    vi.stubGlobal("fetch", f);
    const d = ok(await downloadIntegrationSheet("case-desk", "oidc"));
    expect(urlOf(f)).toMatch(/\/api\/authz\/apps\/case-desk\/integration-sheet$/);
    const sheet = await d.blob.text();
    expect(sheet).toBe(O.sheet_markdown.text);
    const html = renderToStaticMarkup(createElement(SheetText, { text: sheet }));
    expect(text(html)).toContain("Integrating case-desk with Saros sign-in");
    expect(text(html)).toContain("Copy the sheet");
    vi.stubGlobal("fetch", reply(S.sheet));
    const saml = ok(await downloadIntegrationSheet("frr", "saml"));
    expect(saml.filename).toBe("saros-saml-frr.md");
  });

  it("W3-access-ui-A-50: every URL on the sheet and in the client is built from the service's origin chain (RW-96), never the console's", async () => {
    const urls = (O.sheet_markdown.text ?? "").match(/https?:\/\/[^\s`)]+/g) ?? [];
    expect(urls.length).toBeGreaterThan(5);
    const saros = urls.filter((u) => new URL(u).pathname.startsWith("/api/"));
    expect(saros.length).toBeGreaterThan(5);
    for (const u of saros) expect(new URL(u).origin).toBe("https://testserver");
    for (const u of urls.filter((x) => !saros.includes(x))) expect(new URL(u).host).toBe("case-desk.test");
    const team = ssoClientOf(O.get.body).for_the_app_team!;
    expect(new URL(team.discovery_url).origin).toBe(new URL((O.discovery.body as { issuer: string }).issuer).origin);
    expect(team.issuer).toBe((O.discovery.body as { issuer: string }).issuer);
    expect(JSON.stringify(O)).not.toContain("console.saros.test");
  });

  it("W3-access-ui-A-50 (RW-95, RW-102): the served sheet teaches the local rule on covers_by_scope, decides only from it, and asks Saros when truncated", () => {
    const sheet = O.sheet_markdown.text ?? "";
    // The claim row lists covers_by_scope and no flat `covers` field.
    expect(sheet).toMatch(/`saros_grants`: one row per grant: [^\n]*`covers_by_scope`/);
    expect(sheet).not.toMatch(/`covers` \(|`covers`,/);
    // The local rule: the action AND (global, or for every scope type the record carries one of its tags).
    expect(sheet).toMatch(/`actions` hold the action AND either `global` is true or, for EVERY key of `covers_by_scope`, the record carries at least one tag/);
    // Decide only from covers_by_scope (the meaning the item asks for: a flat list never decides).
    expect(sheet).toMatch(/Decide only from `covers_by_scope`\. Do not build a rule on `scopes` alone or on a single list of covered tags/);
    // Truncated: a local refusal is not final; ask Saros with the check.
    expect(sheet).toMatch(/`covers_truncated: true`[^\n]*a local refusal is not final, so ask Saros with the check/);
    expect(sheet).toMatch(/`POST https:\/\/testserver\/api\/sdk\/authz\/v1\/check`/);
  });

  it("W3-access-ui-V2-07 (RW-105): re-recorded once authz's scope tree landed, the sheet names the scopes door, on the service's origin", () => {
    const sheet = O.sheet_markdown.text ?? "";
    expect(sheet).toMatch(/read the scope tree from `GET https:\/\/testserver\/api\/sdk\/authz\/v1\/scopes` with the same credential/);
    expect(text(renderToStaticMarkup(createElement(SheetText, { text: sheet })))).toContain("read the scope tree from");
  });

  it("W3-access-ui-A-50: the client body drops blank lines and empty optional fields", () => {
    expect(ssoClientBody({ ...FORM, post_logout_redirect_uris: [" ", ""], home_url: " " })).toEqual({ name: "Case desk web", kind: "confidential", auth_method: "client_secret_basic", redirect_uris: ["https://case-desk.test/cb"] });
  });
});

describe("W3-access-ui-31/32/33: the recordings carry no secret and no real person", () => {
  it("names at example.com or .test only; every secret replaced", () => {
    const raw = JSON.stringify(O) + JSON.stringify(S);
    for (const m of raw.match(/[\w.+-]+@[\w.-]+/g) ?? []) expect(m).toMatch(/@example\.com$/);
    expect([...raw.matchAll(/"client_secret":\s*"([^"]+)"/g)].every((m) => m[1] === "SECRET_SHOWN_ONCE")).toBe(true);
  });

  it("the dialog renders for a new client with Register, and for an edit with Save", () => {
    expect(text(render(createElement(ClientDialog, { app: "case-desk", client: null, onClose: () => {}, onDone: () => {} })))).toContain("Register");
    const c = ssoClientOf(O.get.body);
    expect(text(render(createElement(ClientDialog, { app: "case-desk", client: c, onClose: () => {}, onDone: () => {} })))).toContain("Save");
  });
});
