import { afterEach, describe, expect, it, vi } from "vitest";

// The typed client builds `Request`s from relative paths, as a browser does; Node needs an origin to resolve them.
// It reads the global when it is created, so the stand-in is installed before any import.
vi.hoisted(() => {
  const Base = globalThis.Request;
  globalThis.Request = class extends Base {
    constructor(input: RequestInfo | URL, init?: RequestInit) {
      super(typeof input === "string" && input.startsWith("/") ? `http://console.test${input}` : input, init);
    }
  } as typeof Request;
});

import { attachBody, emptyDraft, type Draft } from "@/components/onboarding/logic";
import { catalogueOf, NotServed, probeBundle, readPresets, readStatus, readWorkload, Refused, requestChanges, submit } from "@/lib/api/onboarding";

/** One call the console made: method, path (with query) and the JSON body it sent. */
interface Call {
  method: string;
  path: string;
  body: unknown;
}

type Route = (call: Call) => { status: number; body?: unknown } | Promise<{ status: number; body?: unknown }>;

/** A stand-in service: each call is answered by the first route whose key (`METHOD /path`) prefixes it; anything else is the router's 404. */
function serve(routes: Record<string, Route>): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = input instanceof Request ? input : null;
    const url = new URL(req ? req.url : String(input), "http://console.test");
    const method = (init?.method ?? req?.method ?? "GET").toUpperCase();
    const raw = init?.body ?? (req && method !== "GET" ? await req.text() : undefined);
    const call = { method, path: url.pathname + url.search, body: typeof raw === "string" && raw ? JSON.parse(raw) : undefined };
    calls.push(call);
    const key = Object.keys(routes).find((k) => `${method} ${call.path}`.startsWith(k));
    const answer = key ? await routes[key](call) : { status: 404, body: { detail: "Not Found" } };
    return new Response(JSON.stringify(answer.body ?? null), { status: answer.status, headers: { "content-type": "application/json" } });
  });
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

const agent = (patch: Partial<Draft> = {}): Draft => ({ ...emptyDraft("agent", "owner@example.com"), name: "Ticket Triage", useCaseName: "Triage", autonomy: "L2", models: ["big"], ...patch });
const NOT_SERVED = { status: 404, body: { detail: "Not Found" } };

describe("submitting through the bundle", () => {
  it("takes the whole submission in one call and shows the key once, with what was created", async () => {
    const calls = serve({
      "POST /api/onboarding": () => ({
        status: 201,
        body: { dry_run: false, valid: true, workload_id: "ticket-triage", bundle_id: "ob-1", use_case_id: "uc-1", key: "afatt_secret", steps: [{ step: "workload_approval", state: "awaiting" }], problems: [] },
      }),
    });
    const r = await submit(agent(), [], "wizard-1234", []);
    expect(calls).toHaveLength(1);
    expect(calls[0].body).toMatchObject({ client_key: "wizard-1234", dry_run: false, workload: { kind: "agent", id: "ticket-triage" } });
    expect(r).toMatchObject({ via: "bundle", workload: "ticket-triage", key: "afatt_secret", bundleId: "ob-1", keyWorksNow: false, failed: null });
    expect(r.created.map((c) => c.id)).toEqual(["ticket-triage", "uc-1", "ob-1"]);
  });

  it("says a replay's key was already shown, and never shows it again", async () => {
    serve({ "POST /api/onboarding": () => ({ status: 200, body: { valid: true, workload_id: "ticket-triage", bundle_id: "ob-1", key: null, key_shown: "2026-12-10T10:00:00Z", replayed: true, steps: [] } }) });
    const r = await submit(agent(), [], "wizard-1234", []);
    expect(r).toMatchObject({ key: null, keyShown: "2026-12-10T10:00:00Z" });
  });

  it("shows the service's refusal and that nothing was created", async () => {
    serve({ "POST /api/onboarding": () => ({ status: 409, body: { error: "this client_key was used for another bundle", control: "idempotency" } }) });
    const r = await submit(agent(), [], "wizard-1234", []);
    expect(r.created).toEqual([]);
    expect(r.failed?.message).toMatch(/this client_key was used for another bundle/);
  });
});

describe("submitting through the existing addresses (bundle not served)", () => {
  it("writes the agent, its use case and sends the use case for approval, in that order", async () => {
    const calls = serve({
      "POST /api/onboarding": () => NOT_SERVED,
      "POST /api/attached": () => ({ status: 201, body: { agent: { id: "ticket-triage" }, key: "afatt_secret", note: "" } }),
      "POST /api/use-cases": () => ({ status: 201, body: { id: "uc-9" } }),
      "PATCH /api/use-cases/uc-9": () => ({ status: 200, body: { id: "uc-9", state: "awaiting_approval" } }),
    });
    const r = await submit(agent({ team: "AppSec" }), [], "wizard-1234", []);
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(["POST /api/onboarding", "POST /api/attached", "POST /api/use-cases", "PATCH /api/use-cases/uc-9"]);
    expect(calls[1].body).toMatchObject({ id: "ticket-triage", owner: "AppSec", models: ["big"] });
    expect(calls[2].body).toMatchObject({ workload: "ticket-triage", owner: "owner@example.com" });
    expect(r).toMatchObject({ via: "sequence", workload: "ticket-triage", key: "afatt_secret", failed: null });
    expect(r.created.at(-1)).toEqual({ what: "Use case (awaiting approval)", id: "uc-9" });
  });

  it("stops at a part-way failure in the service's words and lists what was already created", async () => {
    serve({
      "POST /api/onboarding": () => NOT_SERVED,
      "POST /api/attached": () => ({ status: 201, body: { agent: { id: "ticket-triage" }, key: "afatt_secret", note: "" } }),
      "POST /api/use-cases": () => ({ status: 409, body: { error: "the workload ticket-triage already has a use case" } }),
    });
    const r = await submit(agent(), [], "wizard-1234", []);
    expect(r.failed?.what).toBe("Register the use case");
    expect(r.failed?.message).toMatch(/already has a use case/);
    expect(r.created).toEqual([{ what: "Attached agent (awaiting approval)", id: "ticket-triage" }]);
    expect(r.key).toBe("afatt_secret");
  });

  it("refuses a use-case name already registered before writing anything", async () => {
    const calls = serve({ "POST /api/onboarding": () => NOT_SERVED });
    const r = await submit(agent(), [], "wizard-1234", [{ id: "uc-1", name: "triage", workload: "x", state: "approved", data_classes: [], autonomy: "L1" }]);
    expect(calls.map((c) => c.path)).toEqual(["/api/onboarding"]);
    expect(r.created).toEqual([]);
    expect(r.failed?.message).toMatch(/already registered/);
  });

  it("refuses scopes and a picked use case there, since only the bundle takes them, before writing anything", async () => {
    const calls = serve({ "POST /api/onboarding": () => NOT_SERVED });
    expect((await submit(agent({ scopes: "region:eu" }), [], "wizard-1234", [])).failed?.what).toBe("Set the scopes");
    expect((await submit(agent({ useCase: "uc-1" }), [], "wizard-1234", [])).failed?.what).toBe("Join the existing use case");
    expect(calls.every((c) => c.path === "/api/onboarding")).toBe(true);
  });
});

describe("what the bundle takes", () => {
  it("is not served when the router answers its own 404, and every feature says so", async () => {
    serve({});
    const b = await probeBundle("owner@example.com", "uc-1");
    expect(b.served).toBe(false);
    expect(b.join).toMatch(/^not available on this service yet/);
  });

  it("does not count a failure to reach the service as served", async () => {
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("fetch failed")));
    const b = await probeBundle("owner@example.com", null);
    expect(b.served).toBe(false);
    expect(b.reason).toMatch(/could not be checked/);
  });

  it("reads from the service's own dry run whether it takes a picked use case, a risk tier and access", async () => {
    const calls = serve({
      "POST /api/onboarding": ({ body }) => {
        const b = body as Record<string, Record<string, unknown>>;
        const problem = b.use_case
          ? { field: "use_case.id", error: "use_case.id is not part of a use case in a bundle" }
          : b.workload.risk_tier
            ? { field: "workload.risk_tier", error: "workload.risk_tier is not part of an agent in a bundle" }
            : "access" in b
              ? { field: "access", error: "access is not part of an onboarding bundle" }
              : { field: "workload.name", error: "give the agent a name" };
        return { status: 200, body: { dry_run: true, valid: false, problems: [problem], steps: [] } };
      },
    });
    const b = await probeBundle("owner@example.com", "uc-1");
    expect(calls.every((c) => (c.body as { dry_run: boolean }).dry_run === true)).toBe(true);
    expect(b).toEqual({
      served: true,
      reason: "",
      join: "use_case.id is not part of a use case in a bundle",
      riskTier: "workload.risk_tier is not part of an agent in a bundle",
      access: "access is not part of an onboarding bundle",
    });
  });
});

describe("the status of an onboarded workload", () => {
  it("reads the register when served, and the attachment when it is not", async () => {
    serve({
      "GET /api/workloads/register/": () => NOT_SERVED,
      "GET /api/attached": () => ({ status: 200, body: { agents: [{ id: "ticket-triage", name: "Ticket Triage", owner: "AppSec", key_prefix: "afatt_1234", policy_digest: "sha256:d", approval: { state: "awaiting", proposed_by: ["owner@example.com"] } }] } }),
      "GET /api/use-cases": () => ({ status: 200, body: { use_cases: [{ id: "uc-9", name: "Triage", state: "awaiting_approval", workload: "ticket-triage" }] } }),
    });
    const s = await readStatus("agent", "ticket-triage");
    expect(s.workload).toMatchObject({ id: "ticket-triage", approve_path: "/api/attached/ticket-triage/approve", approval: { state: "awaiting" } });
    expect(s.useCase).toMatchObject({ id: "uc-9", state: "awaiting_approval" });
  });
});

describe("the choices, read through the shared readers", () => {
  it("turns a preset's flagged controls into the attach address's screening map, as the old reader did", async () => {
    serve({
      "GET /api/attached/screening-controls": () => ({
        status: 200,
        body: {
          controls: [{ control: "prompt:platform.override", label: "Override", where: "prompt", softenable: true }],
          presets: [{ name: "security_testing", label: "Security testing", screening: { "prompt:platform.override": "flag", "reply:secrets": "block" } }],
        },
      }),
    });
    const read = await readPresets();
    expect(read.value).toEqual([{ name: "security_testing", label: "Security testing", screening: { "prompt:platform.override": "flag" } }]);
    expect(attachBody(agent({ preset: "security_testing" }), read.value ?? []).screening).toEqual({ "prompt:platform.override": "flag" });
  });

  it("reads the catalogue's clearances and prices from the models the shared hook passes through, unknown as none", () => {
    expect(catalogueOf([{ id: "m", label: "M", cleared_for: ["internal", "secret"], price_in: 1, price_out: 2 }, { id: "n" }])).toEqual([
      { id: "m", label: "M", cleared_for: ["internal"], price_in: 1, price_out: 2 },
      { id: "n", label: "n", cleared_for: [], price_in: null, price_out: null },
    ]);
  });
});

describe("a workload's own page", () => {
  it("reads the record with its keys and versions, a missing workload as null, and an unserved register as not served", async () => {
    serve({
      "GET /api/workloads/register/ticket-triage": () => ({
        status: 200,
        body: {
          id: "ticket-triage", kind: "agent", name: "Ticket Triage", state: "proposed", scopes: ["region:eu"], policy_digest: "sha256:aa", approved_digest: "",
          keys: [{ prefix: "afatt_AbCdEfGh", state: "live", created_at: "2026-12-10T10:00:00Z", created_by: { email: "a@example.com" }, expires_at: null, last_used_at: null }],
          versions: [],
        },
      }),
      "GET /api/workloads/register/gone": () => ({ status: 404, body: { error: "there is no workload 'gone'" } }),
    });
    const w = await readWorkload("ticket-triage");
    expect(w).toMatchObject({ id: "ticket-triage", scopes: ["region:eu"], policy_digest: "sha256:aa", approved_digest: "", versions: [] });
    expect(w?.keys).toEqual([{ prefix: "afatt_AbCdEfGh", state: "live", created_at: "2026-12-10T10:00:00Z", created_by: "a@example.com", expires_at: "", last_used_at: "" }]);
    expect(await readWorkload("gone")).toBeNull();
    await expect(readWorkload("other")).rejects.toBeInstanceOf(NotServed);
  });

  it("keeps the status of a refused change request, so a 409 can switch the action off for that item", async () => {
    serve({ "POST /api/inbox/workload/app-1/request-changes": () => ({ status: 409, body: { error: "there is no workload 'app-1' waiting for an approval" } }) });
    const e = await requestChanges({ kind: "workload", id: "app-1" }, "fix it").catch((x: unknown) => x);
    expect(e).toBeInstanceOf(Refused);
    expect((e as Refused).status).toBe(409);
    expect((e as Refused).message).toContain("waiting for an approval");
  });
});
