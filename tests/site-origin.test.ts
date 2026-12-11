import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer, type Server } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { gzipSync, brotliCompressSync } from "node:zlib";
import { proxy, BACKEND_NOT_SET, MAX_BODY_BYTES } from "@/proxy";
import { ORIGIN_NOT_SET, publicOrigin } from "@/lib/site";

/**
 * W2-12 (contracts/16 section 10): the console's two origins are read at run time, on every request, so one image
 * serves every deployment; a missing one fails with a sentence naming the setting; a private certificate authority on
 * the backend origin is trusted through NODE_EXTRA_CA_CERTS, never by turning verification off.
 * Worklist items W-shell-01, -02, -03, -04.
 */

const ROOT = join(__dirname, "..");
const saved = { PUBLIC_ORIGIN: process.env.PUBLIC_ORIGIN, BACKEND_ORIGIN: process.env.BACKEND_ORIGIN };
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

/** A stand-in service that answers every request with its own name, the path, the method and the body it got. */
function standIn(name: string): Promise<{ origin: string; server: Server }> {
  const server = createHttpServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      res.setHeader("x-request-id", `req-${name}`);
      res.appendHeader("set-cookie", ["a=1; Path=/", "b=2; Path=/"]);
      res.end(JSON.stringify({ name, path: req.url, method: req.method, body, assertion: req.headers["x-goog-iap-jwt-assertion"] ?? null, host: req.headers["x-forwarded-host"] ?? null }));
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server })));
}

const page = (path: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) =>
  new NextRequest(`http://console.internal:3201${path}`, { method: init.method ?? "GET", headers: init.headers, body: init.body });

let one: { origin: string; server: Server };
let two: { origin: string; server: Server };
beforeAll(async () => {
  one = await standIn("one");
  two = await standIn("two");
});
afterAll(() => {
  one.server.close();
  two.server.close();
});

describe("PUBLIC_ORIGIN at run time (W-shell-01)", () => {
  it("is read on every call: two values give two origins", () => {
    process.env.PUBLIC_ORIGIN = "https://saros.sandbox.test/";
    expect(publicOrigin()).toBe("https://saros.sandbox.test");
    process.env.PUBLIC_ORIGIN = "https://saros.abb.test";
    expect(publicOrigin()).toBe("https://saros.abb.test");
  });

  it("unset: publicOrigin throws the sentence, and every page and address answers 503 naming PUBLIC_ORIGIN", async () => {
    delete process.env.PUBLIC_ORIGIN;
    process.env.BACKEND_ORIGIN = one.origin;
    expect(() => publicOrigin()).toThrow(ORIGIN_NOT_SET);
    const pageAnswer = await proxy(page("/overview"));
    expect(pageAnswer.status).toBe(503);
    expect(await pageAnswer.text()).toContain("PUBLIC_ORIGIN is not set");
    const apiAnswer = await proxy(page("/api/workloads"));
    expect(apiAnswer.status).toBe(503);
    expect(((await apiAnswer.json()) as { error: string }).error).toContain("PUBLIC_ORIGIN is not set");
  });

  it("accepts a write whose Origin is the run-time origin and refuses one from the other deployment's origin", async () => {
    process.env.BACKEND_ORIGIN = one.origin;
    process.env.PUBLIC_ORIGIN = "https://saros.sandbox.test";
    const ok = await proxy(page("/api/things", { method: "POST", headers: { origin: "https://saros.sandbox.test" }, body: "{}" }));
    expect(ok.status).toBe(200);
    const other = await proxy(page("/api/things", { method: "POST", headers: { origin: "https://saros.abb.test" }, body: "{}" }));
    expect(other.status).toBe(403);
    process.env.PUBLIC_ORIGIN = "https://saros.abb.test";
    expect((await proxy(page("/api/things", { method: "POST", headers: { origin: "https://saros.abb.test" }, body: "{}" }))).status).toBe(200);
    expect((await proxy(page("/api/things", { method: "POST", headers: { origin: "https://saros.sandbox.test" }, body: "{}" }))).status).toBe(403);
  });

  it("never takes the request's own host for the console's origin", async () => {
    process.env.BACKEND_ORIGIN = one.origin;
    process.env.PUBLIC_ORIGIN = "https://saros.abb.test";
    const derived = await proxy(page("/api/things", { method: "POST", headers: { origin: "https://evil.test", host: "evil.test", "x-forwarded-host": "evil.test" }, body: "{}" }));
    expect(derived.status).toBe(403);
    expect(((await derived.json()) as { error: string }).error).toContain("PUBLIC_ORIGIN");
  });

  it("no NEXT_PUBLIC_ origin and no default host (an example.com fallback) anywhere in the console's code", () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx|mjs|js)$/.test(name)) files.push(p);
      }
    };
    for (const d of ["app", "components", "lib"]) walk(join(ROOT, d));
    files.push(join(ROOT, "proxy.ts"), join(ROOT, "next.config.ts"));
    // A default host is a fallback to a literal address (`?? "https://…example.com"`); placeholders in inputs are not.
    const offenders = files.filter((f) => /NEXT_PUBLIC_\w*ORIGIN|(\?\?|\|\|)\s*["'`]https?:\/\/[^"'`]*example\.com/.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });
});

describe("BACKEND_ORIGIN at run time (W-shell-02)", () => {
  it("a value changed between two requests is honoured, headers and body forwarded as they came", async () => {
    process.env.BACKEND_ORIGIN = one.origin;
    const first = await proxy(page("/api/x?y=1", { headers: { "x-goog-iap-jwt-assertion": "signed", host: "console.internal:3201" } }));
    expect(await first.json()).toMatchObject({ name: "one", path: "/api/x?y=1", assertion: "signed", host: "console.internal:3201" });
    process.env.BACKEND_ORIGIN = `${two.origin}/`;
    const second = await proxy(page("/api/x", { method: "POST", headers: { origin: process.env.PUBLIC_ORIGIN! }, body: '{"a":1}' }));
    expect(second.headers.get("x-request-id")).toBe("req-two");
    expect(second.headers.getSetCookie()).toEqual(["a=1; Path=/", "b=2; Path=/"]);
    expect(await second.json()).toMatchObject({ name: "two", method: "POST", body: '{"a":1}' });
  });

  it("unset: 503 BACKEND_ORIGIN is not set, on a page and on an address", async () => {
    delete process.env.BACKEND_ORIGIN;
    const a = await proxy(page("/api/x"));
    expect(a.status).toBe(503);
    expect(((await a.json()) as { error: string }).error).toBe(BACKEND_NOT_SET);
    expect(BACKEND_NOT_SET).toMatch(/^BACKEND_ORIGIN is not set/);
    expect(await (await proxy(page("/overview"))).text()).toBe(BACKEND_NOT_SET);
  });

  it("a service that does not answer: 502 with a sentence that says where to look, never 'Internal Server Error'", async () => {
    const closed = await standIn("closed");
    const origin = closed.origin;
    await new Promise((r) => closed.server.close(r));
    process.env.BACKEND_ORIGIN = origin;
    const r = await proxy(page("/api/x"));
    expect(r.status).toBe(502);
    const said = ((await r.json()) as { error: string }).error;
    expect(said).toMatch(/^The service at BACKEND_ORIGIN did not answer \(ECONNREFUSED\)/);
    expect(said).not.toContain("127.0.0.1");
  });

  it("pages pass through to Next; only /api and the agent card are forwarded", async () => {
    process.env.BACKEND_ORIGIN = one.origin;
    const r = await proxy(page("/overview"));
    expect(r.headers.get("x-middleware-next")).toBe("1");
    expect(await (await proxy(page("/.well-known/agent.json"))).json()).toMatchObject({ name: "one", path: "/.well-known/agent.json" });
  });
});

describe("what the browser gets back through the forwarder (verify-1 D1, D2, D7)", () => {
  /** A stand-in that redirects, compresses, or names an encoding nobody decodes, by path; it records the Accept-Encoding it was sent. */
  let seen: string[] = [];
  let odd: { origin: string; server: Server };
  beforeAll(async () => {
    const server = createHttpServer((req, res) => {
      seen.push(String(req.headers["accept-encoding"] ?? ""));
      const body = JSON.stringify({ hello: "world".repeat(50) });
      const path = (req.url ?? "").split("?")[0];
      if (path === "/api/auth/callback") {
        res.writeHead(302, { location: "/overview?tab=x", "set-cookie": ["saros_session=s1; Path=/; HttpOnly", "saros_state=; Path=/; Max-Age=0"], "content-length": "0" });
        res.end();
      } else if (path === "/api/away") {
        res.writeHead(302, { location: "https://login.example.test/authorize?x=1", "content-length": "0" });
        res.end();
      } else if (path === "/api/gzip") {
        const z = gzipSync(body);
        res.writeHead(200, { "content-type": "application/json", "content-encoding": "gzip", "content-length": String(z.length) });
        res.end(z);
      } else if (path === "/api/br") {
        res.writeHead(200, { "content-type": "application/json", "content-encoding": "br" });
        res.end(brotliCompressSync(body));
      } else if (path === "/api/not-gzip") {
        res.writeHead(200, { "content-type": "application/json", "content-encoding": "gzip" });
        res.end("this body is plain text, not gzip");
      } else if (path === "/api/zstd") {
        res.writeHead(200, { "content-type": "application/json", "content-encoding": "zstd" });
        res.end("not really zstd");
      } else {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(body);
      }
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    odd = { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server };
  });
  afterAll(() => odd.server.close());

  it("a relative redirect (every sign-in redirect) is made absolute on PUBLIC_ORIGIN, both cookies kept, so Next passes it on instead of answering 500", async () => {
    process.env.BACKEND_ORIGIN = odd.origin;
    process.env.PUBLIC_ORIGIN = "https://console.one.test";
    const r = await proxy(page("/api/auth/callback?code=c&state=s"));
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toBe("https://console.one.test/overview?tab=x");
    expect(r.headers.getSetCookie()).toEqual(["saros_session=s1; Path=/; HttpOnly", "saros_state=; Path=/; Max-Age=0"]);
    // Next's proxy adapter parses the Location with no base (node_modules/next/dist/server/web/adapter.js, NextURL);
    // a relative one throws "Invalid URL" there. The absolute one parses.
    expect(() => new URL(r.headers.get("location")!)).not.toThrow();
  });

  it("an absolute redirect (to the identity provider) goes on as it came", async () => {
    process.env.BACKEND_ORIGIN = odd.origin;
    const r = await proxy(page("/api/away"));
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toBe("https://login.example.test/authorize?x=1");
  });

  it("the service is asked for an unencoded answer, whatever the browser accepts", async () => {
    process.env.BACKEND_ORIGIN = odd.origin;
    seen = [];
    await (await proxy(page("/api/plain", { headers: { "accept-encoding": "gzip, deflate, br, zstd" } }))).text();
    expect(seen).toEqual(["identity"]);
  });

  it("an answer compressed anyway (gzip, br) reaches the browser decoded, without the encoding or the old length", async () => {
    process.env.BACKEND_ORIGIN = odd.origin;
    for (const path of ["/api/gzip", "/api/br"]) {
      const r = await proxy(page(path));
      expect(r.status).toBe(200);
      expect(r.headers.get("content-encoding")).toBeNull();
      expect(r.headers.get("content-length")).toBeNull();
      expect(await r.json()).toEqual({ hello: "world".repeat(50) });
    }
  });

  it("an encoding the console cannot decode: 502 naming it, never bytes passed on mislabelled", async () => {
    process.env.BACKEND_ORIGIN = odd.origin;
    const r = await proxy(page("/api/zstd"));
    expect(r.status).toBe(502);
    expect(((await r.json()) as { error: string }).error).toBe("The service at BACKEND_ORIGIN answered in an encoding this console cannot decode (zstd).");
  });

  it("an answer labelled gzip whose body is not gzip: 502 with a sentence naming it, never an empty reply (verify-2 N2)", async () => {
    process.env.BACKEND_ORIGIN = odd.origin;
    const r = await proxy(page("/api/not-gzip"));
    expect(r.status).toBe(502);
    expect(((await r.json()) as { error: string }).error).toMatch(/^The service at BACKEND_ORIGIN labelled its answer gzip, but the body could not be decoded \(Z_DATA_ERROR\)\.$/);
  });

  it("a request body with no declared length (chunked) is refused 411 before anything is sent: Next would cut it at 100 MB with no sign (verify-2 N1)", async () => {
    process.env.BACKEND_ORIGIN = odd.origin;
    seen = [];
    const body = new ReadableStream<Uint8Array>({ start: (c) => (c.enqueue(new TextEncoder().encode("{}")), c.close()) });
    const req = new NextRequest("http://console.internal:3201/api/plain", { method: "POST", headers: { origin: process.env.PUBLIC_ORIGIN!, "transfer-encoding": "chunked" }, body, duplex: "half" } as ConstructorParameters<typeof NextRequest>[1]);
    expect(req.headers.get("content-length")).toBeNull();
    const r = await proxy(req);
    expect(r.status).toBe(411);
    expect(((await r.json()) as { error: string }).error).toMatch(/^send the request body with its length \(Content-Length\)/);
    expect(seen).toEqual([]);
    // A body with its length goes through, and a write with no body at all is not asked for one.
    const sized = await proxy(page("/api/plain", { method: "POST", headers: { origin: process.env.PUBLIC_ORIGIN!, "content-type": "application/json" }, body: "{}" }));
    expect(sized.status).toBe(200);
    const empty = await proxy(page("/api/plain", { method: "POST", headers: { origin: process.env.PUBLIC_ORIGIN! } }));
    expect(empty.status).toBe(200);
  });

  it("a body longer than Next hands the proxy is refused 413 before anything is sent, instead of reaching the service cut short", async () => {
    process.env.BACKEND_ORIGIN = odd.origin;
    seen = [];
    const r = await proxy(page("/api/plain", { method: "POST", headers: { origin: process.env.PUBLIC_ORIGIN!, "content-length": String(MAX_BODY_BYTES + 1) } }));
    expect(r.status).toBe(413);
    expect(((await r.json()) as { error: string }).error).toMatch(/larger than this console forwards \(100 MB\)/);
    expect(seen).toEqual([]);
    expect(readFileSync(join(ROOT, "next.config.ts"), "utf8")).toMatch(/proxyClientMaxBodySize: "100mb"/);
    expect(MAX_BODY_BYTES).toBe(100 * 1024 * 1024);
  });
});

describe("a private certificate authority on the backend origin (W-shell-03)", () => {
  const dir = mkdtempSync(join(tmpdir(), "saros-ca-"));
  const ssl = (...args: string[]) => execFileSync("openssl", args, { cwd: dir, stdio: "pipe" });
  let origin = "";
  let server: Server | null = null;

  beforeAll(async () => {
    ssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "ca.key", "-out", "ca.pem", "-days", "1", "-subj", "/CN=Saros test CA");
    ssl("req", "-newkey", "rsa:2048", "-nodes", "-keyout", "srv.key", "-out", "srv.csr", "-subj", "/CN=localhost");
    writeFileSync(join(dir, "ext.cnf"), "subjectAltName=DNS:localhost,IP:127.0.0.1\n");
    ssl("x509", "-req", "-in", "srv.csr", "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial", "-out", "srv.pem", "-days", "1", "-extfile", "ext.cnf");
    const s = createHttpsServer({ key: readFileSync(join(dir, "srv.key")), cert: readFileSync(join(dir, "srv.pem")) }, (_req, res) => {
      res.setHeader("content-type", "application/json");
      res.end('{"ok":true}');
    });
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r()));
    server = s as unknown as Server;
    origin = `https://localhost:${(s.address() as AddressInfo).port}`;
  });
  afterAll(() => server?.close());

  /** Run the console's forwarder (lib/forward.ts, Node built-ins only) in a fresh Node process, as the console's server would. */
  function forwardIn(env: Record<string, string>): Promise<{ status: number; body: string }> {
    const script = `import { forward } from ${JSON.stringify(join(ROOT, "lib/forward.ts"))};
const r = await forward(process.env.BACKEND_ORIGIN, "/api/healthz", { method: "GET", headers: new Headers(), body: null, publicOrigin: "https://console.test" });
process.stdout.write(JSON.stringify({ status: r.status, body: await r.text() }));`;
    const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== "NODE_EXTRA_CA_CERTS" && k !== "NODE_OPTIONS")) as NodeJS.ProcessEnv;
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ["--input-type=module", "-e", script], { env: { ...base, BACKEND_ORIGIN: origin, ...env }, stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      let err = "";
      child.stdout.on("data", (c: Buffer) => (out += c));
      child.stderr.on("data", (c: Buffer) => (err += c));
      child.on("close", (code: number | null) => (code === 0 ? resolve(JSON.parse(out) as { status: number; body: string }) : reject(new Error(`exit ${code}: ${err}`))));
    });
  }

  it("with NODE_EXTRA_CA_CERTS naming the authority, a GET passes", async () => {
    expect(await forwardIn({ NODE_EXTRA_CA_CERTS: join(dir, "ca.pem") })).toEqual({ status: 200, body: '{"ok":true}' });
  }, 20_000);

  it("without it, 502 with a sentence naming the certificate failure and the setting, never 'not available'", async () => {
    const r = await forwardIn({});
    expect(r.status).toBe(502);
    const said = (JSON.parse(r.body) as { error: string }).error;
    expect(said).toMatch(/certificate this console does not trust \((UNABLE_TO_VERIFY_LEAF_SIGNATURE|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_GET_ISSUER_CERT_LOCALLY)\)/);
    expect(said).toContain("NODE_EXTRA_CA_CERTS");
    expect(said).not.toMatch(/not available/i);
  }, 20_000);

  it("verification is never turned off anywhere in the console", () => {
    const text = ["proxy.ts", "lib/forward.ts", "next.config.ts", "Dockerfile", "package.json"].map((f) => readFileSync(join(ROOT, f), "utf8")).join("\n");
    expect(text).not.toMatch(/NODE_TLS_REJECT_UNAUTHORIZED|rejectUnauthorized\s*:\s*false/);
  });
});

describe("the console image holds no origin (W-shell-04)", () => {
  it("the Dockerfile has no origin build argument or environment line", () => {
    const docker = readFileSync(join(ROOT, "Dockerfile"), "utf8");
    const lines = docker.split("\n").filter((l) => !l.trimStart().startsWith("#"));
    expect(lines.filter((l) => /^\s*(ARG|ENV)\b.*ORIGIN/.test(l))).toEqual([]);
    expect(docker).not.toMatch(/NEXT_PUBLIC_/);
  });
});
