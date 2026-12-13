import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";
import { readDeniedInfo, safeLink } from "@/lib/api/access-ui";
import { DENIED_FAILURE_LINE, DeniedCard, deniedFailure } from "@/components/access/sso/denied";
import { deniedAppOf } from "@/components/access/sso/denied-app";

/** W3-access-ui-35: `/sso/denied?app=<name>` over `GET /api/sso/denied-info` (api/sso-oidc.md). */

const ROOT = path.join(__dirname, "..", "..");
const json = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
afterEach(() => vi.unstubAllGlobals());

describe("W3-access-ui-35: the no-access page", () => {
  it("W3-access-ui-35: an app name holding markup renders as text", () => {
    const html = renderToStaticMarkup(createElement(DeniedCard, { app: '<img src=x onerror="alert(1)">', info: null }));
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("You don&#x27;t have access to &lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
  });

  it("W3-access-ui-35: next, url and redirect_uri are ignored; only app is taken", () => {
    const app = deniedAppOf({ app: "case-desk", next: "https://evil.example.com/", url: "https://evil.example.com/", redirect_uri: "https://evil.example.com/cb" });
    expect(app).toBe("case-desk");
    const html = renderToStaticMarkup(createElement(DeniedCard, { app, info: null }));
    expect(html).not.toContain("evil.example.com");
    expect(deniedAppOf({ app: ["a", "b"] })).toBe("a");
    expect(deniedAppOf({})).toBe("");
  });

  it("W3-access-ui-35: no link unless the answer gives one, and only an http(s) one", async () => {
    expect(renderToStaticMarkup(createElement(DeniedCard, { app: "case-desk", info: null }))).not.toContain("<a ");
    vi.stubGlobal("fetch", json(200, { app: "case-desk", display_name: "Case desk", home_url: "https://case-desk.example.com/", request_access: "Raise a request in the service portal." }));
    const r = await readDeniedInfo("case-desk");
    expect(r.state).toBe("ok");
    const html = renderToStaticMarkup(createElement(DeniedCard, { app: "case-desk", info: r.state === "ok" ? r.data : null }));
    expect(html).toContain('href="https://case-desk.example.com/"');
    expect(html).toContain("You don&#x27;t have access to Case desk");
    expect(html).toContain("Raise a request in the service portal.");
    expect(safeLink("javascript:alert(1)")).toBeNull();
    expect(safeLink("/relative")).toBeNull();
    vi.stubGlobal("fetch", json(200, { app: "case-desk", display_name: null, home_url: "javascript:alert(1)", request_access: null }));
    const bad = await readDeniedInfo("case-desk");
    expect(bad.state === "ok" && bad.data.home_url).toBeNull();
  });

  it("W3-access-ui-35: asks denied-info with the app as a query value, escaped", async () => {
    const f = json(200, { app: "a&b", display_name: null, home_url: null, request_access: null });
    vi.stubGlobal("fetch", f);
    await readDeniedInfo("a&b");
    expect(String((f.mock.calls[0] as unknown as [string])[0])).toMatch(/\/api\/sso\/denied-info\?app=a%26b$/);
  });

  it("W3-access-ui-35: renders when the reads answer 401 or 403 (or 404 for an unknown app): heading, no link", async () => {
    for (const status of [401, 403, 404]) {
      vi.stubGlobal("fetch", json(status, { error: "refused" }));
      const r = await readDeniedInfo("case-desk");
      expect(r.state).not.toBe("ok");
      const html = renderToStaticMarkup(createElement(DeniedCard, { app: "case-desk", info: r.state === "ok" ? r.data : null }));
      expect(html).toContain("You don&#x27;t have access to case-desk");
      expect(html).not.toContain("<a ");
    }
  });

  it("W3-access-ui-V2-06: a read that failed or never reached Saros is said in one line; a refusal adds nothing", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    const down = await readDeniedInfo("case-desk");
    const line = deniedFailure(down);
    expect(line).toBe(DENIED_FAILURE_LINE);
    const html = renderToStaticMarkup(createElement(DeniedCard, { app: "case-desk", info: null, failure: line }));
    expect(html).toContain("data-denied-failure");
    expect(html).toContain("You don&#x27;t have access to case-desk");
    vi.stubGlobal("fetch", json(503, { error: "the database is not reachable" }));
    const r503 = await readDeniedInfo("case-desk");
    expect(deniedFailure(r503)).toBe(DENIED_FAILURE_LINE);
    // W3-access-ui-V3-04: the service's sentence, status and door stay in its answer, not on the page.
    expect(r503.state === "error" && r503.message).toBe("the database is not reachable (503 from GET /api/sso/denied-info)");
    const shown = renderToStaticMarkup(createElement(DeniedCard, { app: "case-desk", info: null, failure: deniedFailure(r503) }));
    expect(shown).not.toMatch(/database|503|\/api\//);
    expect(DENIED_FAILURE_LINE).not.toMatch(/\/api\/|\b\d{3}\b|database|localhost|http/);
    vi.stubGlobal("fetch", json(404, { detail: "Not Found" }));
    expect(deniedFailure(await readDeniedInfo("case-desk"))).toBe("This service does not give the app's details yet.");
    for (const status of [401, 403, 404]) {
      vi.stubGlobal("fetch", json(status, { error: "refused" }));
      expect(deniedFailure(await readDeniedInfo("case-desk"))).toBeNull();
    }
    for (const status of [400, 429]) {
      vi.stubGlobal("fetch", json(status, { error: "too many requests" }));
      expect(deniedFailure(await readDeniedInfo("case-desk"))).toBe(DENIED_FAILURE_LINE);
    }
    // A 200 the console cannot read is said too.
    vi.stubGlobal("fetch", json(200, 42));
    const shape = await readDeniedInfo("case-desk");
    expect(shape.state === "error" && shape.message).toMatch(/shape the console cannot read/);
    expect(deniedFailure(shape)).toBe(DENIED_FAILURE_LINE);
    expect(deniedFailure(null)).toBeNull();
    // A rejected read (not an answer) reaches the same line: the page's catch sets an error read, never nothing.
    const src = readFileSync(path.join(ROOT, "components/access/sso/denied.tsx"), "utf8");
    expect(src).not.toContain("() => undefined");
    expect(src).toMatch(/\(e: unknown\) => live && setRead\(\{ state: "error"/);
    expect(src).toContain("failure={deniedFailure(read)}");
  });

  it("W3-access-ui-35: the page reads no session and no permissioned door (no 403 noise)", () => {
    const src = readFileSync(path.join(ROOT, "components/access/sso/denied.tsx"), "utf8");
    expect(src).not.toMatch(/use-session|useSession|useGate/);
    expect(src.match(/read[A-Z]\w*\(/g)).toEqual(["readDeniedInfo("]);
  });
});
