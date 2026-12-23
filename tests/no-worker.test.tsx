import { describe, expect, it } from "vitest";
import { attentionOf } from "@/lib/api/l5";
import { attentionVerb } from "@/lib/gates";

/** The row the service raises while jobs wait and no worker is alive (agentfactory/control/attention.py `_unattended`). */
describe("no worker is running", () => {
  const row = attentionOf({
    id: "health:workers", kind: "health", severity: 8, rank: 8.01, age_s: 90, since: "2026-12-23T10:00:00Z",
    title: "No worker is running: 1 job waits", detail: "No worker is running (none has reported in the last 30 s) and 1 job waits, the oldest for 90 s.",
    agent: "", run: "", job: "", deadline: null, holds: "", agents: [], runs: [], data: { check: "workers", jobs: 1, oldest_s: 90 },
    action: { method: "", path: "/observability/health", body: null, says: "Start a worker; the item leaves when one reports" },
  });

  it("is a health row that opens Platform health", () => {
    expect([row.kind, attentionVerb(row), row.action.href]).toEqual(["health", "Open", "/observability/health"]);
    expect(row.title).toContain("No worker is running");
  });
});
