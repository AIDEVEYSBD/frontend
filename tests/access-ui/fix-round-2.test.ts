import { afterEach, describe, expect, it, vi } from "vitest";
import { probe } from "@/lib/api/access-ui";
import { endedGrantScope, isGrantScopes, startKind } from "@/components/access/editor/logic";
import { ENV_SEED_LINE, isEnvSeedGrant } from "@/components/access/logic";

/** Saros answers JSON with its content type; the shell's client reads a body as JSON only when it says so. */
const JSON_TYPE = { "content-type": "application/json" };

/* Fix round 2 (reports/w1-access-ui-verify-2.md): "Add field" opens on a field, "Explain a decision" waits for the
 * service to serve it, env-seed grants offer no Revoke, a grant_scopes delete says it reissues. */

describe("the Add column dialog's starting kind (M1)", () => {
  const takes = ["users", "apps", "roles", "scope_values", "grants"];
  it("starts on a custom field when opened from Add field, whatever table is current", () => {
    expect(startKind("field", null, takes)).toBe("field");
    expect(startKind("field", "scope_types", takes)).toBe("field");
  });
  it("without a request, starts on a field for a table that takes fields and on a scope type otherwise", () => {
    expect(startKind(null, "users", takes)).toBe("field");
    expect(startKind(null, "scope_types", takes)).toBe("scope");
    expect(startKind(null, null, takes)).toBe("scope");
  });
  it("keeps an explicit scope request", () => {
    expect(startKind("scope", "users", takes)).toBe("scope");
  });
});

describe("probing a door before offering its form (L1)", () => {
  afterEach(() => vi.unstubAllGlobals());
  const answer = (status: number, body: unknown) => vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status, headers: JSON_TYPE })));

  it("reads the router's 404 as not served, with the door's own method and path", async () => {
    answer(404, { error: "this service has no address GET /api/authz/explain" });
    const r = await probe("explain");
    expect(r).toEqual({ state: "unavailable", method: "GET", path: "/api/authz/explain", status: 404 });
  });
  it("reads a 501 as not served", async () => {
    answer(501, { error: "not built" });
    expect((await probe("explain")).state).toBe("unavailable");
  });
  it("reads a refusal of the empty question as served", async () => {
    answer(400, { error: "principal, app and action are required" });
    expect(await probe("explain")).toEqual({ state: "served" });
    answer(403, { error: "needs identity" });
    expect(await probe("explain")).toEqual({ state: "served" });
  });
  it("does not take a call that never reached the service for served", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new Error("connection refused");
    }));
    const r = await probe("explain");
    expect(r.state).toBe("error");
  });
  it("asks without a query string", async () => {
    const fetch = vi.fn(async (..._a: unknown[]) => new Response("{}", { status: 400, headers: JSON_TYPE }));
    vi.stubGlobal("fetch", fetch);
    await probe("explain");
    expect(String(fetch.mock.calls[0][0])).toBe("/api/authz/explain");
    expect((fetch.mock.calls[0][1] as RequestInit).method).toBe("GET");
  });
});

describe("env-seed grants and grant_scopes rows (nits)", () => {
  it("recognises only the env-seed ticket", () => {
    expect(isEnvSeedGrant("env-seed")).toBe(true);
    expect(isEnvSeedGrant("RITM0200001")).toBe(false);
    expect(isEnvSeedGrant(null)).toBe(false);
    expect(ENV_SEED_LINE.length).toBeLessThan(90);
  });
  it("recognises the grant_scopes table", () => {
    expect(isGrantScopes({ name: "grant_scopes" })).toBe(true);
    expect(isGrantScopes({ name: "grants" })).toBe(false);
    expect(isGrantScopes({ name: "resource_scopes" })).toBe(false);
  });
  it("offers no Delete on a scope of a revoked or expired grant", () => {
    expect(endedGrantScope({ name: "grant_scopes" }, { grant_state: "revoked" })).toBe(true);
    expect(endedGrantScope({ name: "grant_scopes" }, { grant_state: "expired" })).toBe(true);
    expect(endedGrantScope({ name: "grant_scopes" }, { grant_state: "live" })).toBe(false);
    expect(endedGrantScope({ name: "resource_scopes" }, { grant_state: "revoked" })).toBe(false);
  });
});
