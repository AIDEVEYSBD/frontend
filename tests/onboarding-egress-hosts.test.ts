import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// Who is signed in: a viewer by default, an admin when a case says so.
const me = vi.hoisted(() => ({ permissions: ["view"] as string[] }));
vi.mock("@/lib/use-session", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/use-session")>();
  const session = () => ({ name: "Platform Admin", email: "platform.admin@example.com", sub: "sso:platform-admin", sso: true, roles: [], groups: [], appRoles: [], permissions: me.permissions });
  return { ...real, useSession: () => ({ session: session(), loaded: true, failure: null, can: (p: string) => me.permissions.includes(p), signOut: async () => {} }) };
});

import { EGRESS_HOSTS_PATH, egressHostsOf, hostsOf, Refused, saveEgressHosts } from "@/lib/api/onboarding";
import { COST_LINE, EgressHostsEdit, EgressHostsView, refusalLine, unreadLine } from "@/components/onboarding/egress-hosts";
import { buttons, controls, enabledControls } from "./onboarding/markup";

interface Call {
  method: string;
  path: string;
  body: unknown;
}

function serve(answer: (c: Call) => { status: number; body?: unknown }): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input), "http://console.test");
    const method = (init?.method ?? "GET").toUpperCase();
    const call = { method, path: url.pathname, body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined };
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

// The tools door's answers as guard/egress.py hosts_view builds them: a stored list, and the environment seed with nothing stored.
const STORED = { hosts: ["api.vendor.example", "tickets.example.com"], source: "stored", set_by: "Lead <lead@example.com>", set_at: "2026-12-10T09:00:00+00:00", seed: ["api.vendor.example"] };
const SEEDED = { hosts: ["api.vendor.example"], source: "environment", set_by: null, set_at: null, seed: ["api.vendor.example"] };
const READY = { status: "ready" as const, data: egressHostsOf(STORED), error: null };
const html = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(el);
// A control is off when it is disabled, or aria-disabled with its reason (the shell's Button, W-shell-39; tests/onboarding/markup.ts).
const enabled = (markup: string) => enabledControls(markup).map((c) => c.tag);

describe("the allowed egress hosts (W-onboarding-11)", () => {
  it("renders the list the service holds, who changed it, and one line on cost", () => {
    me.permissions = ["view", "configure"];
    const out = html(createElement(EgressHostsView, { read: READY, mayEdit: true, onEdit: () => {} }));
    expect(out).toContain('data-host="api.vendor.example"');
    expect(out).toContain('data-host="tickets.example.com"');
    expect(out).toContain(COST_LINE);
    expect(out).toContain("Stored by Lead &lt;lead@example.com&gt; at 10 Dec 2026, 09:00 UTC; it wins over the deployment&#x27;s setting.");
    expect(enabled(out)).toHaveLength(1);
  });

  it("says when the list in force is the deployment's seed, with nobody named (W-onboarding-V1-03)", () => {
    const seeded = egressHostsOf(SEEDED);
    expect(seeded).toEqual({ hosts: ["api.vendor.example"], source: "environment", set_by: "", set_at: "", seed: ["api.vendor.example"] });
    const out = html(createElement(EgressHostsView, { read: { status: "ready", data: seeded, error: null }, mayEdit: true, onEdit: () => {} })).replace(/&#x27;/g, "'");
    expect(out).toContain("Set by your deployment: no list is stored yet.");
    // The setting's name is kept for the hover only, never as visible text.
    expect(out).toContain('title="The deployment\'s EGRESS_HOSTS setting"');
    expect(out).not.toMatch(/Stored by/);
    expect(egressHostsOf({ hosts: [], source: "somewhere" }).source).toBe("");
  });

  it("sends the edited list whole with PUT, each host once", async () => {
    const calls = serve((c) => ({ status: 200, body: { ...STORED, hosts: (c.body as { hosts: string[] }).hosts, set_by: "Platform Admin <platform.admin@example.com>", set_at: "2026-12-10T10:00:00+00:00" } }));
    const saved = await saveEgressHosts(hostsOf("api.vendor.example\n tickets.example.com, API.vendor.example\n\n"));
    expect(calls).toEqual([{ method: "PUT", path: EGRESS_HOSTS_PATH, body: { hosts: ["api.vendor.example", "tickets.example.com"] } }]);
    expect(saved).toMatchObject({ hosts: ["api.vendor.example", "tickets.example.com"], source: "stored", set_by: "Platform Admin <platform.admin@example.com>" });
  });

  it("shows a 400 in the service's words with the field it names", async () => {
    // The refusal guard/egress.py _hosts_given raises for a wildcard.
    const said = "'*.example.com' is not a host name: write 'example.org' for that host or '.example.org' for it and every host under it, with no wildcard, scheme, port or path";
    serve(() => ({ status: 400, body: { error: said, field: "hosts" } }));
    const e = await saveEgressHosts(["*.example.com"]).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(Refused);
    expect((e as Refused).field).toBe("hosts");
    expect(refusalLine(e)).toMatch(/^'\*\.example\.com' is not a host name: .* \(field: hosts\)$/);
    const out = html(createElement(EgressHostsEdit, { text: "*.example.com", onText: () => {}, error: refusalLine(e), busy: false, mayEdit: true, onSave: () => {} }));
    expect(out).toContain("(field: hosts)");
    expect(out).toContain('role="alert"');
  });

  it("gives a person without configure no enabled edit: the panel's Edit, and the modal's field and Save", () => {
    const panel = html(createElement(EgressHostsView, { read: READY, mayEdit: false, onEdit: () => {} }));
    expect(panel).toContain('data-host="api.vendor.example"');
    expect(enabled(panel)).toEqual([]);
    expect(buttons(panel).map((b) => b.text)).toEqual(["Edit hosts"]);
    expect(buttons(panel)[0].reason).toMatch(/configure/);
    const modal = html(createElement(EgressHostsEdit, { text: "api.vendor.example", onText: () => {}, error: "", busy: false, mayEdit: false, onSave: () => {} }));
    expect(enabled(modal)).toEqual([]);
    // The field is plainly disabled; Save is off with the permission it needs as its reason.
    const fields = controls(modal).filter((c) => c.kind === "textarea" || c.kind === "input");
    expect(fields.length).toBeGreaterThan(0);
    expect(fields.every((c) => /\sdisabled=""/.test(c.tag))).toBe(true);
    expect(buttons(modal).map((b) => [b.text, b.off])).toEqual([["Save hosts", true]]);
    expect(buttons(modal)[0].reason).toMatch(/configure/);
  });

  it("has one button of its own in the edit modal, Save; dismissing is the modal's Close (W-onboarding-V1-08)", () => {
    const modal = html(createElement(EgressHostsEdit, { text: "api.vendor.example", onText: () => {}, error: "", busy: false, mayEdit: true, onSave: () => {} }));
    expect(buttons(modal).map((b) => b.text)).toEqual(["Save hosts"]);
  });

  it("says when the service does not serve the address, and claims no list", () => {
    const out = html(createElement(EgressHostsView, { read: { status: "unavailable", data: undefined, error: null }, mayEdit: true, onEdit: () => {} }));
    expect(out).toContain(unreadLine({ status: "unavailable", error: null }));
    expect(out).not.toContain("data-host");
    expect(enabled(out)).toEqual([]);
  });
});
