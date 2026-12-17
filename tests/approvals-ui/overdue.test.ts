import { describe, expect, it } from "vitest";
import { counts, isOverdue, overdueFigure, serviceItems, type InboxItem } from "@/components/inbox/model";
import { overdueGroups } from "@/components/inbox/groups";
import { emptyTitle } from "@/components/inbox/inbox-page";

/** Row 41: Overdue is a filter of the inbox, not only a figure. */

const served = (kind: string, id: string, extra: Record<string, unknown> = {}): InboxItem => serviceItems([{ kind, id, title: id, can_answer: true, ...extra }])[0];
const NOW = Date.parse("2026-12-18T05:00:00Z");
const late = served("run_gate", "late", { deadline: "2026-12-18T04:00:00Z" });
const lateOthers = served("policy_change", "pc-late", { can_answer: false, why_not: "You proposed it.", deadline: "2026-12-18T04:59:59Z" });
const due = served("run_gate", "due", { deadline: "2026-12-18T05:30:00Z" });
const none = served("peer", "p1");
const all = [late, lateOthers, due, none];
const keepAll = () => true;

describe("overdue items", () => {
  it("is overdue only once a sent deadline has passed", () => {
    expect(isOverdue(late, NOW)).toBe(true);
    expect(isOverdue(served("run_gate", "x", { deadline: "2026-12-18T05:00:00Z" }), NOW)).toBe(true);
    expect(isOverdue(due, NOW)).toBe(false);
    expect(isOverdue(none, NOW)).toBe(false);
    expect(isOverdue(served("run_gate", "bad", { deadline: "not a time" }), NOW)).toBe(false);
  });

  it("the Overdue view lists overdue items, yours and others', and nothing else", () => {
    expect(overdueGroups(all, NOW, keepAll).map((g) => g.items[0].id)).toEqual(["late", "pc-late"]);
    expect(overdueGroups(all, NOW, (i) => i.kind === "policy_change").map((g) => g.key)).toEqual(["policy_change:pc-late"]);
  });

  it("the view, the chip and the figure agree", () => {
    expect(counts(all, NOW).overdue).toBe(2);
    expect(overdueFigure({ failure: "", items: all }, "", NOW)).toBe(2);
  });

  it("an inbox with nothing overdue says so, after a read that succeeded", () => {
    expect(overdueGroups([due, none], NOW, keepAll)).toEqual([]);
    expect(overdueFigure({ failure: "", items: [due, none] }, "", NOW)).toBe(0);
    expect(emptyTitle("overdue", false, true)).toBe("Nothing is overdue");
    expect(emptyTitle("overdue", true, false)).toBe("None you can see");
  });

  it("a failed or missing read shows no figure, never a zero", () => {
    expect(overdueFigure(null, "", NOW)).toBeUndefined();
    expect(overdueFigure({ failure: "GET /api/inbox answered 403: you may not read the inbox", items: [] }, "", NOW)).toBeUndefined();
    expect(overdueFigure({ failure: "", items: all }, "The service did not answer", NOW)).toBeUndefined();
  });
});
