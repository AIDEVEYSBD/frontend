import { describe, expect, it } from "vitest";
import { withoutAddress } from "@/lib/api/client";
import { notDiscovered } from "@/components/add-server-dialog";
import { attachedKey, consequence, consequences, endWords, endedLine, isEndable } from "@/components/sessions-parts";
import type { Session } from "@/lib/api/pending";

/** Sentences that said something else than what happens (found on the sandbox, 2026-12-23). */

const session = (client: string, target: string): Session =>
  ({ id: "s", kind: "agent", principal: { id: "helpdesk", name: "Helpdesk", kind: "agent" }, client: { name: "key", kind: client }, target: { id: target, name: target, kind: "api" }, state: "active" }) as unknown as Session;

describe("ending a session", () => {
  it("of an application says it is blocked, not that its key is revoked", () => {
    const app = session("api_key", "gateway");
    expect(consequence(app)).toMatch(/^Blocks Helpdesk until an admin unblocks it/);
    expect(endWords([app])).toMatchObject({ go: "Block app", title: "Block Helpdesk?" });
    expect(endWords([app, session("api_key", "api")]).go).toBe("Block 1 app, end 1 session");
    expect(consequence(app)).not.toMatch(/is blocked/);
    expect(endedLine(app)).toMatch(/is blocked/);
    expect(consequence(app)).not.toMatch(/for good/);
    expect(consequences([app])).toBe("Blocks Helpdesk until an admin unblocks it.");
    expect(consequence(session("api_key", "api"))).toMatch(/^Ending it revokes .* for good/);
  });
  it("of an attached agent is not offered, and says where to stop it", () => {
    const own = session("sdk", "api");
    expect([attachedKey(own), isEndable(own)]).toEqual([true, false]);
    expect(consequence(own)).toMatch(/Stop its open runs instead, or block the agent on its record/);
  });
});

describe("a failure shown to a reader", () => {
  it("never prints the link of an outside answer", () => {
    const said = withoutAddress("this link was made for somebody else (403 from GET /api/answer/s3cr3t-token)");
    expect(said).toBe("this link was made for somebody else");
    expect(withoutAddress("the backend did not answer GET /api/answer/s3cr3t-token (502)")).not.toMatch(/s3cr3t/);
  });
  it("says once that a tool server could not be discovered", () => {
    expect(notDiscovered("the server could not be discovered: no answer in 30 s (502 from POST /api/mcp)")).toBe("The server could not be discovered: no answer in 30 s");
    expect(notDiscovered("nothing answered")).toBe("The server could not be discovered: nothing answered");
  });
});

describe("the artifact rail on a run's page", () => {
  it("scrolls instead of squeezing its cards in a short window", async () => {
    const { readFileSync } = await import("node:fs");
    const rail = readFileSync("components/runs.tsx", "utf8").split("artifact rail ──")[1].match(/className="([^"]*xl:overflow-y-auto[^"]*)"/)?.[1] ?? "";
    expect(rail).toContain("[&>*]:shrink-0");
  });
});
