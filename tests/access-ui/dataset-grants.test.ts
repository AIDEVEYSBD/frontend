import { afterEach, describe, expect, it, vi } from "vitest";
import { grantOptions, grantsToSend } from "@/components/dataset-grants";
import { putDatasetGrants } from "@/lib/api/access-ui";
import type { RegisterRow } from "@/lib/api/onboarding";

const row = (id: string, kind: string, retired = ""): RegisterRow => ({ id, kind, name: id.toUpperCase(), retired } as unknown as RegisterRow);

afterEach(() => vi.unstubAllGlobals());

describe("who may read a dataset", () => {
  it("offers live agents and applications, and keeps a granted id the register does not list", () => {
    const keys = grantOptions([row("a", "agent"), row("b", "application"), row("c", "declared"), row("d", "agent", "gone")], ["*", "a", "old"]).map((o) => o.key);
    expect(keys).toEqual(["a", "b", "old"]);
  });
  it("sends any, or the picked ids; never an empty list or an unchanged one", () => {
    expect(grantsToSend("any", [], ["a"])).toEqual(["*"]);
    expect(grantsToSend("any", [], ["*"])).toBeNull();
    expect(grantsToSend("named", ["b", "a"], ["*"])).toEqual(["a", "b"]);
    expect(grantsToSend("named", ["b", "a"], ["a", "b"])).toBeNull();
    expect(grantsToSend("named", [], ["*"])).toBeNull();
  });
  it("puts the list to the dataset's door and says a refusal as the service did", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ grants: ["a"] }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", f);
    expect(await putDatasetGrants("ds 1", ["a"])).toEqual({ state: "ok", data: ["a"] });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(String(url)).toMatch(/\/api\/datasets\/ds%201\/grants$/);
    expect([init.method, JSON.parse(String(init.body))]).toEqual(["PUT", { workloads: ["a"] }]);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "needs configure" }), { status: 403, headers: { "content-type": "application/json" } })));
    expect(await putDatasetGrants("ds", ["a"])).toMatchObject({ state: "error", message: expect.stringContaining("needs configure") });
  });
});
