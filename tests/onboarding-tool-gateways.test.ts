import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// Who is signed in: a viewer by default, an admin when a case says so (Buttons that carry a permission read this).
const me = vi.hoisted(() => ({ permissions: ["view"] as string[] }));
vi.mock("@/lib/use-session", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/use-session")>();
  const session = () => ({ name: "Second Admin", email: "second.admin@example.com", sub: "sso:second-admin", sso: true, roles: [], groups: [], appRoles: ["platform_admin"], permissions: me.permissions });
  return { ...real, useSession: () => ({ session: session(), loaded: true, failure: null, can: (p: string) => me.permissions.includes(p), signOut: async () => {} }) };
});

import { approveGateway, GatewayChanged, gatewayOf, gatewaysOf, Refused } from "@/lib/api/onboarding";
import { approvalLine, gatewayAccess, GatewayApproval, GatewayRow, ToolGatewaysView } from "@/components/onboarding/tool-gateways";

/**
 * Answers as the I1 tools door builds them: `tools/servers/gateways.py` view() for each gateway, listing() for the list,
 * approve()'s `Changed` (409, control changed, with the stored digest and the gateway's view) and the route's
 * `{gateway, changed}` on success.
 */
const D1 = "sha256:" + "1".repeat(64);
const D2 = "sha256:" + "2".repeat(64);
const view = (over: Record<string, unknown> = {}) => ({
  id: "apigee-prod",
  label: "Apigee prod",
  base_url: "https://api.example.com/mcp",
  auth: { kind: "header", header: "x-apikey", secret: "apigee-key" },
  headers: { "x-env": "prod", "x-tenant-key": "${secret:tenant-key}" },
  proxy: null,
  digest: D1,
  status: "pending",
  credentials: ["apigee-key", "tenant-key"],
  saved_by: "First Admin <first.admin@example.com>",
  saved_at: "2026-12-10T09:00:00+00:00",
  added_at: "2026-12-10T08:00:00+00:00",
  approval: null,
  servers: ["desk"],
  ...over,
});
const ADMIN = { name: "Second Admin", email: "second.admin@example.com", sub: "sso:second-admin", roles: ["platform_admin"] };

interface Call {
  method: string;
  path: string;
  body: unknown;
}
function serve(answer: (c: Call) => { status: number; body?: unknown }): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input), "http://console.test");
    const call = { method: (init?.method ?? "GET").toUpperCase(), path: url.pathname, body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined };
    calls.push(call);
    const a = answer(call);
    return new Response(JSON.stringify(a.body ?? null), { status: a.status, headers: { "content-type": "application/json" } });
  });
  return calls;
}
afterEach(() => {
  vi.unstubAllGlobals();
  me.permissions = ["view"];
});
const html = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(el).replace(/&#x27;/g, "'");
/** The enabled buttons by their text; the digest chip's copy button changes nothing and is left out. */
const enabled = (markup: string) =>
  [...markup.matchAll(/<button\b[^>]*>(.*?)<\/button>/g)]
    .filter((m) => !/\sdisabled=""/.test(m[0]))
    .map((m) => m[1].replace(/<[^>]+>/g, ""))
    .filter((t) => !t.startsWith("sha256:"));

describe("the tool gateways screen (W-onboarding-C-01)", () => {
  it("reads the list: names of credentials and headers only, never a value", () => {
    const [g] = gatewaysOf({ gateways: [view()], count: 1 });
    expect(g).toMatchObject({ id: "apigee-prod", auth: { kind: "header", header: "x-apikey" }, headers: ["x-env", "x-tenant-key"], proxy: "", digest: D1, status: "pending", credentials: ["apigee-key", "tenant-key"], saved_by: "First Admin <first.admin@example.com>", approval: null, servers: ["desk"] });
    expect(JSON.stringify(g)).not.toContain("${secret:");
    expect(gatewaysOf({})).toEqual([]);
  });

  it("approve posts the digest of the view shown, and nothing else", async () => {
    const calls = serve(() => ({ status: 200, body: { gateway: view({ status: "approved", approval: { by: "Second Admin <second.admin@example.com>", at: "2026-12-10T10:00:00+00:00", digest: D1 } }), changed: true } }));
    const g = await approveGateway("apigee-prod", D1);
    expect(calls).toEqual([{ method: "POST", path: "/api/tool-gateways/apigee-prod/approve", body: { digest: D1 } }]);
    expect(g.approval).toEqual({ by: "Second Admin <second.admin@example.com>", at: "2026-12-10T10:00:00+00:00", digest: D1 });
  });

  it("a 409 changed hands back the gateway from the answer, so it is shown as it is now, and nothing is posted again", async () => {
    const said = `"apigee-prod" was saved again by First Admin <first.admin@example.com> after the version you reviewed (digest ${D1}); it is now at ${D2}. Nothing was approved: read it again and approve what it is now`;
    const calls = serve(() => ({ status: 409, body: { error: said, control: "changed", digest: D2, gateway: view({ digest: D2, base_url: "https://api.example.com/mcp/v2" }) } }));
    const e = await approveGateway("apigee-prod", D1).catch((x: unknown) => x);
    expect(calls).toHaveLength(1);
    expect(e).toBeInstanceOf(GatewayChanged);
    const moved = e as GatewayChanged;
    expect(moved.message).toContain("Nothing was approved: read it again");
    expect(moved.gateway).toMatchObject({ digest: D2, base_url: "https://api.example.com/mcp/v2" });
    // The dialog shows the new view and asks again: the next click would be bound to D2.
    me.permissions = ["view", "configure"];
    const out = html(createElement(GatewayApproval, { g: moved.gateway, busy: false, error: "", moved: moved.message, mayApprove: true, onApprove: () => {} }));
    expect(out).toContain("Shown below as it is now: review it and approve again.");
    expect(out).toContain(D2);
    expect(out).toContain("https://api.example.com/mcp/v2");
    expect(enabled(out)).toEqual(["Approve at this digest"]);
  });

  it("any other refusal is the service's sentence (a two-person refusal)", async () => {
    serve(() => ({ status: 403, body: { error: "you saved this gateway as it is now; a second platform admin approves it", control: "two_person" } }));
    const e = await approveGateway("apigee-prod", D1).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(Refused);
    expect((e as Refused).message).toMatch(/a second platform admin approves it/);
  });

  it("the approval line shows the digest, the approver and the time", () => {
    const g = gatewayOf(view({ status: "approved", approval: { by: "Second Admin <second.admin@example.com>", at: "2026-12-10T10:00:00+00:00", digest: D1 } }));
    expect(approvalLine(g)).toBe(`Approved at digest ${D1} by Second Admin <second.admin@example.com> at 2026-12-10 10:00 UTC`);
    const out = html(createElement(GatewayRow, { g, me: ADMIN, mayConfigure: true, onApprove: () => {} }));
    expect(out).toContain(`Approved at digest ${D1} by Second Admin &lt;second.admin@example.com&gt; at 2026-12-10 10:00 UTC`);
    expect(approvalLine(gatewayOf(view()))).toMatch(/^Not approved as configured now/);
  });

  it("approving is a modal dialog with one solid action; dismissing is the modal's Close", () => {
    me.permissions = ["view", "configure"];
    const out = html(createElement(GatewayApproval, { g: gatewayOf(view()), busy: false, error: "", moved: "", mayApprove: true, onApprove: () => {} }));
    const buttons = [...out.matchAll(/<button\b[^>]*>(.*?)<\/button>/g)];
    expect(buttons.map((m) => m[1])).toEqual(["Approve at this digest"]);
    expect(buttons[0][0]).toMatch(/\bbg-ink\b/);
    expect(buttons[0][0]).not.toMatch(/bg-transparent/);
    // The panel opens the dialog through DrillModal, never by navigating.
    const src = readFileSync(join(process.cwd(), "components/onboarding/tool-gateways.tsx"), "utf8");
    expect(src).toMatch(/<DrillModal title=\{`Approve the gateway/);
  });

  it("a viewer without configure sees the list and no enabled approve; the person who saved it may not approve", () => {
    const pending = gatewayOf(view());
    const viewer = html(createElement(ToolGatewaysView, { read: { status: "ready", data: [pending], error: null }, me: ADMIN, mayConfigure: false, onApprove: () => {} }));
    expect(viewer).toContain('data-gateway="apigee-prod"');
    expect(enabled(viewer)).toEqual([]);
    expect(gatewayAccess(pending, { name: "First Admin", email: "first.admin@example.com", roles: ["platform_admin"] })).toEqual({ ok: false, reason: "you saved it as it is now: a second platform admin approves it" });
    expect(gatewayAccess(pending, { name: "Ops", email: "ops@example.com", roles: ["operator"] }).ok).toBe(false);
    me.permissions = ["view", "configure"];
    const admin = html(createElement(ToolGatewaysView, { read: { status: "ready", data: [pending], error: null }, me: ADMIN, mayConfigure: true, onApprove: () => {} }));
    expect(enabled(admin)).toContain("Approve");
  });

  it("says when the service does not list gateways, and when there are none", () => {
    const off = html(createElement(ToolGatewaysView, { read: { status: "unavailable", data: undefined, error: null }, me: ADMIN, mayConfigure: true, onApprove: () => {} }));
    expect(off).toContain("This service does not list tool gateways");
    expect(off).not.toContain("data-gateway");
    expect(html(createElement(ToolGatewaysView, { read: { status: "ready", data: [], error: null }, me: ADMIN, mayConfigure: true, onApprove: () => {} }))).toContain("There are no tool gateways.");
  });
});
