import { afterEach, describe, expect, it, vi } from "vitest";
import { deploy, rollback } from "@/lib/api/l8";
import { putCanary } from "@/lib/api/l8b";
import { targetLine } from "@/lib/policy";
import { SentForApproval } from "@/lib/waiting";

const WAITS = { error: "Sent for approval", waiting: ["version"], change: { id: "pc-9", state: "pending", reason: "worse answers", diff: { changes: [{ field: "version", label: "version", from: 2, to: 1 }] } } };

/** An older, looser version waits for a second admin: a 202 is never read as a deployment. */
describe("an older version that waits", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is said to wait by every address that puts one live", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(WAITS), { status: 202, headers: { "content-type": "application/json" } })));
    for (const ask of [() => deploy("triage", { version: 1 }), () => rollback("triage", { to_version: 1, reason: "worse answers" }), () => putCanary("triage", { version: 1, mode: "canary", share: 1 })]) {
      const said = await ask().then(() => null, (e: unknown) => e);
      expect(said).toBeInstanceOf(SentForApproval);
      expect((said as SentForApproval).waiting.rows).toEqual([{ label: "version", from: "2", to: "1" }]);
    }
  });

  it("is named in words where it is approved", () => {
    expect(targetLine({ kind: "agent_version", id: "triage" })).toBe("Older version of an agent, triage");
  });
});
