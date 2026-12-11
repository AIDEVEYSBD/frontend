import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";
import { AUTHZ, failedOf, isStale, probe, readUsers } from "@/lib/api/access-ui";
import { errorFor } from "@/lib/api/http";
import { Answered } from "@/components/access/parts";

/* Wave 2 (wave2/work/access-ui.md): every access request on the shell's client (W-access-ui-18), and the Explain
 * probe that counts only a real answer about the door as "served" (W-access-ui-21). */

const JSON_TYPE = { "content-type": "application/json" };
const json = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { ...JSON_TYPE, ...headers } });
const page = (status: number, html: string) => new Response(html, { status, headers: { "content-type": "text/html" } });
const text = (node: ReturnType<typeof createElement>) => renderToStaticMarkup(node).replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

describe("W-access-ui-18: each kind of failure is the screen state the shell's rule says", () => {
  const door = AUTHZ.grantRevoke;
  const as = (status: number, body: unknown, statusText = "") => failedOf(errorFor(door.method, "/api/authz/grants/g1/revoke", status, statusText, body), door);

  it("501 and the router's no-address 404 are not served; the screen says so with the door and status", () => {
    for (const [status, body] of [[501, { error: "not built" }], [404, { error: "this service has no address POST /api/authz/grants/g1/revoke" }]] as const) {
      const f = as(status, body);
      expect(f).toEqual({ state: "unavailable", method: "POST", path: "/api/authz/grants/{id}/revoke", status });
      expect(text(Answered({ read: f, what: "Revoke", children: () => "data" }))).toBe(`Not available on this service yet POST /api/authz/grants/{id}/revoke answered ${status}`);
    }
  });
  it("a 403 refusal is an error with the service's sentence, never not available", () => {
    const f = as(403, { error: "this needs the \"iam\" permission", needs: "iam" });
    expect(f).toMatchObject({ state: "error", status: 403, message: 'this needs the "iam" permission (403 from POST /api/authz/grants/{id}/revoke)' });
    expect(text(Answered({ read: f, what: "Revoke", children: () => "data" }))).toBe('Revoke: this needs the "iam" permission (403 from POST /api/authz/grants/{id}/revoke)');
  });
  it("a stale 409 keeps its body, so the grid offers Reload; another 409 does not", () => {
    expect(isStale(as(409, { error: "someone changed this row", code: "stale" }))).toBe(true);
    expect(isStale(as(409, { error: "the last live platform admin grant" }))).toBe(false);
  });
  it("an intermediary's 4xx (a page, no request id) is refused before reaching Saros, never Saros's own error", () => {
    const f = as(403, "<html>Forbidden</html>", "Forbidden");
    expect(f).toEqual({ state: "error", status: 403, message: "Refused before reaching Saros (status 403 Forbidden) on POST /api/authz/grants/g1/revoke." });
  });
});

describe("W-access-ui-18: the access reads go through the shell's client", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("two identical reads in flight are one request", async () => {
    const f = vi.fn(async () => json(200, { users: [] }));
    vi.stubGlobal("fetch", f);
    const [a, b] = await Promise.all([readUsers(), readUsers()]);
    expect([a.state, b.state]).toEqual(["ok", "ok"]);
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("no access-ui file asks the service with its own fetch, except the CSV and file downloads the shell's client cannot carry", () => {
    const root = path.join(__dirname, "..", "..");
    const owned = [
      "lib/api/access-ui.ts",
      "components/runs.tsx",
      "components/bom.tsx",
      "components/explore.tsx",
      "components/identity-page.tsx",
      "components/datasets.tsx",
      "components/knowledge.tsx",
      "components/fetch-modal.tsx",
      "components/ingress-activity.tsx",
    ];
    const raw = owned.flatMap((f) => (readFileSync(path.join(root, f), "utf-8").match(/\bfetch\(/g) ?? []).map(() => f));
    expect(raw).toEqual(["lib/api/access-ui.ts", "components/datasets.tsx"]);
  });
});

describe("W-access-ui-21: Explain is served only when the door itself answers", () => {
  afterEach(() => vi.unstubAllGlobals());
  const answer = (r: () => Response) => vi.stubGlobal("fetch", vi.fn(async () => r()));

  it("a refusal of the empty question (400, 403, 422) means the door is there", async () => {
    for (const status of [400, 403, 422]) {
      answer(() => json(status, { error: "principal, app and action are required" }));
      expect(await probe("explain"), String(status)).toEqual({ state: "served" });
    }
  });
  it("401, a 500, a proxy's 502 and a page are not answers about the door: off, with that answer's sentence", async () => {
    answer(() => json(401, { reason: "sign in again" }));
    expect(await probe("explain")).toMatchObject({ state: "error", status: 401, message: "sign in again (401 from GET /api/authz/explain)" });
    answer(() => json(500, { error: "boom", request_id: "r1" }));
    expect(await probe("explain")).toMatchObject({ state: "error", status: 500, message: "boom (500 from GET /api/authz/explain)" });
    answer(() => page(502, "<html>Bad gateway</html>"));
    expect(await probe("explain")).toMatchObject({ state: "error", status: 502, message: expect.stringMatching(/^Refused before reaching Saros \(status 502/) });
    answer(() => page(400, "<html>proxy</html>"));
    expect((await probe("explain")).state).toBe("error");
  });
  it("404 (router), 405 (router) and 501 read as not available", async () => {
    answer(() => json(404, { error: "this service has no address GET /api/authz/explain" }));
    expect((await probe("explain")).state).toBe("unavailable");
    answer(() => json(405, { error: "/api/authz/explain does not take GET" }));
    expect((await probe("explain")).state).toBe("unavailable");
    answer(() => json(501, { error: "not built" }));
    expect((await probe("explain")).state).toBe("unavailable");
  });
});
