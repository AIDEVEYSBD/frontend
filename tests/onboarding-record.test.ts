import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/lib/use-session", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/use-session")>();
  const session = { name: "Lead", email: "lead@example.com", sub: "sso:lead", sso: true, roles: [], groups: [], appRoles: ["platform_admin"], permissions: ["view", "configure"] };
  return { ...real, useSession: () => ({ session, loaded: true, failure: null, can: () => true, signOut: async () => {} }) };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/workloads/w" }));

import { pageOf, rotateKey, workloadControlsOf } from "@/lib/api/onboarding";
import { familyLabel } from "@/lib/api/security-ui";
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

/**
 * `GET /api/controls/workload/sast` in the shape the screening door builds it (screening `controls.py` for_workload,
 * 12-10): every key and source string is the door's own; the values are chosen so each source the door names appears once.
 */
const ANSWER = {
  workload_id: "sast",
  kind: "agent",
  state: "approved",
  screening_mode: { value: "enforce", source: "code default" },
  screening_modes: {
    injection: { value: "enforce", source: "workload mode" },
    sensitive_data: { value: "monitor", source: "workload policy" },
    child_safety: { value: "enforce", source: "code (always enforced)" },
  },
  policy: { grants: { value: ["finding.record", "document.write"], source: "workload policy" }, limits: { value: { requests_per_minute: 60 }, source: "workload policy" } },
  controls: [
    { key: "refused_tool_result", value: "refuse_call", source: "code default" },
    { key: "write_tools", value: "refuse", source: "CONTROL_DEFAULTS" },
    { key: "second_person", value: "on", source: "stored" },
  ],
};
const CONTROLS = workloadControlsOf(ANSWER, (f) => familyLabel(f));
const ready = (data: unknown) => ({ status: "ready", data, error: null, reload: () => {} }) as never;

describe("the controls in force for a workload (W-onboarding-43, W-onboarding-V1-04)", () => {
  it("reads every group the door answers: the screening mode, each family's mode, the policy fields set, and the deployment controls", () => {
    expect(CONTROLS.mode).toEqual({ key: "screening_mode", label: "Screening mode", value: "enforce", source: "code default" });
    expect(CONTROLS.families).toEqual([
      { key: "injection", label: "Prompt injection and jailbreak", value: "enforce", source: "the workload's screening mode" },
      { key: "sensitive_data", label: "Secrets and sensitive data", value: "monitor", source: "the workload's policy" },
      { key: "child_safety", label: "Child safety", value: "enforce", source: "always enforced" },
    ]);
    expect(CONTROLS.policy).toEqual([
      { key: "grants", label: "Grants", value: "finding.record, document.write", source: "the workload's policy" },
      { key: "limits", label: "Limits", value: '{"requests_per_minute":60}', source: "the workload's policy" },
    ]);
    expect(CONTROLS.controls).toEqual([
      { key: "refused_tool_result", label: "Refused tool result", value: "refuse_call", source: "code default" },
      { key: "write_tools", label: "Write tools", value: "refuse", source: "this deployment's defaults (CONTROL_DEFAULTS)" },
      { key: "second_person", label: "Second person", value: "on", source: "set on this deployment" },
    ]);
  });

  it("lists refused_tool_result with its value and where it comes from, read only, under its group", () => {
    const out = renderToStaticMarkup(createElement(ControlsInForce, { controls: ready(CONTROLS) })).replace(/&#x27;/g, "'");
    expect(out).toMatch(/data-control="refused_tool_result"[\s\S]*?refuse_call[\s\S]*?code default/);
    expect(out).toMatch(/data-control="write_tools"[\s\S]*?refuse[\s\S]*?CONTROL_DEFAULTS/);
    expect(out).toMatch(/data-control="child_safety"[\s\S]*?always enforced/);
    for (const g of ["Screening", "Its policy", "Deployment controls"]) expect(out).toContain(`data-group="${g}"`);
    expect(out).not.toMatch(/<(button|input|select)\b/);
  });

  it("leaves out a group the answer does not carry, and says when it names nothing", () => {
    const only = workloadControlsOf({ controls: ANSWER.controls });
    expect(only.mode).toBeNull();
    const out = renderToStaticMarkup(createElement(ControlsInForce, { controls: ready(only) }));
    expect(out).not.toContain('data-group="Screening"');
    expect(renderToStaticMarkup(createElement(ControlsInForce, { controls: ready(workloadControlsOf({})) }))).toContain("The service names no control for this workload.");
  });

  it("says when the service does not serve the address, and claims no control", () => {
    const out = renderToStaticMarkup(createElement(ControlsInForce, { controls: { status: "unavailable", data: undefined, error: { text: "GET /api/controls/workload/sast answered 404" }, reload: () => {} } as never }));
    expect(out).toContain("Not available on this service yet");
    expect(out).not.toContain("data-control");
  });
});

describe("the workload's page (W-onboarding-16, W-onboarding-10, W-onboarding-63)", () => {
  it("shows the version, last run, keys with their environment unverified, the worker identities and the approved versions", () => {
    const out = renderToStaticMarkup(createElement(RecordBody, { w: PAGE, controls: { status: "loading", data: undefined, error: null, reload: () => {} } as never })).replace(/&#x27;/g, "'");
    for (const s of ["v2", "2026-12-10 07:00 UTC", "afatt_AbCd", "not verified", "Worker identities", "spiffe://cluster/ns/sast/sa/worker", "high-risk environment", "Approved versions", "by second@example.com"]) expect(out, s).toContain(s);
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
    expect(shown).toContain("afatt_NEWKEYsecret");
    expect(shown).toContain("Shown once");
    expect(shown).toContain("The keys it replaces work until 2026-12-11 10:00 UTC.");
  });

  it("is disabled with the reason for a person without configure", () => {
    const out = renderToStaticMarkup(createElement(RotateBody, { made: null, hours: "24", onHours: () => {}, bad: "", error: "", busy: false, mayRotate: false, onRotate: () => {} }));
    expect(out).toContain("Rotating needs the configure permission.");
    expect(out).toMatch(/<input[^>]*disabled=""/);
  });
});
