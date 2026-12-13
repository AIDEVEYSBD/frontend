import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { readFileSync } from "node:fs";

vi.mock("@/components/drill", () => import("./support"));

/* W3-approvals-ui-24: the exception register (GET /api/approvals/exceptions, approvals/answered.py `exceptions`) as a view
   of /approvals: each `overrode` kind in one line, a modal per row, "None you can see" on an empty scoped answer. */

import { ExceptionDialog, ExceptionsTable, EXCEPTIONS_PATH, exceptionsOf, overrodeLine } from "@/components/inbox/exceptions";
import { DataState, NONE_YOU_CAN_SEE } from "@/components/shell/states";
import { html, textOf } from "./support";

/** The answer built field for field as `exceptions()` builds it. */
const SERVED = {
  exceptions: [
    { kind: "budget_hold", id: "ar-h1", title: "Claims bot reached its daily cost limit", workload: "claims-bot", answered_by: { name: "Lead", email: "lead@example.com" }, answered_at: "2026-12-11T09:00:00Z", approved: true, digest: "sha256:h", answered_as: null, source_path: "/api/approvals/requests/ar-h1", overrode: { kind: "limit", metric: "cost_per_day", limit: 25, raised_to: 40, until: "2026-12-12T09:00:00Z" }, note: "quarter end" },
    { kind: "routing", id: "ar-r1", title: "Routing rule rr-eu-only refused a call of claims-bot: model outside the region", workload: "claims-bot", answered_by: { name: "Lead" }, answered_at: "2026-12-11T08:00:00Z", approved: true, digest: "sha256:r", answered_as: null, source_path: "/api/approvals/requests/ar-r1", overrode: { kind: "routing_rule", rule: "rr-eu-only", reason: "model outside the region" }, note: null },
    { kind: "gate", id: "ar-g1", title: "Pay the claim?", workload: "claims-bot", answered_by: { name: "Platform Admin" }, answered_at: "2026-12-11T07:00:00Z", approved: true, digest: "sha256:g", answered_as: "platform_admin_override", source_path: "/api/approvals/requests/ar-g1", overrode: { kind: "approver_rule", what: "a platform admin answered in place of the named approver role" }, note: null },
  ],
  count: 3,
  scoped: false,
};

describe("the exception register (W3-approvals-ui-24)", () => {
  it("reads the served shape and says each overrode kind in one line", () => {
    expect(EXCEPTIONS_PATH).toBe("/api/approvals/exceptions?limit=200");
    const rows = exceptionsOf(SERVED);
    expect(rows.map((r) => overrodeLine(r.overrode))).toEqual([
      expect.stringMatching(/^Limit cost per day raised from 25 to 40 until /),
      "Routing rule rr-eu-only let through: model outside the region",
      "A platform admin answered in place of the named approver role",
    ]);
    const m = html(createElement(ExceptionsTable, { rows }));
    expect(m.match(/data-exception="/g)).toHaveLength(3);
    expect(textOf(m)).not.toContain("[object Object]");
  });

  it("a row's modal shows what it overrode, who, when, the digest and the note", () => {
    const [hold, , gate] = exceptionsOf(SERVED);
    const t = textOf(html(createElement(ExceptionDialog, { row: hold, onClose() {} })));
    expect(t).toContain("Overrode Limit cost per day raised from 25 to 40");
    expect(t).toContain("By Lead");
    expect(t).toContain("Digest sha256:h");
    expect(t).toContain("Note quarter end");
    expect(textOf(html(createElement(ExceptionDialog, { row: gate, onClose() {} })))).toContain("Platform-admin override");
  });

  it("an empty scoped answer says None you can see", () => {
    const resource = { status: "ok" as const, data: exceptionsOf({ exceptions: [], count: 0, scoped: true }), error: null, scoped: true, refreshing: false, reload() {} };
    // DataState's children is a render function in its props type, so it goes in the props.
    const props = { resource: resource as never, empty: "No exception was approved", isEmpty: (r: unknown) => (r as unknown[]).length === 0, children: () => null };
    const m = html(createElement(DataState, props));
    expect(textOf(m)).toContain(NONE_YOU_CAN_SEE.replace(/\.$/, ""));
  });

  it("is reachable from /approvals as a view", () => {
    const src = readFileSync("components/inbox/inbox-page.tsx", "utf8");
    expect(src).toContain('{ value: "exceptions", label: "Exceptions"');
    expect(src).toContain('{view === "exceptions" && <ExceptionsView />}');
    expect(readFileSync("components/inbox/exceptions.tsx", "utf8")).toContain('empty="No exception was approved"');
  });
});
