import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { existsSync } from "node:fs";

vi.mock("@/components/drill", () => import("./support"));
// The inbox page's live read, held by the test: the row case draws the page over a read the test made.
const live = vi.hoisted(() => ({ read: null as unknown }));
vi.mock("@/components/inbox/live", async (real) => ({
  ...(await real<Record<string, unknown>>()),
  useInboxLive: () => ({ read: live.read, error: "", reload() {}, mode: "stream" }),
}));

import { GovernanceDialog } from "@/components/inbox/answer-dialog";
import { InboxView } from "@/components/inbox/inbox-page";
import { answerItem, readInbox } from "@/lib/api/approvals-ui";
import { kindLabel, pageHref } from "@/components/inbox/model";
import { button, html, noop, textOf } from "./support";

/* W3-approvals-ui-A-50 (RW-101): an SSO app change, request kind `sso_app` (both protocols), shown as a sign-in app change:
   the app, the protocol and what changes. Not served at I2, and approvals' wave 3 build adds the kind to its requests
   (W3-approvals-A-50) but not yet to the inbox: each item below is built as approvals/inbox.py `_requests` builds a
   platform request (the grant surface's shape; its title is the request's prompt, open_change's summary), with the
   subjects the producers open:
   - SAML, sso-saml's sso/saml/registry.py `_ask`: {op: put|retire, app, fields, protocol: "saml", proposed_by};
   - OpenID Connect, sso-oidc's sso/clients.py `_propose`: {protocol: "oidc", op, client_id, reason} with `app` (create
     and patch), `expected_version` and `fields` (patch), or `address` (reach, from `ask_reach`: no app), and the summary
     "Sign-in app change (<op> of the OpenID Connect client <client_id> of <app>): <reason>".
   Re-proved against the served item once approvals lists the kind. */

afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function change(id: string, subject: Record<string, unknown>, title: string) {
  return {
    kind: "sso_app",
    id,
    subject: { type: "sso_app", id, name: title.slice(0, 120) },
    title,
    asked_by: { sub: "s-admin", email: "admin@example.com", name: "Admin" },
    asked_at: "2026-12-11T09:00:00+00:00",
    deadline: "2026-12-14T09:00:00+00:00",
    state: "waiting",
    source_path: `/api/approvals/requests/${id}`,
    detail: { workload_kind: "platform", shape: "decision", subject, prompt: title, approvers: ["platform_admin"], external: false },
    can_answer: true,
    why_not: null,
    answers_as: null,
    nobody_can_answer: false,
    nobody_why: null,
    permission: "iam",
    decisions: ["approve", "reject"],
    keeps_note: ["approve", "reject"],
    answer_path: `/api/inbox/sso_app/${id}/answer`,
    changes_requested: [],
  };
}

const SAML_PUT = change(
  "ar-sso1",
  { op: "put", app: "claims-portal", protocol: "saml", proposed_by: "s-admin", fields: { entity_id: "https://claims.example.test/saml", acs_url: "https://claims.example.test/saml/acs" } },
  "SAML service provider for 'claims-portal': https://claims.example.test/saml",
);
/** sso/clients.py `_propose`'s summary, as approvals keeps it for the request's title. */
const oidcTitle = (s: Record<string, unknown>) => `Sign-in app change (${s.op} of the OpenID Connect client ${s.client_id} of ${s.app ?? ""}): ${s.reason}`;
const oidc = (id: string, s: Record<string, unknown>) => change(id, { protocol: "oidc", ...s }, oidcTitle(s));
// `create` (clients.py create: {op, client_id, app} and the reason it was given or "register the SSO client <name>").
const OIDC_CREATE = oidc("ar-sso2", { op: "create", client_id: "cl-7f3k2q", app: "risk-desk", reason: "register the SSO client Risk desk" });
// `patch` (clients.py patch: a widening change waits; fields are the PATCHABLE ones sent, here a new redirect and new keys).
const OIDC_PATCH = oidc("ar-sso3", {
  op: "patch",
  client_id: "cl-7f3k2q",
  app: "risk-desk",
  expected_version: 3,
  fields: { redirect_uris: ["https://risk.example.test/cb", "https://risk-new.example.test/cb"], jwks: { keys: [{ kty: "RSA", kid: "k2", e: "AQAB", n: "sXch" }] } },
  reason: "change the SSO client Risk desk",
});
// `reach` (clients.py ask_reach: Saros would first contact the client's back-channel logout or key address on a private
// network, RW-59; no app).
const OIDC_REACH = oidc("ar-sso4", {
  op: "reach",
  client_id: "cl-7f3k2q",
  address: "https://10.20.0.7/oidc/backchannel-logout",
  reason: "reach https://10.20.0.7/oidc/backchannel-logout at a private address, inside the network Saros runs in",
});
const ALL = [SAML_PUT, OIDC_CREATE, OIDC_PATCH, OIDC_REACH];

async function read() {
  vi.stubGlobal("fetch", async (url: string) =>
    url === "/api/inbox" ? json({ items: ALL, count: ALL.length, can_answer: ALL.length, by_kind: { sso_app: ALL.length }, kinds: ["sso_app"], scoped: false, deadlines_paused: false }) : json({}),
  );
  const r = await readInbox();
  expect(r.failure).toBe("");
  return r.items;
}

describe("inbox kind sso_app, a sign-in app change (W3-approvals-ui-A-50)", () => {
  it("lists as a sign-in app change and links to Access, a page that exists", async () => {
    const [saml] = await read();
    expect(kindLabel(saml.kind)).toBe("Sign-in app change");
    expect(saml.title).toBe("SAML service provider for 'claims-portal': https://claims.example.test/saml");
    // Single sign-on, where each app's sign-in is kept.
    expect(pageHref(saml)).toBe("/access/sign-in");
    expect(existsSync("app/access/sign-in/page.tsx")).toBe(true);
  });

  it("draws its inbox row as a sign-in app change, naming the app, with Answer", async () => {
    vi.stubGlobal("fetch", async (url: string) =>
      url === "/api/inbox" ? json({ items: [SAML_PUT], count: 1, can_answer: 1, by_kind: { sso_app: 1 }, kinds: ["sso_app"], scoped: false, deadlines_paused: false }) : json({}),
    );
    live.read = await readInbox();
    const m = html(createElement(InboxView));
    const row = m.match(/<tr[^>]*data-inbox-kind="sso_app"[^>]*>[\s\S]*?<\/tr>/)?.[0] ?? "";
    expect(row).toContain('data-inbox-id="ar-sso1"');
    const t = textOf(row);
    expect(t).toContain("Sign-in app change");
    expect(t).toContain("claims-portal");
    expect(button(row, "Answer")).toBeDefined();
  });

  it("shows the app, the protocol and each field that changes, with Approve and Refuse", async () => {
    const [saml] = await read();
    const m = html(createElement(GovernanceDialog, { item: saml, ...noop }));
    const t = textOf(m);
    expect(t).toContain("App claims-portal");
    expect(t).toContain("Sign-in SAML 2.0");
    expect(t).toContain("Change Set up or change its sign-in");
    expect(t).toContain("entity_id https://claims.example.test/saml");
    expect(t).toContain("acs_url https://claims.example.test/saml/acs");
    expect(button(m, "Approve")).toBeDefined();
    expect(button(m, "Refuse")).toBeDefined();
  });

  it("says an OpenID Connect client's registration in words, with the app, the client and the reason", async () => {
    const [, create] = await read();
    const t = textOf(html(createElement(GovernanceDialog, { item: create, ...noop })));
    expect(t).toContain("App risk-desk");
    expect(t).toContain("Client cl-7f3k2q");
    expect(t).toContain("Sign-in OpenID Connect");
    expect(t).toContain("Change Register a new sign-in client");
    expect(t).toContain("Reason register the SSO client Risk desk");
    expect(t).not.toContain("Change create");
    expect(t).not.toContain("What changes");
    expect(t).not.toContain("Address");
  });

  it("shows an OpenID Connect client's widening change: each field, and the version it applies at", async () => {
    const [, , patch] = await read();
    const t = textOf(html(createElement(GovernanceDialog, { item: patch, ...noop })));
    expect(t).toContain("App risk-desk");
    expect(t).toContain("Client cl-7f3k2q");
    expect(t).toContain("Change Change the client's addresses or keys");
    expect(t).toContain("redirect_uris https://risk.example.test/cb, https://risk-new.example.test/cb");
    expect(t).toContain('jwks {"keys":[{"kty":"RSA","kid":"k2","e":"AQAB","n":"sXch"}]}');
    expect(t).toContain("Client version applies only while the client is at version 3");
    expect(t).toContain("Reason change the SSO client Risk desk");
    expect(t).not.toContain("[object Object]");
    expect(t).not.toContain("Change patch");
  });

  it("shows the private address Saros asks to contact the client at as its own fact, with the client and no app", async () => {
    const [, , , reach] = await read();
    const t = textOf(html(createElement(GovernanceDialog, { item: reach, ...noop })));
    expect(t).toContain("Client cl-7f3k2q");
    expect(t).toContain("Sign-in OpenID Connect");
    expect(t).toContain("Change Allow contacting the client at a private address");
    expect(t).toContain("Address https://10.20.0.7/oidc/backchannel-logout");
    expect(t).toContain("Reason reach https://10.20.0.7/oidc/backchannel-logout at a private address");
    expect(t).not.toContain("App ");
    expect(t).not.toContain("Change reach");
  });

  it("is answered through its answer path", async () => {
    const [saml] = await read();
    const sent: { url: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      sent.push({ url, body: JSON.parse(String(init?.body)) });
      return json({ kind: "sso_app", id: "ar-sso1", decision: "approve", result: {} });
    });
    expect(await answerItem(saml, "approve", { note: "checked the entity id" })).toMatchObject({ ok: true });
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe("/api/inbox/sso_app/ar-sso1/answer");
    expect(sent[0].body).toMatchObject({ decision: "approve" });
  });
});

/* Owner, 23-12: a live web app's new sign-in address waits for a second admin, who reads it beside the one it replaces. */
it("a change of a live app's sign-in shows the address it replaces", () => {
  const subject = { protocol: "oidc", op: "patch", client_id: "sso_1", app: "desk", expected_version: 2, reason: "moved",
    fields: { redirect_uris: ["https://new.example.com/cb"] }, was: { redirect_uris: ["https://desk.example.com/cb"] } };
  const t = textOf(html(createElement(GovernanceDialog, { item: change("ar-was", subject, "Sign-in change") as never, ...noop })));
  expect(t).toMatch(/What changes.*https:\/\/new\.example\.com\/cb.*As it is now.*https:\/\/desk\.example\.com\/cb/);
});
