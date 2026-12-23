import { describe, expect, it } from "vitest";
import { nameOfRequest } from "@/components/add/flow";
import type { AddRequest } from "@/lib/api/add-requests";

const request = (kind: string, inside: string[]) => ({ kind, shows: { subagents: inside.map((name) => ({ name })) } }) as unknown as AddRequest;

describe("what a request asks to add", () => {
  it("is a multi-agent system once agents are named inside it, for the approver too", () => {
    expect(nameOfRequest(request("agent", ["scout"]))).toBe("multi-agent system");
    expect(nameOfRequest(request("agent", []))).toBe("agent");
    expect(nameOfRequest(request("webapp", []))).toBe("web app");
  });
});
