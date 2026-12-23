import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { ATTENTION_LABEL, attentionLabel, attentionPermission, attentionVerb, attentionWorkload } from "@/lib/gates";
import type { AttentionItem } from "@/lib/api/l5";
import { liftNotice } from "@/components/attention";
import { postLockdown } from "@/components/operate";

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

/* W3-approvals-ui-07: lifting the lockdown from the attention queue. With second_person_admin on, I2's
   `POST /api/lockdown` (api/routes/lockdown.py) answers 202 `{change, sent_for_approval: true}`, the change being the
   pending policy change `control/lockdown.py propose_lift` files (target release/estate): nothing was lifted, so the
   notice names the change and never says "Lockdown lifted". A 200 is the lockdown's state with its audit row. */
describe("lifting the lockdown from the queue", () => {
  const answerWith = (status: number, body: unknown) =>
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
  afterEach(() => vi.unstubAllGlobals());

  it("a 202 says sent for approval, naming the change, never lifted", async () => {
    answerWith(202, { change: { id: "pc-41", target: { kind: "release", id: "estate" }, state: "pending", proposed: { on: false }, reason: "drill over" }, sent_for_approval: true });
    const notice = liftNotice(await postLockdown(false, "drill over"));
    expect(notice).toContain("sent for approval as change pc-41");
    expect(notice).not.toMatch(/Lockdown lifted/);
  });
  it("a 200 says lifted, with its audit row", async () => {
    answerWith(200, { on: false, reason: "drill over", since: null, by: "Ops Admin", audit_id: 812 });
    const notice = liftNotice(await postLockdown(false, "drill over"));
    expect(notice).toMatch(/^Lockdown lifted/);
    expect(notice).toContain("812");
  });
  it("the queue's lift dialog reports through liftNotice", () => {
    expect(readFileSync("components/attention.tsx", "utf8")).toMatch(/onNotice\(liftNotice\(await postLockdown\(false, reason\)\)\)/);
  });
});

describe("what a row's button asks of the person", () => {
  it("is what its door asks: an alert needs approve, whatever kind of action it is read as", () => {
    expect(attentionPermission(alert({}))).toBe("approve");
    expect(attentionPermission(alert({}, "resolve"))).toBe("approve");
    const row = (kind: string) => ({ kind: "run", action: { kind } }) as unknown as AttentionItem;
    expect(["answer", "lift", "kill", "open"].map((k) => attentionPermission(row(k)))).toEqual(["approve", "configure", "run", undefined]);
  });
});
