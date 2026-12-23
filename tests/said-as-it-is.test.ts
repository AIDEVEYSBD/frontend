import { describe, expect, it } from "vitest";
import { withoutAddress } from "@/lib/api/client";
import { notDiscovered } from "@/components/add-server-dialog";
import { attachedKey, consequence, consequences, endedLine, isEndable } from "@/components/sessions-parts";
import type { Session } from "@/lib/api/pending";

/** Sentences that said something else than what happens (found on the sandbox, 2026-12-23). */

const session = (client: string, target: string): Session =>
  ({ id: "s", kind: "agent", principal: { id: "helpdesk", name: "Helpdesk", kind: "agent" }, client: { name: "key", kind: client }, target: { id: target, name: target, kind: "api" }, state: "active" }) as unknown as Session;

describe("ending a session", () => {
  it("of an application says it is blocked, not that its key is revoked", () => {
    const app = session("api_key", "gateway");
    expect(consequence(app)).toMatch(/^Ending it blocks /);
    expect(consequence(app)).not.toMatch(/is blocked/);
    expect(endedLine(app)).toMatch(/is blocked/);
    expect(consequence(app)).not.toMatch(/for good/);
    expect(consequences([app])).toBe("Ending them blocks apps and agents until somebody unblocks them.");
    expect(consequence(session("api_key", "api"))).toMatch(/^Ending it revokes .* for good/);
  });
  it("of an attached agent is offered, and says it blocks the agent", () => {
    const own = session("sdk", "api");
    expect([attachedKey(own), isEndable(own)]).toEqual([true, true]);
    expect(consequence(own)).toMatch(/^Ending it blocks Helpdesk: .*unblocks it on its record/);
    expect(endedLine(own)).toMatch(/is blocked/);
    expect(consequences([own])).toBe("Ending them blocks apps and agents until somebody unblocks them.");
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
