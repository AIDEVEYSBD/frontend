import { describe, expect, it, vi } from "vitest";
import { createElement, type ReactElement } from "react";

vi.mock("@/components/drill", () => import("./support"));

import { answeredOf, viaLabel } from "@/components/inbox/model";
import { answeredReadOf, type AnsweredRead } from "@/lib/api/approvals-ui";
import { DataState } from "@/components/shell/states";
import type { Resource } from "@/components/shell/resource";
import type { ApiError } from "@/lib/api/http";
import { AnsweredTable } from "@/components/inbox/answered";
import { html, textOf } from "./support";

/** Row 43: the How column on answered items, from the service's `via` (approvals/answered.py, requests.py). */

const at = "2026-12-18T04:00:00Z";
const row = (id: string, extra: Record<string, unknown>) => ({ kind: "gate", id, title: id, answered_by: { name: "Second Admin" }, answered_at: at, approved: true, ...extra });

describe("how an answer was given", () => {
  it("reads each word the service sends", () => {
    const items = answeredOf([
      row("ar-console", { via: "console" }),
      row("ar-link", { via: "link" }),
      row("ar-deadline", { via: "deadline", approved: false, state: "expired" }),
      row("ar-withdrawn", { via: "workload", state: "withdrawn" }),
      { ...row("r1:4", { via: "person", run: "r1" }), kind: "run_gate" },
      { ...row("r2:4", { via: "link", run: "r2" }), kind: "run_gate" },
    ]);
    expect(items.map((a) => [a.id, viaLabel(a.via)])).toEqual([
      ["ar-console", "In the console"],
      ["ar-link", "Through a signed link"],
      ["ar-deadline", "By timeout, nobody answered"],
      ["ar-withdrawn", "Withdrawn by the workload"],
      ["r1:4", "Not through a link"],
      ["r2:4", "Through a signed link"],
    ]);
    expect(viaLabel("resume")).toBe("By resuming the run");
    expect(viaLabel("some_new_way")).toBe("some new way");
  });

  it("a missing via is not recorded, never a guess", () => {
    const items = answeredOf([row("pc-1", { kind: "policy_change" }), row("ar-null", { via: null }), row("ar-num", { via: 3 }), row("ar-blank", { via: " " })]);
    expect(items.map((a) => viaLabel(a.via))).toEqual(["not recorded", "not recorded", "not recorded", "not recorded"]);
  });

  it("the answered table has a How column", () => {
    const items = answeredReadOf({ items: [row("ar-link", { via: "link" }), row("pc-1", { kind: "policy_change" })] }).items;
    const m = html(createElement(AnsweredTable, { items }));
    expect(m).toContain(">How</th>");
    const text = textOf(m);
    expect(text).toContain("Through a signed link");
    expect(text).toContain("not recorded");
  });

  it("a failed read of the answered listing shows the failure, no rows and no empty line", () => {
    const failed: Resource<AnsweredRead> = { status: "error", data: undefined, error: { text: "GET /api/inbox answered 403: you may not read answered items", status: 403 } as ApiError, refreshing: false, reload() {} };
    // DataState holds no state of its own: called as a function, it returns what the Answered view draws.
    const shown = DataState<AnsweredRead>({ resource: failed, what: "Answered approvals", empty: "Nothing was answered yet", isEmpty: (d) => d.items.length === 0, children: (d) => createElement(AnsweredTable, { items: d.items }) });
    const m = html(shown as ReactElement);
    expect(m).toContain('data-state="error"');
    expect(textOf(m)).toContain("you may not read answered items");
    expect(m).not.toContain(">How</th>");
    expect(textOf(m)).not.toContain("Nothing was answered");
  });
});
