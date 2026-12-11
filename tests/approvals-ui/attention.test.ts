import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { ATTENTION_LABEL, attentionLabel, attentionVerb, attentionWorkload } from "@/lib/gates";
import type { AttentionItem } from "@/lib/api/l5";

/* W-approvals-ui-15: attention kind `injection` is gone, `alert` is new; an alert's null workload reads "no workload".
   The rows below follow screening's agentfactory/control/attention.py `_alerts` (kind, agent = workload_id or "", data
   with workload_id and scope, action POST /api/alerts/{id}/acknowledge|resolve). lib/api/l5.ts does not parse `alert`
   yet (patch request): these rows are built as l5 will hand them over once it does. */

const alert = (data: Record<string, unknown>, step = "acknowledge", agent = ""): AttentionItem =>
  ({
    id: "alert:a1",
    kind: "alert",
    agent,
    title: "Prompt injection: 5 detections",
    data: { alert: "a1", family: "injection", label: "Prompt injection", state: "open", count: 5, threshold: 5, window_min: 10, ...data },
    action: { kind: "open", method: "POST", path: `/api/alerts/a1/${step}`, body: null, says: "Acknowledge the alert" },
  }) as unknown as AttentionItem;

describe("attention kinds", () => {
  it("alert has its label and its door's verb; no injection label remains", () => {
    expect(attentionLabel("alert")).toBe("Alert");
    expect(Object.keys(ATTENTION_LABEL)).not.toContain("injection");
    expect(Object.values(ATTENTION_LABEL).join(" ")).not.toMatch(/injection/i);
    expect(attentionVerb(alert({ workload_id: "claims-bot", scope: "workload" }, "acknowledge", "claims-bot"))).toBe("Acknowledge");
    expect(attentionVerb(alert({ workload_id: "claims-bot", scope: "workload" }, "resolve", "claims-bot"))).toBe("Resolve");
    expect(readFileSync("components/attention.tsx", "utf8")).not.toMatch(/\binjection:/);
  });
  it("a null workload_id and scope no_workload read 'no workload', never empty", () => {
    expect(attentionWorkload(alert({ workload_id: null, scope: "no_workload" }))).toBe("no workload");
    expect(attentionWorkload(alert({ workload_id: null }))).toBe("no workload");
    expect(attentionWorkload(alert({ workload_id: "claims-bot", scope: "workload" }, "acknowledge", "claims-bot"))).toBe("claims-bot");
    expect(attentionWorkload(alert({ workload_id: null, scope: "deployment" }))).toBe("the deployment");
  });
  it("other kinds keep their agent", () => {
    expect(attentionWorkload({ kind: "gate", agent: "triage", data: {} } as unknown as AttentionItem)).toBe("triage");
  });
});
