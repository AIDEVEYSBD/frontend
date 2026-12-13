import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { downloadDatasetFile, exportRows, importRows } from "@/lib/api/access-ui";
import { ROOT } from "./owned";

/**
 * W3-access-ui-07: the CSV import, the CSV export and the dataset download go through the shell's client (sendText,
 * getBlob), so their failures are classified as every other door's and the download keeps the service's file name.
 * Bodies are the backend's own shapes: `attachment()` and `refuse()` in agentfactory/api/replies.py, flattened by
 * agentfactory/api/app.py `http_error` (a dict detail is the body), as tests/knowledge/test_datasets.py reads them.
 */
const SENTENCE =
  "the stored file of version 2 of the dataset 'ds-1' no longer has the checksum recorded when it was uploaded, so it is not handed over";

describe("W3-access-ui-07: files through the shell's client", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("W3-access-ui-07: the dataset download keeps the name its Content-Disposition gives", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("host,port\nfw-1,22\n", {
      status: 200,
      headers: { "content-type": "text/csv", "content-disposition": 'attachment; filename="firewall-rules.csv"' },
    })));
    const got = await downloadDatasetFile("ds-1");
    expect(got.state).toBe("ok");
    if (got.state !== "ok") return;
    expect(got.data.filename).toBe("firewall-rules.csv");
    expect(await got.data.blob.text()).toBe("host,port\nfw-1,22\n");
  });

  it("W3-access-ui-07: a changed file's 409 reads as the service's sentence, never as a saved file", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: SENTENCE, code: "dataset_checksum_mismatch" }), {
      status: 409,
      headers: { "content-type": "application/json" },
    })));
    const got = await downloadDatasetFile("ds-1");
    expect(got.state).toBe("error");
    if (got.state !== "error") return;
    expect(got.message).toContain("no longer has the checksum recorded");
    expect(got.status).toBe(409);
  });

  it("W3-access-ui-07: a download address the service does not serve reads as not available", async () => {
    // agentfactory/api/app.py http_error: the router's own 404 for an address it does not have.
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "this service has no address GET /api/datasets/ds-1/file" }), { status: 404, headers: { "content-type": "application/json" } })));
    expect((await downloadDatasetFile("ds-1")).state).toBe("unavailable");
  });

  it("W3-access-ui-07: export returns the blob; import reads the answer as JSON", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("id,name\n1,a\n", { status: 200, headers: { "content-type": "text/csv" } })));
    const ex = await exportRows("users");
    expect(ex.state).toBe("ok");
    if (ex.state === "ok") expect(await ex.data.text()).toBe("id,name\n1,a\n");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ rows: [], applied: true }), { status: 200, headers: { "content-type": "application/json" } })));
    const im = await importRows("users", "id,name\n1,a\n", { dryRun: false });
    expect(im.state).toBe("ok");
  });

  it("W3-access-ui-07: the client and the page call sendText / getBlob, and no sendRaw is left", () => {
    const api = readFileSync(path.join(ROOT, "lib/api/access-ui.ts"), "utf-8");
    const page = readFileSync(path.join(ROOT, "components/datasets.tsx"), "utf-8");
    expect(api).toMatch(/sendText\("POST", url, csv, "text\/csv"\)/);
    expect(api).toMatch(/getBlob\(url\)/);
    expect(api).not.toMatch(/\bsendRaw\b/);
    expect(page).toMatch(/downloadDatasetFile\(id\)/);
    expect(page).toMatch(/got\.data\.filename \|\| fallbackName/);
  });
});
