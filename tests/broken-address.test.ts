/** A page address whose percent signs decode to nothing goes to the same address without them, once, for anybody; no other address is touched. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { decodes, proxy } from "@/proxy";

const saved = { PUBLIC_ORIGIN: process.env.PUBLIC_ORIGIN, BACKEND_ORIGIN: process.env.BACKEND_ORIGIN };
beforeAll(() => Object.assign(process.env, { PUBLIC_ORIGIN: "https://saros.example.com", BACKEND_ORIGIN: "http://127.0.0.1:9" }));
afterAll(() => Object.entries(saved).forEach(([k, v]) => (v === undefined ? delete process.env[k] : (process.env[k] = v))));

describe("a broken page address", () => {
  it("is sent on once, on the console's own origin", async () => {
    for (const [asked, to] of [["/connect/%E0%A4%A", "/connect/E0A4A"], ["/workloads/%zz?tab=connect", "/workloads/zz?tab=connect"], ["/connect/%00", "/connect/00"], ["//evil.example.com/%", "//evil.example.com/"]]) {
      const r = await proxy(new NextRequest(`https://inside.example${asked}`));
      expect(r.status, asked).toBe(307);
      expect(r.headers.get("location"), asked).toBe(`https://saros.example.com${to}`);
      expect(decodes(to)).toBe(true);
    }
  });
  it("leaves every address that decodes alone", () => {
    for (const ok of ["/connect/app%3Adesk", "/connect/100%25", "/runs"]) expect(decodes(ok), ok).toBe(true);
  });
});
