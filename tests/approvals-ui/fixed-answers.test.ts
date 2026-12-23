import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { readFileSync } from "node:fs";

/**
 * The answer buttons sit in the dialog's footer, which never scrolls away, and the screening line says nothing is on before the
 * mode is chosen. Laid out by the browser, so what is held here is where each part is put.
 */
vi.mock("@/components/drill", async () => {
  const { createElement: h } = await import("react");
  return { DrillModal: (p: { children?: never; foot?: never }) => h("div", null, h("main", null, p.children), h("footer", null, p.foot)) };
});

import { BatchDialog, GovernanceDialog, RequestFormDialog, WorkloadHoldDialog } from "@/components/inbox/answer-dialog";
import { ruleLines } from "@/components/inbox/request-facts";
import { html, noop, served, textOf } from "./support";

const parts = (out: string) => ({ body: out.slice(out.indexOf("<main>"), out.indexOf("</main>")), foot: out.slice(out.lastIndexOf("<footer>")) });
const agent = served("workload", "a", { can_answer: true, decisions: ["approve", "reject", "request_changes"], detail: { digest: "sha256:abc", workload_kind: "agent", policy: { model: "m" } } });

describe("Approve and Refuse stay visible", () => {
  it("are in the footer, not in the scrolling content, for every dialog that answers", () => {
    const g = parts(html(createElement(GovernanceDialog, { item: agent, ...noop })));
    for (const label of ["Request changes", "Refuse", "Approve"]) {
      expect(g.foot, label).toMatch(new RegExp(`>${label}<`));
      expect(g.body, label).not.toMatch(new RegExp(`<button[^>]*>${label}<`));
    }
    expect(textOf(g.foot)).toContain("Choose Monitor and alert or Enforce first.");
    expect(textOf(parts(html(createElement(BatchDialog, { items: [agent], ...noop }))).foot)).toMatch(/Refuse 1 Approve 1/);
    expect(textOf(parts(html(createElement(RequestFormDialog, { item: served("approval_request", "r", { detail: { shape: "form", fields: [] } }), ...noop }))).foot)).toMatch(/Refuse.*Submit/);
    expect(textOf(parts(html(createElement(WorkloadHoldDialog, { item: served("workload_budget_hold", "h"), ...noop }))).foot)).toMatch(/Keep the limit.*Raise/);
  });

  it("the footer is outside the part that scrolls, and wraps on a phone", () => {
    const src = readFileSync("components/drill.tsx", "utf8");
    expect(src).toMatch(/min-h-0 grow overflow-y-auto[^>]*>\s*<PartBoundary>\{children\}<\/PartBoundary>\s*<\/div>/);
    expect(src).toMatch(/<footer className="flex shrink-0 flex-wrap/);
  });
});

describe("the screening line follows the choice", () => {
  const line = (mode?: "" | "monitor" | "enforce") => ruleLines("agent", { model: "m" }, null, false, mode).find((l) => l.k === "Screening")?.lines;
  it("says who decides before a choice, and what the choice means after", () => {
    expect(line("")).toEqual(["Decided by the mode you choose"]);
    expect(line()).toEqual(["Decided by the mode the approver chooses"]);
    expect(line("monitor")).toEqual(["Records and alerts, never stops a call"]);
    expect(line("enforce")).toEqual(["Every check can stop a call"]);
    const t = textOf(html(createElement(GovernanceDialog, { item: agent, ...noop })));
    expect(t).toContain("Screening Decided by the mode you choose");
    expect(t).not.toMatch(/every check/i);
  });
});
