import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { serverAccent } from "@/lib/accent-server";

/**
 * W-shell-05: the root layout reads the appearance on the server, as the person asking, so the browser's first load
 * does not spend a request on GET /api/ui. A stand-in backend on an ephemeral port.
 */

let server: Server;
let origin = "";
const seen: { path: string; cookie: string | undefined }[] = [];
let mode: "on" | "refuse" | "slow" = "on";

beforeAll(async () => {
  server = createServer((req, res) => {
    seen.push({ path: req.url ?? "", cookie: req.headers.cookie });
    if (mode === "refuse") {
      res.writeHead(403, { "content-type": "application/json" }).end(JSON.stringify({ error: "needs view" }));
      return;
    }
    const send = () => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ accent: true }));
    if (mode === "slow") setTimeout(send, 300);
    else send();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe("the appearance read on the server (W-shell-05)", () => {
  it("asks GET /api/ui with the person's own headers and returns the accent", async () => {
    mode = "on";
    const got = await serverAccent(new Headers({ cookie: "session=abc", host: "console.saros.test" }), { BACKEND_ORIGIN: origin, PUBLIC_ORIGIN: "https://console.saros.test" });
    expect(got).toBe(true);
    expect(seen.at(-1)).toEqual({ path: "/api/ui", cookie: "session=abc" });
  });

  it("a refusal leaves it unknown (the browser asks, and the Appearance panel says why)", async () => {
    mode = "refuse";
    expect(await serverAccent(new Headers(), { BACKEND_ORIGIN: origin, PUBLIC_ORIGIN: "https://console.saros.test" })).toBeNull();
  });

  it("an answer slower than the limit leaves it unknown rather than holding the page", async () => {
    mode = "slow";
    const t0 = Date.now();
    expect(await serverAccent(new Headers(), { BACKEND_ORIGIN: origin, PUBLIC_ORIGIN: "https://console.saros.test" }, 50)).toBeNull();
    expect(Date.now() - t0).toBeLessThan(250);
  });

  it("with no BACKEND_ORIGIN, or no PUBLIC_ORIGIN (the proxy refuses every request then), unknown and nothing asked", async () => {
    const before = seen.length;
    expect(await serverAccent(new Headers(), {})).toBeNull();
    expect(await serverAccent(new Headers(), { BACKEND_ORIGIN: origin })).toBeNull();
    expect(seen.length).toBe(before);
  });
});

describe("the assistant's availability read on the server (frame, contracts/11 P8)", () => {
  it("is read with the person's own headers in parallel with the appearance, and handed back whole", async () => {
    const { serverAssistant } = await import("@/lib/accent-server");
    const answers: Record<string, unknown> = { "/api/assistant": { available: true, model: "m1", reads: [{ name: "runs", description: "Runs" }], read_only: true } };
    const s = createServer((req, res) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(answers[req.url ?? ""] ?? { error: "no" })));
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
    const at = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
    try {
      expect(await serverAssistant(new Headers({ cookie: "session=abc" }), { BACKEND_ORIGIN: at, PUBLIC_ORIGIN: "https://console.saros.test" })).toEqual(answers["/api/assistant"]);
      answers["/api/assistant"] = { error: "not built" };
      expect(await serverAssistant(new Headers(), { BACKEND_ORIGIN: at, PUBLIC_ORIGIN: "https://console.saros.test" })).toBeNull();
    } finally {
      await new Promise<void>((r) => s.close(() => r()));
    }
  });

  it("a refusal or no answer is null: the launcher asks in the browser, as before", async () => {
    const { serverAssistant } = await import("@/lib/accent-server");
    mode = "refuse";
    expect(await serverAssistant(new Headers(), { BACKEND_ORIGIN: origin, PUBLIC_ORIGIN: "https://console.saros.test" })).toBeNull();
    expect(await serverAssistant(new Headers(), {})).toBeNull();
  });

  it("the root layout reads both in parallel and writes the availability where the launcher looks for it", () => {
    const layout = readFileSync(join(__dirname, "..", "app/layout.tsx"), "utf8");
    expect(layout).toMatch(/Promise\.all\(\[serverAccent\(incoming\), serverAssistant\(incoming\)\]\)/);
    expect(layout).toContain("[ASSISTANT_ATTRIBUTE]: assistant ? JSON.stringify(assistant) : undefined");
  });
});
