import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, dispositionName, errorFor, getBlob, getJson, inFlightCount, isAbort, sendJson, sendText, sharedFetch, startNavigation } from "@/lib/api/shell";

/** A fetch stub whose answers the test releases by hand, counting the requests that reach it. */
function stubFetch() {
  const calls: { url: string; init?: RequestInit; release: (status: number, body: unknown) => void; aborted: () => boolean }[] = [];
  const fn = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    return new Promise<Response>((resolve, reject) => {
      signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      calls.push({
        url,
        init,
        aborted: () => Boolean(signal?.aborted),
        release: (status, body) =>
          resolve(new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "content-type": typeof body === "string" ? "text/plain" : "application/json" } })),
      });
    });
  });
  vi.stubGlobal("fetch", fn);
  return { fn, calls };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => startNavigation(`/page-${Math.random()}`));
afterEach(() => vi.unstubAllGlobals());

describe("ApiError", () => {
  it("carries the service's own sentence", () => {
    const e = errorFor("GET", "/api/things?x=1", 409, "Conflict", { error: "the use case is not approved" });
    expect(e.text).toBe("the use case is not approved");
    expect(e.unavailable).toBe(false);
    expect(e.status).toBe(409);
  });

  it("calls 501 and the service's 'no address' 404 unavailable, and any other 404 a real not found", () => {
    expect(errorFor("GET", "/api/detections", 501, "", { error: "not built", phase: 3 }).unavailable).toBe(true);
    const noAddress = errorFor("GET", "/api/inbox/counts", 404, "", { error: "this service has no address GET /api/inbox/counts" });
    expect(noAddress.unavailable).toBe(true);
    expect(noAddress.text).toBe("Not available on this service yet: GET /api/inbox/counts answers 404.");
    const missing = errorFor("GET", "/api/runs/r1", 404, "", { error: "no run r1" });
    expect(missing.unavailable).toBe(false);
    expect(missing.text).toBe("no run r1");
  });

  it("says plainly when the body has no sentence, and never shows an HTML page", () => {
    const saros = new Headers({ "x-request-id": "req-1" });
    expect(errorFor("GET", "/api/x", 502, "Bad Gateway", "<html>proxy</html>", saros).text).toBe("The service did not answer GET /api/x (502 Bad Gateway).");
    expect(errorFor("POST", "/api/x", 503, "", "upstream down", saros).text).toBe("upstream down (503 from POST /api/x)");
  });
});

describe("ApiError fields beyond the sentence", () => {
  it("keeps the service's code, the permission a 403 names, Retry-After seconds and the request id", () => {
    const h = new Headers({ "retry-after": "7", "x-request-id": "req-1" });
    const e = errorFor("POST", "/api/gateway", 429, "", { error: "the gateway is busy", code: "gateway_busy" }, h);
    expect(e.code).toBe("gateway_busy");
    expect(e.retryAfterS).toBe(7);
    expect(e.requestId).toBe("req-1");
    expect(e.text).toBe("the gateway is busy");
    const refused = errorFor("POST", "/api/fleet/hold", 403, "", { error: "this needs the 'run' permission, which your roles do not give", needs: "run" });
    expect(refused.needs).toBe("run");
    expect(refused.text).toBe("this needs the 'run' permission, which your roles do not give");
  });

  it("says which permission a bare 403 names, and never guesses a Retry-After it cannot read", () => {
    expect(errorFor("GET", "/api/iam", 403, "", { needs: "identity" }).text).toBe('You need the "identity" permission for this.');
  });

  it("says an answer without Saros's error shape was refused before reaching Saros", () => {
    const proxy = errorFor("GET", "/api/runs", 403, "Forbidden", "<html>Access denied</html>");
    expect(proxy.intermediary).toBe(true);
    expect(proxy.text).toBe("Refused before reaching Saros (status 403 Forbidden) on GET /api/runs.");
    const lb = errorFor("GET", "/api/detections", 404, "", null);
    expect(lb.intermediary).toBe(true);
    expect(lb.unavailable).toBe(false);
    expect(errorFor("GET", "/api/detections", 501, "", "").unavailable).toBe(false);
    // Saros's own answers: an error sentence, or a request id in the body or header.
    expect(errorFor("GET", "/api/x", 500, "", { error: "the service failed to answer this request; the log has the detail", request_id: "r1" }).intermediary).toBe(false);
    expect(errorFor("GET", "/api/x", 500, "", null, new Headers({ "x-request-id": "r2" })).intermediary).toBe(false);
    expect(errorFor("GET", "/api/x", 500, "", { request_id: "r3" }).requestId).toBe("r3");
    // The base service's session refusal carries only `reason`: still Saros's, and its sentence is shown.
    const session = errorFor("GET", "/api/auth/session", 401, "", { signedIn: false, sso: true, reason: "the assertion has expired" });
    expect(session.intermediary).toBe(false);
    expect(session.text).toBe("the assertion has expired");
    expect(errorFor("GET", "/api/x", 502, "", "upstream connect error").intermediary).toBe(true);
    expect(errorFor("GET", "/api/x", 502, "", {}).intermediary).toBe(true);
    expect(errorFor("GET", "/api/x", 503, "", { error: "busy" }, new Headers({ "retry-after": "Wed, 21 Oct 2026 07:28:00 GMT" })).retryAfterS).toBeUndefined();
  });
});

describe("getJson and the typed client share one request", () => {
  it("treats a relative and an absolute address of the same GET as one", async () => {
    vi.stubGlobal("location", { origin: "http://console.test" });
    const { fn, calls } = stubFetch();
    const a = getJson<{ n: number }>("/api/shared");
    const b = sharedFetch(new Request("http://console.test/api/shared"));
    await tick();
    expect(fn).toHaveBeenCalledTimes(1);
    calls[0]!.release(200, { n: 3 });
    expect(await a).toEqual({ n: 3 });
    expect(await (await b).json()).toEqual({ n: 3 });
  });
});

describe("getJson", () => {
  it("shares one request between identical GETs in flight, each caller with its own copy", async () => {
    const { fn, calls } = stubFetch();
    const a = getJson<{ n: number }>("/api/things");
    const b = getJson<{ n: number }>("/api/things");
    await tick();
    expect(fn).toHaveBeenCalledTimes(1);
    calls[0]!.release(200, { n: 1 });
    const [ra, rb] = await Promise.all([a, b]);
    expect(ra).toEqual({ n: 1 });
    expect(rb).toEqual({ n: 1 });
    expect(ra).not.toBe(rb);
    expect(inFlightCount()).toBe(0);
    // Settled: the next GET asks again.
    const c = getJson("/api/things");
    await tick();
    expect(fn).toHaveBeenCalledTimes(2);
    calls[1]!.release(200, []);
    await c;
  });

  it("does not share different addresses", async () => {
    const { fn, calls } = stubFetch();
    const a = getJson("/api/a");
    const b = getJson("/api/b");
    await tick();
    expect(fn).toHaveBeenCalledTimes(2);
    calls.forEach((c) => c.release(200, {}));
    await Promise.all([a, b]);
  });

  it("lets one caller leave without cancelling the others, and cancels when the last leaves", async () => {
    const { calls } = stubFetch();
    const one = new AbortController();
    const two = new AbortController();
    const a = getJson("/api/slow", { signal: one.signal, scope: "app" });
    const b = getJson("/api/slow", { signal: two.signal, scope: "app" });
    await tick();
    one.abort();
    await expect(a).rejects.toSatisfy(isAbort);
    expect(calls[0]!.aborted()).toBe(false);
    two.abort();
    await expect(b).rejects.toSatisfy(isAbort);
    expect(calls[0]!.aborted()).toBe(true);
    expect(inFlightCount()).toBe(0);
  });

  it("aborts a page's reads when the person moves to another page, and keeps app reads", async () => {
    const { calls } = stubFetch();
    startNavigation("/runs");
    const pageRead = getJson("/api/runs");
    const appRead = getJson("/api/auth/session", { scope: "app" });
    await tick();
    startNavigation("/runs"); // the same page again: nothing happens
    startNavigation("/findings");
    await expect(pageRead).rejects.toSatisfy(isAbort);
    expect(calls[0]!.aborted()).toBe(true);
    expect(calls[1]!.aborted()).toBe(false);
    calls[1]!.release(200, { signedIn: true });
    await expect(appRead).resolves.toEqual({ signedIn: true });
  });

  it("throws an ApiError once, with no retry", async () => {
    const { fn, calls } = stubFetch();
    const p = getJson("/api/broken");
    await tick();
    calls[0]!.release(500, { error: "the service failed to answer this request; the log has the detail" });
    const e = await p.catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect((e as ApiError).text).toBe("the service failed to answer this request; the log has the detail");
    await tick();
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("says when there was no answer at all", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new TypeError("Failed to fetch"))));
    const e = (await getJson("/api/x").catch((x: unknown) => x)) as ApiError;
    expect(e.status).toBe(0);
    expect(e.text).toBe("The service did not answer GET /api/x (Failed to fetch).");
  });
});

describe("sendJson and the typed client's fetch", () => {
  it("never shares writes", async () => {
    const { fn, calls } = stubFetch();
    const a = sendJson("POST", "/api/things", { a: 1 });
    const b = sendJson("POST", "/api/things", { a: 1 });
    await tick();
    expect(fn).toHaveBeenCalledTimes(2);
    expect(calls[0]!.init?.body).toBe('{"a":1}');
    calls.forEach((c) => c.release(201, { ok: true }));
    await Promise.all([a, b]);
  });

  it("shares the typed client's identical GETs, each with a readable response", async () => {
    const { fn, calls } = stubFetch();
    const a = sharedFetch(new Request("http://console.test/api/runs"));
    const b = sharedFetch(new Request("http://console.test/api/runs"));
    await tick();
    expect(fn).toHaveBeenCalledTimes(1);
    calls[0]!.release(200, { runs: [] });
    const [ra, rb] = await Promise.all([a, b]);
    expect(await ra.json()).toEqual({ runs: [] });
    expect(await rb.json()).toEqual({ runs: [] });
  });
});

describe("the paths CONTRACTS.md section 2.13 names", () => {
  it("are the shell's one implementation", async () => {
    const http = await import("@/lib/api/http");
    const shell = await import("@/lib/api/shell");
    expect(http.getJson).toBe(shell.getJson);
    expect(http.ApiError).toBe(shell.ApiError);
    const client = await import("@/lib/api/client");
    expect(client.getJson).toBe(http.getJson);
    expect(client.ApiError).toBe(http.ApiError);
    expect((await import("@/lib/data/resource")).useResource).toBe((await import("@/components/shell/resource")).useResource);
    expect((await import("@/lib/data/mutation")).useMutation).toBe((await import("@/components/shell/mutation")).useMutation);
    expect((await import("@/lib/nav")).AREAS).toBe((await import("@/components/shell/nav")).AREAS);
  });
});

describe("one rule for 'not available' (W-shell-25, console-ia section 4)", () => {
  const saros = () => new Headers({ "x-request-id": "req-9" });
  const table: [string, number, unknown, Headers | undefined, "unavailable" | "error" | "intermediary"][] = [
    ["501", 501, { error: "not built yet", phase: 3 }, saros(), "unavailable"],
    ["404 'no address'", 404, { error: "this service has no address GET /api/queue" }, saros(), "unavailable"],
    ["bare FastAPI 404", 404, { detail: "Not Found" }, undefined, "unavailable"],
    ["404 with a Saros sentence", 404, { error: "no run r1" }, saros(), "error"],
    ["405 'does not take'", 405, { error: "/api/approvals/requests does not take GET" }, saros(), "unavailable"],
    ["bare FastAPI 405", 405, { detail: "Method Not Allowed" }, undefined, "unavailable"],
    ["405 with another sentence", 405, { error: "this change cannot be made by a GET" }, saros(), "error"],
    ["bare 405, no body, no request id", 405, null, undefined, "intermediary"],
    ["HTML 404 without a request id", 404, "<!doctype html><title>404</title>", undefined, "intermediary"],
  ];
  for (const [name, status, body, headers, want] of table) {
    it(`${name} reads as ${want}`, () => {
      const e = errorFor("GET", "/api/x", status, "", body, headers);
      expect({ unavailable: e.unavailable, intermediary: e.intermediary }).toEqual({ unavailable: want === "unavailable", intermediary: want === "intermediary" });
      if (want === "unavailable") expect(e.text).toBe(`Not available on this service yet: GET /api/x answers ${status}.`);
      if (want === "intermediary") expect(e.text).toMatch(/^Refused before reaching Saros \(status \d+\) on GET \/api\/x\.$/);
    });
  }
});

describe("text and blob variants (W-shell-24)", () => {
  it("sendText posts the content type and body unchanged, never shared, and maps a failure through errorFor", async () => {
    const seen: { url: string; init?: RequestInit }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      seen.push({ url, init });
      return seen.length === 1
        ? new Response(JSON.stringify({ imported: 2 }), { status: 200, headers: { "content-type": "application/json" } })
        : new Response(JSON.stringify({ error: "line 3: no such role" }), { status: 400, headers: { "content-type": "application/json", "x-request-id": "r" } });
    }));
    const csv = "email,role\na@b.test,auditor\n";
    expect(await sendText("POST", "/api/iam/import", csv, "text/csv")).toEqual({ imported: 2 });
    expect(seen[0].init).toMatchObject({ method: "POST", body: csv, cache: "no-store", credentials: "include", headers: { "content-type": "text/csv" } });
    const e = await sendText("POST", "/api/iam/import", csv, "text/csv").catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect((e as ApiError).text).toBe("line 3: no such role");
    expect((e as ApiError).status).toBe(400);
  });

  it("getBlob returns the bytes with the server's type and the Content-Disposition file name", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("PK\u0003\u0004zip", { status: 200, headers: { "content-type": "application/zip", "content-disposition": 'attachment; filename="evidence-r1.zip"' } })));
    const d = await getBlob("/api/evidence/r1.zip");
    expect(d.type).toBe("application/zip");
    expect(d.filename).toBe("evidence-r1.zip");
    expect(await d.blob.text()).toBe("PK\u0003\u0004zip");
    expect(dispositionName("attachment; filename*=UTF-8''registers%20export.csv")).toBe("registers export.csv");
    expect(dispositionName("inline")).toBeNull();
  });

  it("a JSON error body on a download still yields ApiError with the service's sentence", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "you need the 'audit' permission", needs: "audit" }), { status: 403, headers: { "content-type": "application/json" } })));
    const e = await getBlob("/api/evidence/r1.zip").catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect((e as ApiError).text).toBe("you need the 'audit' permission");
    expect((e as ApiError).needs).toBe("audit");
  });

  it("both are no-store, and abort: a download bound to the page ends when the person moves on", async () => {
    const { calls } = stubFetch();
    const pending = getBlob("/api/evidence/big.zip");
    await tick();
    expect(calls[0].init).toMatchObject({ cache: "no-store", credentials: "include" });
    startNavigation(`/elsewhere-${Math.random()}`);
    const e = await pending.catch((x: unknown) => x);
    expect(isAbort(e)).toBe(true);
    const ctl = new AbortController();
    const sent = sendText("POST", "/api/import", "x", "text/plain", { signal: ctl.signal });
    await tick();
    ctl.abort();
    expect(isAbort(await sent.catch((x: unknown) => x))).toBe(true);
  });
});
