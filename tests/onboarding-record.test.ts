import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/lib/use-session", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/use-session")>();
  const session = { name: "Lead", email: "lead@example.com", sub: "sso:lead", sso: true, roles: [], groups: [], appRoles: ["platform_admin"], permissions: ["view", "configure"] };
  return { ...real, useSession: () => ({ session, loaded: true, failure: null, can: () => true, signOut: async () => {} }) };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/workloads/w" }));
// The shared reader of a workload's controls is security-ui's: replaced here, so these cases prove the record page mounts
// it for the right workload, not how security-ui draws it (its own suite does).
const mounted = vi.hoisted(() => [] as string[]);
vi.mock("@/components/security/workload-controls", () => ({
  WorkloadControls: ({ id }: { id: string }) => {
    mounted.push(id);
    return `[shared controls of ${id}]`;
  },
}));

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { pageOf, rotateKey } from "@/lib/api/onboarding";
import { ControlsInForce, RecordBody, RotateBody } from "@/components/onboarding/record";

afterEach(() => vi.unstubAllGlobals());

const PAGE = pageOf({
  id: "sast",
  kind: "agent",
  name: "SAST",
  state: "approved",
  version: 2,
  last_run: { id: "run-9", at: "2026-12-10T07:00:00Z", state: "completed" },
  policy_digest: "sha256:aa",
  approved_digest: "sha256:aa",
  keys: [{ prefix: "afatt_AbCd", state: "live", created_at: "2026-12-01T10:00:00Z", created_by: { email: "lead@example.com" }, expires_at: null, last_used_at: null }],
  versions: [{ number: 2, digest: "sha256:aa", approved_by: { email: "second@example.com" }, approved_at: "2026-12-02T09:00:00Z", basis: "approval" }],
  issuers: [{ subject: "spiffe://cluster/ns/sast/sa/worker", label: "worker", environment: "high" }],
});

describe("the controls in force for a workload: one reader, security-ui's (W3-onboarding-11)", () => {
  it("the record page mounts the shared list for its workload, under its read-only heading", () => {
    mounted.length = 0;
    const out = renderToStaticMarkup(createElement(ControlsInForce, { id: "sast" })).replace(/&#x27;/g, "'");
    expect(mounted).toEqual(["sast"]);
    expect(out).toContain("[shared controls of sast]");
    expect(out).toContain("Controls in force");
    expect(out).not.toMatch(/<(button|input|select)\b/);
    mounted.length = 0;
    renderToStaticMarkup(createElement(RecordBody, { w: PAGE }));
    expect(mounted).toEqual(["sast"]);
  });

  it("no onboarding file reads the controls door itself", () => {
    const owned = ["components/onboarding", "lib/api/onboarding.ts", "components/workloads.tsx", "components/apps"];
    const files: string[] = [];
    const walk = (p: string) => (statSync(p).isDirectory() ? readdirSync(p).forEach((n) => walk(join(p, n))) : files.push(p));
    owned.forEach((p) => walk(join(process.cwd(), p)));
    expect(files.filter((f) => /controls\/workload/.test(readFileSync(f, "utf8")))).toEqual([]);
  });
});

describe("the workload's page (W-onboarding-16, W-onboarding-10, W-onboarding-63)", () => {
  it("shows the version, last run, keys with their environment unverified, the worker identities and the approved versions", () => {
    const out = renderToStaticMarkup(createElement(RecordBody, { w: PAGE })).replace(/&#x27;/g, "'");
    for (const s of ["v2", "10 Dec 2026, 07:00 UTC", "afatt_AbCd", "not verified", "Worker identities", "spiffe://cluster/ns/sast/sa/worker", "high-risk environment", "Approved versions", "by second@example.com"]) expect(out, s).toContain(s);
  });
});

describe("rotating a key (W-onboarding-31)", () => {
  it("posts the overlap to the rotation address and reads the new key and when the old ones stop", async () => {
    const calls: { method: string; path: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input instanceof Request ? input.url : input), "http://console.test");
      calls.push({ method: init?.method ?? "GET", path: url.pathname, body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined });
      return new Response(JSON.stringify({ key: "afatt_NEWKEYsecret", minted: { prefix: "afatt_NEWK" }, overlapping: [{ prefix: "afatt_AbCd", expires_at: "2026-12-11T10:00:00Z" }] }), { status: 200, headers: { "content-type": "application/json" } });
    });
    const r = await rotateKey("sast", 24);
    expect(calls).toEqual([{ method: "POST", path: "/api/workloads/register/sast/keys/rotate", body: { overlap_hours: 24 } }]);
    expect(r).toEqual({ key: "afatt_NEWKEYsecret", prefix: "afatt_NEWK", overlapUntil: "2026-12-11T10:00:00Z" });
    const shown = renderToStaticMarkup(createElement(RotateBody, { made: r, hours: "24", onHours: () => {}, bad: "", error: "", busy: false, mayRotate: true, onRotate: () => {} }));
    expect(shown).not.toContain("afatt_NEWKEYsecret");
    expect(shown).toContain("Show the new key");
    expect(shown).toContain("Shown once");
    expect(shown).toContain("The keys it replaces work until 11 Dec 2026, 10:00 UTC.");
  });

  it("is disabled with the reason for a person without configure", () => {
    const out = renderToStaticMarkup(createElement(RotateBody, { made: null, hours: "24", onHours: () => {}, bad: "", error: "", busy: false, mayRotate: false, onRotate: () => {} }));
    expect(out).toContain("Rotating needs the configure permission.");
    expect(out).toMatch(/<input[^>]*disabled=""/);
  });
});
