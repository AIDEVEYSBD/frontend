import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// Who is signed in: a platform admin who may configure and approve, unless a case says otherwise.
const me = vi.hoisted(() => ({ permissions: ["view", "configure", "approve"] as string[], appRoles: ["platform_admin"] as string[] }));
vi.mock("@/lib/use-session", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/use-session")>();
  const session = () => ({ name: "Second Admin", email: "second.admin@example.com", sub: "sso:second-admin", sso: true, roles: [], groups: [], appRoles: me.appRoles, permissions: me.permissions });
  return { ...real, useSession: () => ({ session: session(), loaded: true, failure: null, can: (p: string) => me.permissions.includes(p), signOut: async () => {} }) };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/configuration" }));

import { boundRegistryOf, reasonProblem, Refused, rejectPeer, rejectToolServer } from "@/lib/api/onboarding";
import { RegistryError } from "@/lib/api/l6";
import { rejectAccess } from "@/lib/mcp-registry";
import { RejectBody, rejectionLine } from "@/components/onboarding/reject";
import { ServerRow } from "@/components/tool-servers";
import { PeerRow, peersWithKeysOf } from "@/components/peers";
import { buttons } from "./onboarding/markup";

/**
 * Rejecting a waiting tool server or peer with a reason (W3-onboarding-13, api/tools.md section 9.1b). The answers below
 * are the doors' own: `admission.reject` / `a2a.registry.reject` and their refusals (400 `field: reason`, 403 `control:
 * role`, 409 for an approved or already rejected entry), with the view's `rejection: {by, by_sub, at, reason}`.
 */

interface Call {
  method: string;
  path: string;
  body: unknown;
}
function serve(answer: (c: Call) => { status: number; body?: unknown }): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input), "http://console.test");
    const call = { method: (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase(), path: url.pathname, body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined };
    calls.push(call);
    const a = answer(call);
    return new Response(JSON.stringify(a.body ?? null), { status: a.status, headers: { "content-type": "application/json", "x-request-id": "req-1" } });
  });
  return calls;
}
afterEach(() => {
  vi.unstubAllGlobals();
  me.permissions = ["view", "configure", "approve"];
  me.appRoles = ["platform_admin"];
});

const html = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(el).replace(/&#x27;/g, "'");
const REJECTION = { by: "Second Admin <second.admin@example.com>", by_sub: "sso:second-admin", at: "2026-12-11T09:30:00+00:00", reason: "not a tool we run" };
const LONG = "x".repeat(1001);

const serverView = (over: Record<string, unknown> = {}) => ({
  id: "case-desk",
  label: "Case desk",
  transport: "http",
  url: "https://desk.example.com/mcp",
  status: "pending",
  registration_digest: "sha256:reg",
  pin: { digest: "sha256:pin", at: "2026-12-11T09:00:00+00:00", tools: [{ name: "lookup", description: "", risk: null }] },
  approvals: [],
  added_by: "First Admin <first.admin@example.com>",
  added_at: "2026-12-11T08:00:00+00:00",
  header_names: [],
  env_names: [],
  credentials: [],
  ...over,
});
const peerView = (over: Record<string, unknown> = {}) => ({
  id: "triage",
  label: "Triage",
  url: "https://triage.example.com/a2a",
  secret_name: "triage-secret",
  agent: "saros",
  status: "pending",
  card: null,
  previous_card: null,
  approvals: [],
  added_by: "First Admin <first.admin@example.com>",
  added_at: "2026-12-11T08:00:00+00:00",
  last_fetch: null,
  ...over,
});

describe("reject with a reason: the body sent (W3-onboarding-13)", () => {
  it("a tool server: POST /api/mcp/{id}/reject with the reason, and the answer's rejection read back", async () => {
    const calls = serve(() => ({ status: 200, body: { server: serverView({ status: "refused", rejection: REJECTION }) } }));
    const s = await rejectToolServer("case-desk", "  not a tool we run ");
    expect(calls).toEqual([{ method: "POST", path: "/api/mcp/case-desk/reject", body: { reason: "not a tool we run" } }]);
    expect(s.status).toBe("refused");
    expect(s.rejection).toEqual({ by: "Second Admin <second.admin@example.com>", at: "2026-12-11T09:30:00+00:00", reason: "not a tool we run" });
  });

  it("a peer: POST /api/peers/{id}/reject with the reason", async () => {
    const calls = serve(() => ({ status: 200, body: { peer: peerView({ status: "rejected", rejection: REJECTION }) } }));
    const p = await rejectPeer("triage", "not a peer we know");
    expect(calls).toEqual([{ method: "POST", path: "/api/peers/triage/reject", body: { reason: "not a peer we know" } }]);
    expect(p.rejection?.reason).toBe("not a tool we run");
  });
});

describe("a blank or over-long reason is refused before sending (W3-onboarding-13)", () => {
  it("both doors send nothing, and the dialog's Reject is off with the rule", async () => {
    const calls = serve(() => ({ status: 200, body: {} }));
    for (const bad of ["", "   ", LONG]) {
      expect(reasonProblem(bad)).toMatch(/1 to 1000 characters/);
      const a = await rejectToolServer("case-desk", bad).catch((e: unknown) => e);
      const b = await rejectPeer("triage", bad).catch((e: unknown) => e);
      for (const e of [a, b]) {
        expect(e).toBeInstanceOf(Refused);
        expect((e as Refused).field).toBe("reason");
      }
    }
    expect(calls).toEqual([]);
    for (const reason of ["", LONG]) {
      const out = html(createElement(RejectBody, { what: "this tool server", reason, onReason: () => {}, busy: false, error: null, permission: "configure", onReject: () => {} }));
      const [reject] = buttons(out).filter((b) => b.text === "Reject");
      expect(reject.off).toBe(true);
      expect(reject.reason).toMatch(/1 to 1000 characters/);
    }
    const ok = html(createElement(RejectBody, { what: "this tool server", reason: "not ours", onReason: () => {}, busy: false, error: null, permission: "configure", onReject: () => {} }));
    expect(buttons(ok).filter((b) => b.text === "Reject")[0].off).toBe(false);
  });
});

describe("a 403 for a person without the role, in the service's sentence (W3-onboarding-13)", () => {
  it("a tool server: only a platform admin rejects; the row's Reject is off with the reason, and the door's 403 is shown", async () => {
    expect(rejectAccess({ status: "pending" }, { name: "Ops", email: "ops@example.com", roles: ["operator"] })).toEqual({ shown: true, ok: false, reason: "only a platform admin rejects a tool server" });
    serve(() => ({ status: 403, body: { error: "only a platform admin rejects a tool server", control: "role" } }));
    const e = await rejectToolServer("case-desk", "not ours").catch((x: unknown) => x);
    expect(e).toBeInstanceOf(RegistryError);
    expect((e as RegistryError).status).toBe(403);
    expect((e as Error).message).toMatch(/^only a platform admin rejects a tool server/);
    const out = html(createElement(RejectBody, { what: "this tool server", reason: "not ours", onReason: () => {}, busy: false, error: { text: (e as Error).message, field: "" }, permission: "configure", onReject: () => {} }));
    expect(out).toMatch(/role="alert"[^>]*>only a platform admin rejects a tool server/);
  });

  it("a peer: rejecting needs approve; without it the dialog's Reject is off with the permission, and the door's 403 is shown", async () => {
    me.permissions = ["view", "configure"];
    const out = html(createElement(RejectBody, { what: "this peer", reason: "not ours", onReason: () => {}, busy: false, error: null, permission: "approve", onReject: () => {} }));
    const [reject] = buttons(out).filter((b) => b.text === "Reject");
    expect(reject.off).toBe(true);
    expect(reject.reason).toMatch(/"approve" permission/);
    serve(() => ({ status: 403, body: { error: "this needs the approve permission", needs: "approve" } }));
    const e = await rejectPeer("triage", "not ours").catch((x: unknown) => x);
    expect(e).toBeInstanceOf(Refused);
    expect((e as Refused).status).toBe(403);
    expect((e as Error).message).toMatch(/needs the approve permission/);
  });
});

describe("a 409 on an approved entry (W3-onboarding-13)", () => {
  it("an approved tool server is offered no Reject, and the door's 409 reads as its sentence", async () => {
    expect(rejectAccess({ status: "approved" }, { name: "A", email: "a@example.com", roles: ["platform_admin"] }).shown).toBe(false);
    serve(() => ({ status: 409, body: { error: '"case-desk" is approved and nothing of it waits; to stop its tools being called, remove it', server_status: "approved" } }));
    const e = await rejectToolServer("case-desk", "late").catch((x: unknown) => x);
    expect((e as RegistryError).status).toBe(409);
    expect((e as Error).message).toMatch(/is approved and nothing of it waits; to stop its tools being called, remove it/);
  });

  it("an approved peer: the door's 409 reads as its sentence", async () => {
    serve(() => ({ status: 409, body: { error: "the peer 'triage' is approved; to stop exchanging tasks with it, remove it" } }));
    const e = await rejectPeer("triage", "late").catch((x: unknown) => x);
    expect((e as Refused).status).toBe(409);
    expect((e as Error).message).toMatch(/is approved; to stop exchanging tasks with it, remove it/);
  });
});

describe("a rejected row shows its record and offers no Approve or Rescan (W3-onboarding-13)", () => {
  const ME = { name: "Second Admin", email: "second.admin@example.com", sub: "sso:second-admin", roles: ["platform_admin"] };

  it("a tool server", () => {
    const [s] = boundRegistryOf({ servers: [serverView({ status: "refused", rejection: REJECTION })], count: 1, two_person: true }).servers;
    expect(rejectionLine(s.rejection!)).toBe("Rejected by Second Admin <second.admin@example.com> at 11 Dec 2026, 09:30 UTC: not a tool we run");
    const out = html(createElement(ServerRow, { server: s, twoPerson: true, me: ME, onChanged: () => {} }));
    expect(out).toContain("Rejected by Second Admin &lt;second.admin@example.com&gt; at 11 Dec 2026, 09:30 UTC: not a tool we run");
    expect(out).toContain("Remove it and register it again");
    const labels = buttons(out).map((b) => b.text);
    expect(labels).toContain("Delete");
    expect(labels.filter((l) => /^(Approve|Rescan|Reject)/.test(l))).toEqual([]);
    // A waiting server offers Reject beside Approve and Rescan.
    const [waiting] = boundRegistryOf({ servers: [serverView()], count: 1, two_person: true }).servers;
    expect(buttons(html(createElement(ServerRow, { server: waiting, twoPerson: true, me: ME, onChanged: () => {} }))).map((b) => b.text)).toEqual(expect.arrayContaining(["Approve", "Reject", "Rescan"]));
  });

  it("a peer, whose status the shared parser reads as pending, is shown rejected", () => {
    const { peers } = peersWithKeysOf({ peers: [peerView({ status: "rejected", rejection: REJECTION })], count: 1, two_person: true });
    expect(peers[0].rejection?.reason).toBe("not a tool we run");
    const out = html(createElement(PeerRow, { peer: peers[0], twoPerson: true, me: ME, onChanged: () => {} }));
    expect(out).toContain(">Rejected<");
    expect(out).toContain("Rejected by Second Admin &lt;second.admin@example.com&gt; at 11 Dec 2026, 09:30 UTC: not a tool we run");
    const labels = buttons(out).map((b) => b.text);
    expect(labels).toContain("Delete");
    expect(labels.filter((l) => /^(Approve|Rescan|Reject)/.test(l))).toEqual([]);
    const waiting = peersWithKeysOf({ peers: [peerView()], count: 1, two_person: true }).peers[0];
    expect(buttons(html(createElement(PeerRow, { peer: waiting, twoPerson: true, me: ME, onChanged: () => {} }))).map((b) => b.text)).toEqual(expect.arrayContaining(["Approve", "Reject", "Rescan"]));
  });
});
