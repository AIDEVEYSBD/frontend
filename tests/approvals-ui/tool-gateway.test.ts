import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";

vi.mock("@/components/drill", () => import("./support"));

import { GovernanceDialog, OutcomeLine, settled } from "@/components/inbox/answer-dialog";
import { answerItem, readInbox } from "@/lib/api/approvals-ui";
import { batchCheck, itemKey, kindLabel } from "@/components/inbox/model";
import { button, html, noop, textOf } from "./support";

/* W3-approvals-ui-A-01 (RW-60): inbox kind `tool_gateway`, fed the inbox answer as approvals' wave 3 build serves it
   (W3-approvals-A-01: agentfactory/approvals/inbox.py `_tool_gateways`, `_base` and `listing`; the answer dispatch in
   api/routes/approvals.py; the 409 raised by tools/servers/gateways.py `approve`). Not served at I2: these fixtures are
   built field for field from that code, and the item is re-proved against the served answer once it is merged. */

afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** One `GET /api/inbox` item for a gateway saved again after its approval, every key `listing` writes. */
const GATEWAY = {
  kind: "tool_gateway",
  id: "gw-desk",
  subject: { type: "tool_gateway", id: "gw-desk", name: "Service desk gateway" },
  title: "Tool gateway Service desk gateway (changed)",
  asked_by: { sub: "s-ops", email: "ops@example.com", name: "ops@example.com" },
  asked_at: "2026-12-11T06:10:00+00:00",
  deadline: null,
  state: "changed",
  source_path: "/api/tool-gateways/gw-desk",
  detail: {
    digest: "sha256:gw-now",
    base_url: "https://gateway.example.test/v1",
    // `gateways.view(r)["credentials"]` = `credentials_of`: the sorted vault names it sends (auth secret, header references, mtls).
    credentials: ["gw-desk-mtls-key", "gw-desk-token"],
    proxy: null,
    approved_digest: "sha256:gw-before",
  },
  can_answer: true,
  why_not: null,
  answers_as: null,
  nobody_can_answer: false,
  nobody_why: null,
  permission: "configure",
  decisions: ["approve"],
  keeps_note: [],
  answer_path: "/api/inbox/tool_gateway/gw-desk/answer",
  changes_requested: [],
};

const LISTING = { items: [GATEWAY], count: 1, can_answer: 1, by_kind: { tool_gateway: 1 }, kinds: ["tool_gateway"], scoped: false, deadlines_paused: false };

/** The 409 `gateways.approve` raises when the gateway was saved again after the version reviewed (control "changed"). */
const CHANGED = {
  error: '"gw-desk" was saved again by ops@example.com after the version you reviewed (digest sha256:gw-now); it is now at sha256:gw-later. Nothing was approved: read it again and approve what it is now',
  control: "changed",
  digest: "sha256:gw-later",
};

async function read() {
  vi.stubGlobal("fetch", async (url: string) => (url === "/api/inbox" ? json(LISTING) : json({})));
  const r = await readInbox();
  expect(r.failure).toBe("");
  return r.items[0];
}

describe("inbox kind tool_gateway, as approvals' W3-approvals-A-01 serves it", () => {
  it("is read with its label, permission, decisions and no note kept", async () => {
    const i = await read();
    expect(kindLabel(i.kind)).toBe("Tool gateway");
    expect(i.permission).toBe("configure");
    expect(i.decisions).toEqual(["approve"]);
    expect(i.keeps_note).toEqual([]);
    expect(i.can_answer).toBe(true);
  });

  it("shows the address, the credentials it sends, its proxy, the digest under review and the one approved before, and offers Approve only", async () => {
    const m = html(createElement(GovernanceDialog, { item: await read(), ...noop }));
    const t = textOf(m);
    expect(t).toContain("Address https://gateway.example.test/v1");
    expect(t).toContain("Reviewed digest sha256:gw-now");
    expect(t).toContain("Approved before sha256:gw-before");
    expect(t).toContain("Credentials sent gw-desk-mtls-key, gw-desk-token");
    expect(t).toContain("Proxy none of its own (the deployment's setting applies)");
    expect(button(m, "Approve")).toBeDefined();
    expect(button(m, "Refuse")).toBeUndefined();
    expect(button(m, "Request changes")).toBeUndefined();
  });

  it("names its own egress proxy when it has one, and says when it sends no credential", async () => {
    vi.stubGlobal("fetch", async (url: string) =>
      url === "/api/inbox" ? json({ ...LISTING, items: [{ ...GATEWAY, detail: { ...GATEWAY.detail, proxy: "http://proxy.example.test:3128", credentials: [] } }] }) : json({}),
    );
    const [i] = (await readInbox()).items;
    const t = textOf(html(createElement(GovernanceDialog, { item: i, ...noop })));
    expect(t).toContain("Proxy http://proxy.example.test:3128");
    expect(t).toContain("Credentials sent none");
    expect(t).not.toContain("none of its own");
  });

  it("approves through its answer path with the digest that was read", async () => {
    const i = await read();
    const sent: { url: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      sent.push({ url, body: JSON.parse(String(init?.body)) });
      return json({ kind: "tool_gateway", id: "gw-desk", decision: "approve", result: { approved: true } });
    });
    expect(await answerItem(i, "approve", { note: "" })).toMatchObject({ ok: true });
    expect(sent).toEqual([{ url: "/api/inbox/tool_gateway/gw-desk/answer", body: { decision: "approve", digest: "sha256:gw-now" } }]);
  });

  it("reads the 409 of a gateway saved again since as 'Changed since you opened it', and does not post again", async () => {
    const i = await read();
    let posts = 0;
    vi.stubGlobal("fetch", async () => {
      posts += 1;
      return json(CHANGED, 409);
    });
    const o = await answerItem(i, "approve", { note: "" });
    expect(o).toMatchObject({ ok: false, status: 409, conflict: true });
    expect(o.ok ? "" : o.message).toContain("Nothing was approved");
    expect(settled(o)).toBe(true);
    expect(posts).toBe(1);
    expect(textOf(html(createElement(OutcomeLine, { outcome: o, done: "Approved", conflictTitle: "Changed since you opened it (409)" })))).toContain("Changed since you opened it (409)");
  });

  it("is answered alone: answer-many refuses it (one digest per item), so ticking two never offers answering them together", async () => {
    const i = await read();
    const two = [i, { ...i, id: "gw-two" }];
    const opened = new Set(two.map(itemKey));
    expect(batchCheck(two, opened)).toEqual({ ok: false, reason: "A tool gateway is answered on its own." });
  });
});
