import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { RegistersExportView, downloadExport, exportUrl, type Downloader } from "@/components/security/registers-export";
import { answer, buttonsOf, html, stubFetch, textOf } from "./harness";

/** The registers export on /compliance (tools' GET /api/registers/export). */

afterEach(() => vi.unstubAllGlobals());

const recorder = () => {
  const done: string[] = [];
  const d: Downloader = { save: (name, body, type) => done.push(`save ${name} ${type} ${body.size > 0}`) };
  return { d, done };
};

describe("registers export", () => {
  it("both buttons request the export with the right format", async () => {
    const asked = stubFetch((url) =>
      url.endsWith("format=csv")
        ? new Response("name,owner,version,state\nrepo.scan,platform,1.4.0,approved\n", { status: 200, headers: { "content-type": "text/csv", "x-request-id": "req-test" } })
        : answer(200, { tools: [{ name: "repo.scan", owner: "platform", version: "1.4.0", state: "approved" }], interfaces: [], knowledge_sources: [] }),
    );
    const json = recorder();
    expect(await downloadExport("json", json.d)).toEqual({ state: "saved" });
    expect(json.done).toEqual(["save registers.json application/json true"]);
    const csv = recorder();
    expect(await downloadExport("csv", csv.d)).toEqual({ state: "saved" });
    expect(csv.done).toEqual(["save registers.csv text/csv true"]);
    expect(exportUrl("csv")).toBe("/api/registers/export?format=csv");
    // One request per press, each in its own format (verify-1 low: the CSV press no longer asks for the JSON first).
    expect(asked.map((a) => a.url)).toEqual(["/api/registers/export?format=json", "/api/registers/export?format=csv"]);
  });

  it("a file name the service gives is kept, and a press that gets no answer says so through shell's ApiError", async () => {
    stubFetch(() => new Response("a,b\n", { status: 200, headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="registers-2026-12-11.csv"', "x-request-id": "req-test" } }));
    const r = recorder();
    expect(await downloadExport("csv", r.d)).toEqual({ state: "saved" });
    expect(r.done).toEqual(["save registers-2026-12-11.csv text/csv true"]);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    const gone = await downloadExport("json", r.d);
    expect(gone.state).toBe("error");
    expect((gone as { message: string }).message).toMatch(/offline.*\(no answer from GET \/api\/registers\/export\)$/);
  });

  it("goes through shell's getBlob: the file calls no fetch of its own (W3-security-ui-12)", async () => {
    const src = (await import("node:fs")).readFileSync("components/security/registers-export.tsx", "utf8");
    expect(src).not.toMatch(/(?<![\w`.])fetch\(|globalThis\s*\.\s*fetch\(/);
    expect(src).toContain('import { ApiError, getBlob } from "@/lib/api/client";');
  });

  it("a CSV press that is refused stays on the page as one line with the service's sentence", async () => {
    stubFetch(() => answer(403, { error: "you need the view permission", needs: "view" }));
    const r = recorder();
    expect(await downloadExport("csv", r.d)).toEqual({ state: "error", message: "you need the view permission (403 from GET /api/registers/export)" });
    expect(r.done).toEqual([]);
  });

  it("a 404 \"no address\" answer shows \"not available\"", async () => {
    stubFetch(() => answer(404, { error: "this service has no address GET /api/registers/export" }));
    const r = recorder();
    const out = await downloadExport("csv", r.d);
    expect(out).toEqual({ state: "unavailable", door: "GET /api/registers/export answers 404" });
    expect(r.done).toEqual([]);
    const view = html(createElement(RegistersExportView, { busy: null, outcome: out, onDownload: () => {} }));
    expect(textOf(view)).toBe("Registers export JSON CSV Not available on this service yet GET /api/registers/export answers 404");
    expect(buttonsOf(view).every((b) => b.off)).toBe(true);
  });
});
