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
import { resultTitle } from "@/components/onboarding/wizard";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { catalogueOf, checkAppGateAt, NotServed, probeBundle, readPresets, readStatus, readWorkload, readWorkloadIssuers, Refused, requestChanges, submit } from "@/lib/api/onboarding";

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
    const r = await submit(agent(), [], "wizard-1234");
    expect(calls).toHaveLength(1);
    expect(calls[0].body).toMatchObject({ client_key: "wizard-1234", dry_run: false, workload: { kind: "agent", id: "ticket-triage" } });
    expect(r).toMatchObject({ kind: "agent", workload: "ticket-triage", key: "afatt_secret", bundleId: "ob-1", approvedNow: false, failed: null });
    expect(r.created.map((c) => c.id)).toEqual(["ticket-triage", "uc-1", "ob-1"]);
  });

  it("says the attachment is approved as made when the service's workload step comes back approved", async () => {
    serve({ "POST /api/onboarding": () => ({ status: 201, body: { valid: true, workload_id: "ticket-triage", bundle_id: "ob-1", key: "afatt_secret", steps: [{ step: "workload_approval", state: "approved" }] } }) });
    const r = await submit(agent(), [], "wizard-1234");
    expect(r.approvedNow).toBe(true);
    expect(r.created[0]).toEqual({ what: "Agent", id: "ticket-triage" });
  });

  it("says it waits only while an approval is really still to be given", async () => {
    const after = async (steps: { step: string; state: string }[], useCase = "uc-1", patch: Partial<Draft> = {}) => {
      serve({ "POST /api/onboarding": () => ({ status: 201, body: { valid: true, workload_id: "ticket-triage", bundle_id: "ob-1", use_case_id: useCase, key: "afatt_secret", steps } }) });
      const r = await submit(agent(patch), [], "wizard-1234");
      return { title: resultTitle(r), what: r.created.map((c) => c.what) };
    };
    const own = (state: string) => ({ step: "workload_approval", state });
    const its = (state: string) => ({ step: "use_case_approval", state });
    expect(await after([own("approved"), its("approved")])).toEqual({ title: "Added and approved", what: ["Agent", "Use case", "Onboarding bundle"] });
    expect(await after([own("approved")], "")).toEqual({ title: "Added and approved", what: ["Agent", "Onboarding bundle"] });
    expect(await after([own("approved"), its("awaiting")])).toEqual({ title: "Submitted for approval", what: ["Agent", "Use case (awaiting approval)", "Onboarding bundle"] });
    expect((await after([own("awaiting"), its("awaiting")])).title).toBe("Submitted for approval");
    const joined = (state: string) => ({ step: "use_case_binding_approval", state });
    expect(await after([own("approved"), joined("approved")], "uc-1", { useCase: "uc-1" })).toEqual({ title: "Added and approved", what: ["Agent", "Use case (joined)", "Onboarding bundle"] });
    expect(await after([own("approved"), joined("awaiting")], "uc-1", { useCase: "uc-1" })).toEqual({ title: "Submitted for approval", what: ["Agent", "Use case (joined) (awaiting approval)", "Onboarding bundle"] });
    // An answer that doesn't say is not taken for an approval.
    expect((await after([])).title).toBe("Submitted for approval");
  });

  it("says a refused submission stopped", async () => {
    serve({ "POST /api/onboarding": () => ({ status: 409, body: { error: "no" } }) });
    expect(resultTitle(await submit(agent(), [], "wizard-1234"))).toBe("Submission stopped");
  });

  it("says a replay's key was already shown, and never shows it again", async () => {
    serve({ "POST /api/onboarding": () => ({ status: 200, body: { valid: true, workload_id: "ticket-triage", bundle_id: "ob-1", key: null, key_shown: "2026-12-10T10:00:00Z", replayed: true, steps: [] } }) });
    const r = await submit(agent(), [], "wizard-1234");
    expect(r).toMatchObject({ key: null, keyShown: "2026-12-10T10:00:00Z" });
  });

  it("shows the service's refusal and that nothing was created", async () => {
    serve({ "POST /api/onboarding": () => ({ status: 409, body: { error: "this client_key was used for another bundle", control: "idempotency" } }) });
    const r = await submit(agent(), [], "wizard-1234");
    expect(r.created).toEqual([]);
    expect(r.failed?.message).toMatch(/this client_key was used for another bundle/);
  });

  it("sends the placement fields at the bundle's top level, never under workload, and only when they are set (W-onboarding-10)", async () => {
    const calls = serve({ "POST /api/onboarding": () => ({ status: 201, body: { valid: true, workload_id: "ticket-triage", bundle_id: "ob-1", key: "k", steps: [] } }) });
    await submit(agent(), [], "wizard-1");
    await submit(agent({ riskTier: "high", environments: ["high"], issuers: [{ uid: "u1", issuer: "wi-cluster", subject: "spiffe://cluster/ns/sast/sa/worker", label: "worker", environment: "high" }] }), [], "wizard-2");
    const [plain, placed] = calls.map((c) => c.body as Record<string, unknown>);
    for (const k of ["risk_tier", "allowed_environments", "issuers"]) {
      expect(plain, k).not.toHaveProperty(k);
      expect(placed.workload, k).not.toHaveProperty(k);
    }
    expect(placed).toMatchObject({ risk_tier: "high", allowed_environments: ["high"], issuers: [{ issuer_id: "wi-cluster", subject: "spiffe://cluster/ns/sast/sa/worker", label: "worker", environment: "high" }] });
  });
});

describe("asking whether an application's approval threshold is taken (W-onboarding-V1-05)", () => {
  const app = (): Draft => ({ ...agent(), kind: "application", systemPrompt: "Answer from policy." });

  it("dry-runs the draft up to screening with a threshold set, once, and reads the service's refusal", async () => {
    // The dry run's answer as I1 workloads/onboarding.py:234 builds it from applications/policy.py:212-214.
    const error = "gate_at is not part of an application's policy; a policy holds models, knowledge_stores, data_class, rate_per_minute, budget, system_prompt, answers, screening_mode";
    const calls = serve({ "POST /api/onboarding": () => ({ status: 200, body: { dry_run: true, valid: false, digest: null, problems: [{ field: "policy.gate_at", error }], steps: [] } }) });
    expect(await checkAppGateAt(app(), [], "wizard-1")).toEqual({ taken: false, reason: error });
    expect(calls).toHaveLength(1);
    const body = calls[0].body as Record<string, unknown>;
    expect(body).toMatchObject({ dry_run: true, client_key: "wizard-1", policy: { gate_at: "write" }, workload: { kind: "application" } });
    expect(body).not.toHaveProperty("limits");
  });

  it("reads a valid dry run as taken, and a failed check as not offered with the reason", async () => {
    serve({ "POST /api/onboarding": () => ({ status: 200, body: { dry_run: true, valid: true, digest: "sha256:x", problems: [], steps: [] } }) });
    expect(await checkAppGateAt(app(), [], "wizard-1")).toEqual({ taken: true, reason: "" });
    serve({ "POST /api/onboarding": () => ({ status: 500, body: { error: "the database is unreachable" } }) });
    const failed = await checkAppGateAt(app(), [], "wizard-1");
    expect(failed.taken).toBe(false);
    expect(failed.reason).toMatch(/could not be checked: .*the database is unreachable/);
  });
});

describe("the workload issuers a worker names (W-onboarding-V1-02)", () => {
  it("reads Access's authorization servers and keeps those of purpose workload", async () => {
    // The answer as authz's identity/issuers.py listing() and _view() build it.
    const calls = serve({
      "GET /api/authorization-servers": () => ({
        status: 200,
        body: {
          servers: [
            { id: "wi-cluster", name: "Cluster workloads", issuer: "https://issuer.example.com", purpose: "workload", state: "connected", subjects: ["system:serviceaccount:wiz:*"], sessions: 0, checked_at: null, added_at: "2026-12-10T09:00:00Z" },
            { id: "up-1", name: "Tool sign-in", issuer: "https://login.example.com", purpose: "upstream", state: "connected", subjects: [], sessions: 0, checked_at: null, added_at: "2026-12-10T09:00:00Z" },
          ],
          not_built: ["token_exchange"],
        },
      }),
    });
    const r = await readWorkloadIssuers();
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(["GET /api/authorization-servers"]);
    expect(r).toEqual({ value: [{ id: "wi-cluster", name: "Cluster workloads", issuer: "https://issuer.example.com", subjects: ["system:serviceaccount:wiz:*"] }], error: "" });
  });

  it("says why when the list cannot be read, and claims no issuer", async () => {
    serve({ "GET /api/authorization-servers": () => ({ status: 403, body: { error: "this needs the identity permission" } }) });
    const r = await readWorkloadIssuers();
    expect(r.value).toBeNull();
    expect(r.error).toMatch(/identity permission/);
  });
});

describe("a service that does not serve the bundle (W-onboarding-34)", () => {
  it("writes nothing, makes one call, and says the bundle is not served: there is no sequence of other writes to fall back to", async () => {
    const calls = serve({
      "POST /api/onboarding": () => NOT_SERVED,
      "POST /api/attached": () => ({ status: 201, body: { agent: { id: "ticket-triage" }, key: "afatt_secret" } }),
      "POST /api/use-cases": () => ({ status: 201, body: { id: "uc-9" } }),
    });
    const r = await submit(agent({ team: "AppSec" }), [], "wizard-1234");
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(["POST /api/onboarding"]);
    expect(r.created).toEqual([]);
    expect(r.key).toBeNull();
    expect(r.failed).toEqual({ what: "Submit the bundle", message: "not available on this service yet: POST /api/onboarding answered 404" });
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

  it("asks one dry run per load, a POST and never a GET probe, and reads from it whether a picked use case is taken (W-onboarding-39, W-onboarding-57)", async () => {
    const calls = serve({
      "POST /api/onboarding": () => ({ status: 200, body: { dry_run: true, valid: false, problems: [{ field: "use_case.id", error: "use_case.id is not part of a use case in a bundle" }], steps: [] } }),
    });
    const b = await probeBundle("owner@example.com", "uc-1");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ method: "POST", path: "/api/onboarding", body: { dry_run: true, use_case: { id: "uc-1" } } });
    expect(b).toEqual({ served: true, reason: "", join: "use_case.id is not part of a use case in a bundle" });
  });

  it("takes a picked use case when the dry run names another problem", async () => {
    serve({ "POST /api/onboarding": () => ({ status: 200, body: { dry_run: true, valid: false, problems: [{ field: "workload.name", error: "give the agent a name" }], steps: [] } }) });
    expect(await probeBundle("owner@example.com", "uc-1")).toEqual({ served: true, reason: "", join: "" });
  });
});

describe("the status of an onboarded workload", () => {
  it("reads the register's record and the use case bound to it", async () => {
    serve({
      "GET /api/workloads/register/ticket-triage": () => ({
        status: 200,
        body: { id: "ticket-triage", kind: "agent", name: "Ticket Triage", owner: "AppSec", state: "proposed", policy_digest: "sha256:d", key: { prefix: "afatt_1234" }, approval: { state: "awaiting", digest: "sha256:d", proposed_by: ["owner@example.com"] } },
      }),
      "GET /api/use-cases": () => ({ status: 200, body: { use_cases: [{ id: "uc-9", name: "Triage", state: "awaiting_approval", workload: "ticket-triage" }] } }),
    });
    const s = await readStatus("ticket-triage");
    expect(s.workload).toMatchObject({ id: "ticket-triage", approve_path: "/api/workloads/register/ticket-triage/approve", approval: { state: "awaiting" } });
    expect(s.useCase).toMatchObject({ id: "uc-9", state: "awaiting_approval" });
  });

  it("says there is no such workload when the register answers its own 404 (W-onboarding-30)", async () => {
    serve({
      "GET /api/workloads/register/nobody": () => ({ status: 404, body: { error: "there is no workload 'nobody'" } }),
      "GET /api/use-cases": () => ({ status: 200, body: { use_cases: [] } }),
    });
    expect(await readStatus("nobody")).toEqual({ workload: null, useCase: null });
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
      { id: "m", label: "M", cleared_for: ["internal"], price_in: 1, price_out: 2, withdrawn: "" },
      { id: "n", label: "n", cleared_for: [], price_in: null, price_out: null, withdrawn: "" },
    ]);
  });

  it("marks a model the service would refuse: past its available_until, or not admitted (W-onboarding-81)", () => {
    const now = Date.parse("2026-12-10T00:00:00Z");
    const got = catalogueOf(
      [
        { id: "old", available_until: "2026-11-30" },
        { id: "later", available_until: "2027-06-30" },
        { id: "held", admission: "not_admitted" },
        { id: "fine", admission: "ok" },
      ],
      now,
    );
    expect(got.map((m) => [m.id, m.withdrawn])).toEqual([
      ["old", "withdrawn on 2026-11-30"],
      ["later", ""],
      ["held", "admission not admitted"],
      ["fine", ""],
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

describe("data access goes through the shell's client (W-onboarding-33)", () => {
  it("no onboarding source calls fetch itself", () => {
    const root = process.cwd();
    const files = ["lib/api/onboarding.ts", ...readdirSync(join(root, "components/onboarding")).filter((f) => f.endsWith(".ts") || f.endsWith(".tsx")).map((f) => `components/onboarding/${f}`)];
    for (const f of files) expect(readFileSync(join(root, f), "utf8"), f).not.toMatch(/\bfetch\(/);
  });
});
