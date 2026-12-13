import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
vi.mock("@/components/drill", () => import("./support"));
import { GovernanceDialog } from "@/components/inbox/answer-dialog";
import { html, noop, textOf } from "./support";
import type { InboxItem } from "@/components/inbox/model";
import { readInbox } from "@/lib/api/approvals-ui";

/* Verify-2's repro of N8 (W3-approvals-ui-V2-01), kept in the team suite with its fixtures as the verifier wrote them:
   the OIDC sso_app subjects sso-oidc opens (sso/clients.py `_propose`: op create | patch | reach), with the title
   approvals/inbox.py `_requests` gives the request (its prompt, open_change's summary). Before the fix the dialog said
   "Change create", "Change patch" and "Change reach" in raw words, never showed the client id, and showed a reach's
   address only inside the title. */

afterEach(() => vi.unstubAllGlobals());

const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { "content-type": "application/json" } });
function item(id: string, subject: Record<string, unknown>, title: string) {
  return {
    kind: "sso_app", id, subject: { type: "sso_app", id, name: title.slice(0, 120) }, title, asked_by: { sub: "s", email: "a@example.com", name: "A" },
    asked_at: "2026-12-11T09:00:00+00:00", deadline: null, state: "waiting", source_path: `/api/approvals/requests/${id}`,
    detail: { workload_kind: "platform", shape: "decision", subject, prompt: title, approvers: ["platform_admin"], external: false },
    can_answer: true, why_not: null, answers_as: null, nobody_can_answer: false, nobody_why: null, permission: "approve", decisions: ["approve", "reject"],
    keeps_note: ["approve", "reject"], answer_path: `/api/inbox/sso_app/${id}/answer`, changes_requested: [],
  };
}
const CREATE = item("ar-c", { protocol: "oidc", op: "create", client_id: "cl-risk", app: "risk-desk", reason: "register the SSO client Risk desk" },
  "Sign-in app change (create of the OpenID Connect client cl-risk of risk-desk): register the SSO client Risk desk");
const PATCH = item("ar-p", { protocol: "oidc", op: "patch", client_id: "cl-risk", app: "risk-desk", expected_version: 3, fields: { redirect_uris: ["https://risk.example.test/cb", "https://evil.example.test/cb"] }, reason: "change the SSO client Risk desk" },
  "Sign-in app change (patch of the OpenID Connect client cl-risk of risk-desk): change the SSO client Risk desk");
const REACH = item("ar-r", { protocol: "oidc", op: "reach", client_id: "cl-risk", address: "10.20.0.7", reason: "reach 10.20.0.7 at a private address, inside the network Saros runs in" },
  "Sign-in app change (reach of the OpenID Connect client cl-risk of ): reach 10.20.0.7 at a private address, inside the network Saros runs in");

async function shown(): Promise<Record<string, string>> {
  vi.stubGlobal("fetch", async () => json({ items: [CREATE, PATCH, REACH], count: 3, can_answer: 3, by_kind: { sso_app: 3 }, kinds: ["sso_app"], scoped: false, deadlines_paused: false }));
  const r = await readInbox();
  expect(r.items).toHaveLength(3);
  return Object.fromEntries((r.items as InboxItem[]).map((i) => [i.id, textOf(html(createElement(GovernanceDialog, { item: i, ...noop })))]));
}

describe("verify-2 repro: the OIDC sso_app changes sso-oidc opens (W3-approvals-ui-V2-01)", () => {
  it("says each operation in words, never as the raw op", async () => {
    const t = await shown();
    expect(t["ar-c"]).toContain("Change Register a new sign-in client");
    expect(t["ar-p"]).toContain("Change Change the client's addresses or keys");
    expect(t["ar-r"]).toContain("Change Allow contacting the client at a private address");
    for (const op of ["create", "patch", "reach"]) for (const id of Object.keys(t)) expect(t[id]).not.toContain(`Change ${op}`);
  });

  it("shows the client id and the reason on each, and a reach's address as its own fact", async () => {
    const t = await shown();
    for (const id of Object.keys(t)) expect(t[id]).toContain("Client cl-risk");
    expect(t["ar-c"]).toContain("Reason register the SSO client Risk desk");
    expect(t["ar-p"]).toContain("redirect_uris https://risk.example.test/cb, https://evil.example.test/cb");
    expect(t["ar-r"]).toContain("Address 10.20.0.7");
    expect(t["ar-r"]).toContain("Reason reach 10.20.0.7 at a private address");
  });
});
