import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { NextRequest } from "next/server";
import { proxy, BODY_LIMIT_MARGIN, MAX_BODY_BYTES } from "@/proxy";

/**
 * Wave 3, the console's seam to the service (proxy.ts, lib/forward.ts).
 *
 * W3-shell-01: every whole, legitimate request body is forwarded intact, whatever framing reaches proxy.ts, and a body
 * longer than the console forwards is refused loudly and never reaches the service looking whole. The shapes are the
 * ones Next was seen to hand proxy.ts under `next dev` and `next start` (reports/w3-shell.md, "What Next hands
 * proxy.ts"): a browser fetch, a POST with no body, Playwright's request API and a form post each arrive with a
 * Content-Length when sent straight to the console, and chunked with no length once a hop in front re-sends them (the
 * IAP stand-in, a front proxy, an HTTP/2 hop).
 * W3-shell-02: applications' own pages may post to the single sign-on doors from their origin; nothing else may.
 * W3-shell-35: an encoded answer with an empty body is the empty answer, not a 502.
 */

const ROOT = join(__dirname, "..");
const MIB = 1024 * 1024;
const saved = { PUBLIC_ORIGIN: process.env.PUBLIC_ORIGIN, BACKEND_ORIGIN: process.env.BACKEND_ORIGIN };
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

/** What the stand-in service saw of one request: its framing, how many body bytes, and whether the body ended whole. */
type Seen = { method: string; path: string; length: string | null; chunked: boolean; contentType: string | null; bytes: number; complete: boolean; body: string };

let seen: Seen[] = [];
let service: { origin: string; server: Server };

/** A stand-in service that records every request and answers by path (redirects, encodings, SSO pages). */
beforeAll(async () => {
  const server = createServer((req, res) => {
    const path = (req.url ?? "").split("?")[0];
    const rec: Seen = { method: req.method ?? "", path, length: req.headers["content-length"] ?? null, chunked: /chunked/i.test(String(req.headers["transfer-encoding"] ?? "")), contentType: req.headers["content-type"] ?? null, bytes: 0, complete: false, body: "" };
    seen.push(rec);
    const kept: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      rec.bytes += c.length;
      if (rec.bytes <= 4096) kept.push(c);
    });
    req.on("end", () => {
      rec.complete = true;
      rec.body = Buffer.concat(kept).toString("utf8");
      answer(path, req.method ?? "GET", rec, res);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  service = { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server };
});
afterAll(() => service.server.close());

const SAML_PAGE = '<!doctype html><form method="post" action="https://sp.example.test/acs"><input type="hidden" name="SAMLResponse" value="PHNhbWw+"></form><script>document.forms[0].submit()</script>';
const SSO_HEADERS = { "content-security-policy": "frame-ancestors 'none'", "cache-control": "no-store", "referrer-policy": "no-referrer" };

function answer(path: string, method: string, rec: Seen, res: import("node:http").ServerResponse): void {
  if (path === "/api/sso/authorize") {
    res.writeHead(302, { location: "https://app.example.test/callback?code=c1&state=s1", ...SSO_HEADERS, "content-length": "0" });
    return void res.end();
  }
  if (path === "/api/sso/authorize-no-session") {
    res.writeHead(302, { location: "/api/auth/login?next=%2Fapi%2Fsso%2Fauthorize%3Fclient_id%3Dapp%26state%3Ds1", ...SSO_HEADERS, "content-length": "0" });
    return void res.end();
  }
  if (path === "/api/sso/saml/sast" && method === "POST") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", ...SSO_HEADERS });
    return void res.end(SAML_PAGE);
  }
  if (path === "/api/gzip-empty") {
    res.writeHead(200, { "content-type": "application/json", "content-encoding": "gzip", "content-length": "0" });
    return void res.end();
  }
  if (path === "/api/gzip-empty-chunked") {
    res.writeHead(200, { "content-type": "application/json", "content-encoding": "gzip" });
    return void res.end();
  }
  if (path === "/api/gzip-corrupt") {
    res.writeHead(200, { "content-type": "application/json", "content-encoding": "gzip" });
    return void res.end("plain text, not gzip");
  }
  if (path === "/api/gzip-whole") {
    const z = gzipSync(JSON.stringify({ ok: true }));
    res.writeHead(200, { "content-type": "application/json", "content-encoding": "gzip", "content-length": String(z.length) });
    return void res.end(z);
  }
  if (path === "/api/gzip-204") {
    res.writeHead(204, { "content-encoding": "gzip" });
    return void res.end();
  }
  if (path === "/api/gzip-304") {
    res.writeHead(304, { "content-encoding": "gzip", etag: '"e1"' });
    return void res.end();
  }
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ bytes: rec.bytes }));
}

/** A request as Next hands it to proxy.ts: `length` true gives it a Content-Length (sent straight), false chunked (re-sent by a hop). */
function shaped(path: string, opts: { method?: string; origin?: string | null; contentType?: string; body?: Uint8Array | null; chunks?: () => AsyncGenerator<Uint8Array>; length: boolean }): NextRequest {
  const headers: Record<string, string> = {};
  const origin = opts.origin === undefined ? process.env.PUBLIC_ORIGIN! : opts.origin;
  if (origin !== null) headers.origin = origin;
  if (opts.contentType) headers["content-type"] = opts.contentType;
  let body: ReadableStream<Uint8Array> | Uint8Array | null = null;
  if (opts.chunks) {
    const it = opts.chunks();
    body = new ReadableStream<Uint8Array>({ async pull(c) { const n = await it.next(); if (n.done) c.close(); else c.enqueue(n.value); } });
  } else if (opts.body) {
    body = opts.length ? opts.body : new ReadableStream<Uint8Array>({ start: (c) => (c.enqueue(opts.body!), c.close()) });
  }
  if (opts.length) headers["content-length"] = String(opts.body?.byteLength ?? 0);
  else headers["transfer-encoding"] = "chunked";
  return new NextRequest(`http://console.internal:3201${path}`, { method: opts.method ?? "POST", headers, body, duplex: "half" } as ConstructorParameters<typeof NextRequest>[1]);
}

const text = (s: string) => new TextEncoder().encode(s);
async function* mebibytes(n: number): AsyncGenerator<Uint8Array> {
  for (let i = 0; i < n; i++) yield new Uint8Array(MIB).fill(i % 251);
}
async function* exactly(total: number): AsyncGenerator<Uint8Array> {
  for (let left = total; left > 0; left -= Math.min(left, MIB)) yield new Uint8Array(Math.min(left, MIB));
}
/** Waits until the stand-in has seen `n` requests settle (ended, or torn down). */
async function settled(n: number): Promise<void> {
  for (let i = 0; i < 200 && seen.length < n; i++) await new Promise((r) => setTimeout(r, 10));
  await new Promise((r) => setTimeout(r, 100));
}
const errorOf = async (r: Response) => ((await r.json()) as { error: string }).error;

describe("W3-shell-01: whole bodies reach the service intact, in every framing Next hands the proxy", () => {
  const SHAPES = [
    { name: "browser fetch with a JSON body", contentType: "application/json", body: text(JSON.stringify({ note: "acknowledged" })) },
    { name: "Playwright's request API (JSON)", contentType: "application/json", body: text(JSON.stringify({ decision: "approve", reason: "fine" })) },
    { name: "a form-urlencoded POST (the SAML POST binding's shape)", contentType: "application/x-www-form-urlencoded", body: text("SAMLRequest=abc&RelayState=r") },
  ];
  for (const shape of SHAPES) {
    for (const length of [true, false]) {
      it(`${shape.name}, ${length ? "with its Content-Length (straight to the console)" : "chunked (re-sent by a hop in front)"}`, async () => {
        process.env.BACKEND_ORIGIN = service.origin;
        seen = [];
        const r = await proxy(shaped("/api/approvals/g1", { contentType: shape.contentType, body: shape.body, length }));
        expect(r.status).toBe(200);
        expect(await r.json()).toEqual({ bytes: shape.body.byteLength });
        expect(seen).toHaveLength(1);
        expect(seen[0]).toMatchObject({ method: "POST", bytes: shape.body.byteLength, complete: true, contentType: shape.contentType, body: new TextDecoder().decode(shape.body) });
      });
    }
  }

  it("a POST with no body, with Content-Length 0 and chunked with nothing in it, is forwarded as an empty write", async () => {
    process.env.BACKEND_ORIGIN = service.origin;
    for (const req of [shaped("/api/runs/r1/kill", { length: true }), shaped("/api/runs/r1/kill", { length: false, chunks: async function* () {} })]) {
      seen = [];
      const r = await proxy(req);
      expect(r.status).toBe(200);
      expect(seen).toEqual([expect.objectContaining({ method: "POST", path: "/api/runs/r1/kill", bytes: 0, complete: true })]);
    }
  });

  it("12 MB with its length and 12 MB chunked both arrive whole (12,582,912 bytes)", async () => {
    process.env.BACKEND_ORIGIN = service.origin;
    const whole = new Uint8Array(12 * MIB).fill(7);
    for (const req of [shaped("/api/datasets/d1/versions", { contentType: "application/octet-stream", body: whole, length: true }), shaped("/api/datasets/d1/versions", { contentType: "application/octet-stream", chunks: () => mebibytes(12), length: false })]) {
      seen = [];
      const r = await proxy(req);
      expect(r.status).toBe(200);
      expect(await r.json()).toEqual({ bytes: 12 * MIB });
      expect(seen[0]).toMatchObject({ bytes: 12 * MIB, complete: true });
    }
  });

  it("exactly the limit, chunked, is forwarded whole", async () => {
    process.env.BACKEND_ORIGIN = service.origin;
    seen = [];
    const r = await proxy(shaped("/api/datasets/d1/versions", { contentType: "application/octet-stream", chunks: () => exactly(MAX_BODY_BYTES), length: false }));
    expect(r.status).toBe(200);
    expect(seen[0]).toMatchObject({ bytes: MAX_BODY_BYTES, complete: true });
  }, 30_000);

  it("a chunked body past the limit is answered 413 with the sentence, and the service never reads it as a whole request", async () => {
    process.env.BACKEND_ORIGIN = service.origin;
    seen = [];
    const r = await proxy(shaped("/api/datasets/d1/versions", { contentType: "application/octet-stream", chunks: () => mebibytes(101), length: false }));
    expect(r.status).toBe(413);
    expect(await errorOf(r)).toBe("the request body is larger than this console forwards (100 MB)");
    await settled(1);
    // The stand-in may have started reading before the limit was passed; what matters is that the request never ended whole.
    expect(seen.filter((s) => s.complete)).toEqual([]);
  }, 30_000);

  it("a declared length past the limit is refused 413 before anything is sent", async () => {
    process.env.BACKEND_ORIGIN = service.origin;
    seen = [];
    const req = new NextRequest("http://console.internal:3201/api/datasets/d1/versions", { method: "POST", headers: { origin: process.env.PUBLIC_ORIGIN!, "content-length": String(MAX_BODY_BYTES + 1) } });
    const r = await proxy(req);
    expect(r.status).toBe(413);
    expect(await errorOf(r)).toBe("the request body is larger than this console forwards (100 MB)");
    await settled(0);
    expect(seen).toEqual([]);
  });

  it("Next's own cut sits more than one chunk above the limit, so a body Next cut shows the proxy more than the limit", () => {
    const config = readFileSync(join(ROOT, "next.config.ts"), "utf8");
    const m = config.match(/proxyClientMaxBodySize: "(\d+)mb"/);
    expect(m).not.toBeNull();
    // Next's bytes parser reads "mb" as 1024 * 1024 (node_modules/next/dist/compiled/bytes).
    expect(Number(m![1]) * MIB).toBeGreaterThanOrEqual(MAX_BODY_BYTES + BODY_LIMIT_MARGIN);
    // One chunk of a request body is at most 64 KB; the margin is sixteen of them.
    expect(BODY_LIMIT_MARGIN).toBeGreaterThanOrEqual(16 * 64 * 1024);
  });
});

describe("W3-shell-02: applications post to the single sign-on doors from their own origin; nothing else may", () => {
  const FORM = text("SAMLRequest=PHNhbWxwOkF1dGhuUmVxdWVzdD4%3D&RelayState=r1");
  for (const origin of ["https://sp.example.test", "null"]) {
    for (const path of ["/api/sso/saml/sast", "/api/sso/saml/sast/slo", "/api/sso/logout"]) {
      it(`a POST from Origin ${origin} to ${path} is forwarded with its form body`, async () => {
        process.env.BACKEND_ORIGIN = service.origin;
        seen = [];
        const r = await proxy(shaped(path, { origin, contentType: "application/x-www-form-urlencoded", body: FORM, length: false }));
        expect(r.status).toBe(200);
        expect(seen).toEqual([expect.objectContaining({ method: "POST", path, bytes: FORM.byteLength, complete: true })]);
      });
    }
  }

  for (const [method, path] of [
    ["POST", "/api/sso/saml/sast/slo/confirm"],
    ["POST", "/api/sso/clients"],
    ["POST", "/api/sso/clients/c1/secret"],
    ["POST", "/api/authz/apps/sast/saml-sp"],
    ["POST", "/api/approvals/g1"],
    ["PUT", "/api/sso/logout"],
    ["DELETE", "/api/sso/saml/sast"],
    ["POST", "/api/sso/saml/sast/x/slo"],
    // W3-shell-V1-03: an encoded slash or backslash in {app} would reach .../slo/confirm once the service decodes the path.
    ["POST", "/api/sso/saml/a%2Fslo%2Fconfirm"],
    ["POST", "/api/sso/saml/a%2fslo%2fconfirm"],
    ["POST", "/api/sso/saml/a%2Fslo%2Fconfirm/slo"],
    ["POST", "/api/sso/saml/a%5Cslo"],
    ["POST", "/api/sso/saml/a%5cslo"],
    ["POST", "/api/sso/saml/a%252Fslo%252Fconfirm"],
    ["POST", "/api/sso/saml/x%2F..%2F..%2Fapprovals%2Fg1"],
    ["POST", "/api/sso/saml/SAST"],
  ] as const) {
    it(`a ${method} from another origin to ${path} is still refused 403 and never sent`, async () => {
      process.env.BACKEND_ORIGIN = service.origin;
      seen = [];
      const r = await proxy(shaped(path, { method, origin: "https://sp.example.test", contentType: "application/x-www-form-urlencoded", body: FORM, length: true }));
      expect(r.status).toBe(403);
      expect(await errorOf(r)).toMatch(/^cross-origin writes are refused/);
      await settled(0);
      expect(seen).toEqual([]);
    });
  }

  it("authorize's 302 to the application's redirect_uri passes unchanged, with the SSO security headers", async () => {
    process.env.BACKEND_ORIGIN = service.origin;
    const r = await proxy(shaped("/api/sso/authorize?client_id=app&state=s1", { method: "GET", length: true }));
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toBe("https://app.example.test/callback?code=c1&state=s1");
    for (const [k, v] of Object.entries(SSO_HEADERS)) expect(r.headers.get(k)).toBe(v);
  });

  it("with no session, the way back to authorize (/api/auth/login?next=<authorize>) keeps its next exactly, on the console's origin", async () => {
    process.env.BACKEND_ORIGIN = service.origin;
    process.env.PUBLIC_ORIGIN = "https://console.one.test";
    const r = await proxy(shaped("/api/sso/authorize-no-session", { method: "GET", length: true }));
    expect(r.status).toBe(302);
    const to = new URL(r.headers.get("location")!);
    expect(to.origin).toBe("https://console.one.test");
    expect(to.pathname).toBe("/api/auth/login");
    expect(to.searchParams.get("next")).toBe("/api/sso/authorize?client_id=app&state=s1");
  });

  it("the auto-submitting SAML Response page passes unchanged, with the SSO security headers", async () => {
    process.env.BACKEND_ORIGIN = service.origin;
    const r = await proxy(shaped("/api/sso/saml/sast", { origin: "https://sp.example.test", contentType: "application/x-www-form-urlencoded", body: FORM, length: true }));
    expect(r.status).toBe(200);
    expect(await r.text()).toBe(SAML_PAGE);
    for (const [k, v] of Object.entries(SSO_HEADERS)) expect(r.headers.get(k)).toBe(v);
  });

  // W3-shell-V1-01: a confirmation form the service serves on the console's origin posts back to it. Under
  // `Referrer-Policy: no-referrer` the browser sends `Origin: null` on that POST, which is refused like any foreign origin;
  // the pages must keep their Origin (`same-origin`), never the proxy let "null" through.
  for (const path of ["/api/sso/logout/confirm", "/api/sso/saml/sast/slo/confirm"]) {
    it(`a confirmation posted to ${path} from the console's own origin is forwarded; from Origin null it is refused`, async () => {
      process.env.BACKEND_ORIGIN = service.origin;
      seen = [];
      const ok = await proxy(shaped(path, { contentType: "application/x-www-form-urlencoded", body: text("token=t1"), length: true }));
      expect(ok.status).toBe(200);
      expect(seen).toEqual([expect.objectContaining({ method: "POST", path, complete: true })]);
      seen = [];
      const refused = await proxy(shaped(path, { origin: "null", contentType: "application/x-www-form-urlencoded", body: text("token=t1"), length: true }));
      expect(refused.status).toBe(403);
      await settled(0);
      expect(seen).toEqual([]);
    });
  }

  // W3-shell-V2-03, sso-oidc's request P7 ("exempt these paths from the console sign-in redirect"): the console has no
  // sign-in redirect to exempt them from. Every /api request goes to the service as sent, with no session and no identity
  // header added or required here; the service answers sign-in itself. P7 is therefore met as written, and is not an
  // exemption from the Origin check on writes (the confirmation stays same-origin, above).
  for (const path of ["/api/sso/authorize?client_id=app&state=s1", "/api/sso/logout?id_token_hint=h1", "/api/sso/logout/confirm", "/api/sso/denied-info?app=sast"]) {
    it(`a GET to ${path} with no session is sent to the service once and answered as the service answers`, async () => {
      process.env.BACKEND_ORIGIN = service.origin;
      seen = [];
      const r = await proxy(shaped(path, { method: "GET", origin: null, length: true }));
      await settled(1);
      expect(seen).toEqual([expect.objectContaining({ method: "GET", path: path.split("?")[0] })]);
      const location = r.headers.get("location");
      if (location) expect(location).not.toMatch(/\/login|\/api\/auth\//);
      expect(r.status).toBe(path.startsWith("/api/sso/authorize") ? 302 : 200);
    });
  }

  it("the console's own /sso pages are sent no-store and keep their Origin on a form's post (same-origin), besides the frame rule every page carries", async () => {
    const mod = (await import("@/next.config")).default as { headers: () => Promise<{ source: string; headers: { key: string; value: string }[] }[]> };
    const rules = await mod.headers();
    const sso = rules.filter((r) => new RegExp(`^${r.source.replace(/:path\*/, ".*")}$`).test("/sso/denied"));
    const merged = Object.fromEntries(sso.flatMap((r) => r.headers.map((h) => [h.key, h.value])));
    expect(merged["Content-Security-Policy"]).toMatch(/frame-ancestors 'none'/);
    expect(merged["Cache-Control"]).toBe("no-store");
    expect(merged["Referrer-Policy"]).toBe("same-origin");
  });
});

describe("W3-shell-35: an encoded answer with an empty body is the empty answer", () => {
  it("a 200 labelled gzip with Content-Length 0 arrives as an empty 200, without the label", async () => {
    process.env.BACKEND_ORIGIN = service.origin;
    const r = await proxy(shaped("/api/gzip-empty", { method: "GET", length: true }));
    expect(r.status).toBe(200);
    expect(r.headers.get("content-encoding")).toBeNull();
    expect(await r.text()).toBe("");
  });

  it("a chunked 200 labelled gzip that ends before its first byte arrives as an empty 200", async () => {
    process.env.BACKEND_ORIGIN = service.origin;
    const r = await proxy(shaped("/api/gzip-empty-chunked", { method: "GET", length: true }));
    expect(r.status).toBe(200);
    expect(await r.text()).toBe("");
  });

  it("a non-empty body that is not gzip is still a 502 with the sentence; a whole gzip body still decodes", async () => {
    process.env.BACKEND_ORIGIN = service.origin;
    const bad = await proxy(shaped("/api/gzip-corrupt", { method: "GET", length: true }));
    expect(bad.status).toBe(502);
    expect(await errorOf(bad)).toMatch(/labelled its answer gzip, but the body could not be decoded \(Z_DATA_ERROR\)/);
    const good = await proxy(shaped("/api/gzip-whole", { method: "GET", length: true }));
    expect(await good.json()).toEqual({ ok: true });
  });

  it("HEAD, 204 and 304 are unchanged: no body, status as sent", async () => {
    process.env.BACKEND_ORIGIN = service.origin;
    const head = await proxy(shaped("/api/gzip-whole", { method: "HEAD", length: true }));
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
    const none = await proxy(shaped("/api/gzip-204", { method: "GET", length: true }));
    expect(none.status).toBe(204);
    const same = await proxy(shaped("/api/gzip-304", { method: "GET", length: true }));
    expect(same.status).toBe(304);
    expect(same.headers.get("etag")).toBe('"e1"');
  });
});
