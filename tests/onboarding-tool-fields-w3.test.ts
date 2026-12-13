import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// W3-onboarding-23: the tool-server fields api/tools.md section 9.1 lists. The answer below is GET /api/mcp in the
// shape agentfactory/tools/servers/admission.py `listing` and `view` write it (each tool's `granted_to`, cut to what the
// caller may see, and `scoped`); the add body sends identity and limits only when set; change_ref rides on approve.
const asked: (string | null)[] = [];
vi.mock("@/lib/data/resource", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/data/resource")>();
  return { ...real, useResource: (path: string | null) => (asked.push(path), { status: "loading", data: undefined, error: null, reload: () => {}, retry: () => {} }) };
});
vi.mock("@/lib/use-session", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/use-session")>();
  const session = { name: "Second Admin", email: "second.admin@example.com", sub: "sso:second", sso: true, roles: [], groups: [], appRoles: ["platform_admin"], permissions: ["view", "configure"] };
  return { ...real, useSession: () => ({ session, loaded: true, failure: null, can: () => true, signOut: async () => {} }) };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/configuration" }));

import { boundRegistryOf } from "@/lib/api/onboarding";
import { boundApprovalBody, EMPTY_EXTRAS, extrasBody, extrasLine, extrasProblem, formProblem, heldReason, reviewedOf, SCOPED_LINE, waitingLine } from "@/lib/mcp-registry";
import { ApprovalBody, ToolServers } from "@/components/tool-servers";
import { EMPTY_FORM } from "@/lib/api/l6";

const PIN = "sha256:0129000000000000000000000000000000000000000000000000000000000000";
const base = {
  transport: "http",
  env_names: [],
  version: "",
  approvals: [],
  added_by: "First Admin <first.admin@example.com>",
  added_at: "2026-12-10T09:00:00Z",
  credentials: [],
  google_credentials: [],
  credentials_approval: null,
  idempotent: false,
  dry_runs: {},
  gateway: null,
  gateway_waiting: false,
  rejection: null,
};
const RECORDED = {
  servers: [
    {
      ...base,
      id: "case-desk",
      label: "Case desk",
      url: "https://cases.example.com/mcp",
      header_names: [],
      status: "approved",
      pin: { digest: PIN, at: "2026-12-10T09:00:00Z", tools: [{ name: "lookup", description: "Look a case up." }, { name: "close", description: "Close a case." }] },
      last_scan: { at: "2026-12-10T09:00:00Z", by: "First Admin <first.admin@example.com>", digest: PIN, hits: [] },
      credentials_waiting: false,
      identity: "saros_assertion",
      max_result_bytes: 65536,
      calls_per_minute: 120,
      address_review: false,
      registration_digest: "sha256:aa",
      granted_to: { lookup: ["sast", "pentest"], close: [] },
    },
    {
      ...base,
      id: "inside",
      label: "Inside desk",
      url: "https://desk.internal.example/mcp",
      header_names: [],
      status: "pending",
      pin: null,
      last_scan: null,
      credentials_waiting: true,
      identity: "none",
      max_result_bytes: null,
      calls_per_minute: null,
      address_review: true,
      registration_digest: "sha256:bb",
      granted_to: {},
    },
  ],
  count: 2,
  two_person: true,
  scoped: true,
};

describe("tool-server fields from GET /api/mcp (W3-onboarding-23)", () => {
  const reg = boundRegistryOf(RECORDED);
  const [desk, inside] = reg.servers;

  it("reads identity, limits, address_review, granted_to and scoped", () => {
    expect(reg.scoped).toBe(true);
    expect(desk).toMatchObject({ identity: "saros_assertion", max_result_bytes: 65536, calls_per_minute: 120, address_review: false, granted_to: { lookup: ["sast", "pentest"], close: [] } });
    expect(inside).toMatchObject({ identity: "none", max_result_bytes: null, calls_per_minute: null, address_review: true });
    expect(boundRegistryOf({ servers: [{ ...RECORDED.servers[0], granted_to: undefined }] }).servers[0].granted_to).toBeNull();
    expect(boundRegistryOf({ servers: [] }).scoped).toBe(false);
  });

  it("the rows draw grants from granted_to with no /api/attached read, the fields on the row, the waiting reason and the scoped line", () => {
    asked.length = 0;
    const html = renderToStaticMarkup(createElement(ToolServers, { servers: reg.servers, twoPerson: true, scoped: true, error: "", refresh: () => {} }));
    expect(asked).not.toContain("/api/attached");
    expect(asked.filter((p) => p !== null && p.includes("attached"))).toEqual([]);
    expect(html).toMatch(/data-granted="case-desk\.lookup"[^>]*>· granted to pentest, sast</);
    expect(html).toMatch(/data-granted="case-desk\.close"[^>]*>· none granted</);
    expect(html).toContain("each call carries a Saros-signed assertion · answers up to 65,536 bytes · 120 calls a minute");
    expect(html).toContain("its address was not shown to be public, so a second platform admin approves reaching it");
    expect(html).not.toContain("its credentials wait for a second platform admin");
    expect(html).toContain(SCOPED_LINE);
    const unscoped = renderToStaticMarkup(createElement(ToolServers, { servers: reg.servers, twoPerson: true, scoped: false, error: "", refresh: () => {} }));
    expect(unscoped).not.toContain(SCOPED_LINE);
  });

  it("address_review is the reason a server waits; named credentials keep their own reason", () => {
    expect(waitingLine(inside)).toMatch(/address was not shown to be public/);
    expect(heldReason(inside)).toMatch(/^its address was not shown to be public/);
    const withSecret = { ...inside, credentials: ["desk_token"] };
    expect(waitingLine(withSecret)).toBe("Nothing sent yet: its credentials wait for a second platform admin.");
    expect(heldReason(withSecret)).toMatch(/^its headers name vault credentials/);
    expect(waitingLine(desk)).toBe("");
  });

  it("identity and limits are sent only when set, and refused before sending outside the registry's range", () => {
    expect(extrasBody(EMPTY_EXTRAS)).toEqual({});
    expect(extrasBody({ identity: "saros_assertion", maxResultBytes: " 4096 ", callsPerMinute: "60" })).toEqual({ identity: "saros_assertion", max_result_bytes: 4096, calls_per_minute: 60 });
    expect(extrasBody({ identity: "none", maxResultBytes: "", callsPerMinute: "60" })).toEqual({ calls_per_minute: 60 });
    expect(extrasProblem(EMPTY_EXTRAS)).toBe("");
    expect(extrasProblem({ ...EMPTY_EXTRAS, maxResultBytes: "0" })).toBe("The largest answer is a whole number from 1 to 8,388,608, or blank for none.");
    expect(extrasProblem({ ...EMPTY_EXTRAS, callsPerMinute: "100001" })).toBe("Calls a minute is a whole number from 1 to 100,000, or blank for none.");
    expect(extrasProblem({ ...EMPTY_EXTRAS, callsPerMinute: "1.5" })).not.toBe("");
    expect(extrasLine({ identity: "none", max_result_bytes: null, calls_per_minute: null })).toBe("");
  });

  it("a header may name a Google credential minted at call time; a literal is still refused", () => {
    const form = { ...EMPTY_FORM, label: "Run", url: "https://run.example.com/mcp" };
    expect(formProblem({ ...form, headers: "Authorization: Bearer ${google:id:tool-caller@my-project-01.iam.gserviceaccount.com}" })).toBe("");
    expect(formProblem({ ...form, headers: "Authorization: ${google:access:tool-caller@my-project-01.iam.gserviceaccount.com}" })).toBe("");
    expect(formProblem({ ...form, headers: "Authorization: ${google:other:tool-caller@my-project-01.iam.gserviceaccount.com}" })).toMatch(/must take its value from the vault/);
    expect(formProblem({ ...form, headers: "X-Tenant: acme" })).toMatch(/must take its value from the vault/);
  });

  it("change_ref rides on approve only when given, on both approvals", () => {
    const reviewed = reviewedOf(desk);
    const decided = { risks: { lookup: "read" }, max_data_class: "internal" };
    expect(boundApprovalBody(reviewed, decided, " CHG-1042 ")).toMatchObject({ change_ref: "CHG-1042", digest: PIN });
    expect(boundApprovalBody(reviewed, decided, "")).not.toHaveProperty("change_ref");
    expect(boundApprovalBody(reviewed, undefined, "CHG-7")).toEqual({ registration_digest: "sha256:aa", change_ref: "CHG-7" });
    expect(boundApprovalBody({ ...reviewed, registration: "" }, undefined, "")).toBeUndefined();
    expect(boundApprovalBody({ ...reviewed, registration: "" }, undefined, "CHG-7")).toEqual({ change_ref: "CHG-7" });
    expect((boundApprovalBody(reviewed, undefined, "x".repeat(300)) as { change_ref: string }).change_ref).toHaveLength(200);
    const view = { shown: desk, reviewed, moved: null, held: false, open: () => {}, refused: () => {} };
    const html = renderToStaticMarkup(createElement(ApprovalBody, { view, credentials: false, busy: null, error: null, changeRef: "CHG-1042", onChangeRef: () => {}, onCancel: () => {}, onCredentials: () => {}, onApprove: () => {} }));
    expect(html).toContain("Change reference (optional)");
    expect(html).toContain('value="CHG-1042"');
  });
});
