/**
 * The subagents card on an app's Connect page and record: what is in force, what waits and who can approve it, the names its calls carry,
 * and the list a change sends. The service checks every rule again (tests/connect/test_subagents.py in the backend).
 */
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Subagents, SubagentsBody, callsText, approverWords, beforeWords, changeWords, sentWords } from "@/components/connect/subagents";
import { changesOf, nameProblem, parentsFor, put, trimmed, without, type Declared, type DeclaredView } from "@/lib/api/connect-subagents";

const LIST: Declared[] = [{ name: "discovery", title: "Discovery", purpose: "Finds the files" }, { name: "sweep", parent: "discovery" }];
const view = (over: Partial<DeclaredView> = {}): DeclaredView => ({ holds: true, why: "", may: true, in_force: LIST, stored: LIST, base: "b", waiting: [], seen: [{ name: "sweep", model_calls: 3, tool_calls: 0, refused: 0, last_seen: null }, { name: "judge", model_calls: 1, tool_calls: 0, refused: 0, last_seen: null }], seen_days: 90, last: null, ...over });
const change = { id: "chg-1", kind: "change" as const, subagents: [...LIST.slice(0, 1), { name: "judge" }], asked_by: "Ada <ada@example.com>", asked_at: "2026-12-23T00:00:00Z", reason: "new stage", approvers: ["Grace", "Alan"], yours: true };
const draw = (v: DeclaredView) => renderToStaticMarkup(h(SubagentsBody, { reference: "one", view: v, onView: () => {}, onAgain: () => {} }));

describe("sending a change says what really happens", () => {
  it("before: at once, or who approves, or only what always holds", () => {
    expect(beforeWords({ in_force: true, approvers: [] })).toMatch(/^It is in force as soon as you send it\./);
    expect(beforeWords({ in_force: false, approvers: ["Grace"] })).toMatch(/^It waits for approval\. Can approve: Grace\./);
    expect(beforeWords(undefined)).toMatch(/^It is in force once it is approved\./);
  });
  it("after: from the service's answer", () => {
    expect(sentWords(view())).toBe("In force now");
    expect(sentWords(view({ waiting: [change] }))).toBe("Waits for approval. Can approve: Grace, Alan.");
  });
});

describe("the subagents card", () => {
  it("says what is in force, that listing gives no rights, and offers only the names not listed", () => {
    const html = draw(view());
    expect(html).toContain("it gives no rights");
    expect(html).toContain("Usually started by Discovery");
    expect(html).toContain('aria-label="Add judge to the list"');
    expect(html).not.toContain('aria-label="Add sweep to the list"');
    expect(html).not.toContain("Not sent yet");
    expect(html).not.toContain('data-v="primary"');
  });
  it("while a change waits: says what it does, who asked, who can approve, and lets nobody edit", () => {
    const html = draw(view({ waiting: [change] }));
    expect(html).toContain("Adds judge. Removes sweep.");
    expect(html).toContain("Asked by Ada");
    expect(html).toContain("Can approve: Grace, Alan.");
    expect(html).toContain("Take it back");
    expect(html).not.toContain("Seen but not listed");
    expect(html).not.toContain("Add a subagent");
    expect(html).not.toContain("Actions for");
    expect(draw(view({ waiting: [{ ...change, yours: false }] }))).not.toContain("Take it back");
  });
  it("offers no change to someone who may only read", () => {
    const html = draw(view({ may: false }));
    expect(html).not.toContain("Add");
    expect(html).not.toContain("Actions for");
  });
  it("shows a list that waits with the app's first approval as waiting, never as in force", () => {
    const html = draw(view({ in_force: [], waiting: [{ ...change, id: "", kind: "first", subagents: LIST }] }));
    expect(html).toContain("waits for its first approval");
    expect(html).toContain('aria-label="Subagents waiting with the app"');
    expect(html).not.toContain('aria-label="Subagents in force"');
    expect(html).toContain("Add a subagent");
  });
  it("tells the last answer with its reason", () => {
    expect(draw(view({ last: { id: "x", outcome: "refused", by: "Grace", at: null, why: "names are not final" } }))).toMatch(/refused<\/b> by Grace: names are not final/);
  });
  it("puts more than five behind More, in both lists", () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ name: `agent-${i}` }));
    const html = draw(view({ in_force: many, stored: many, seen: many.map((m) => ({ name: `new-${m.name}`, model_calls: 1, tool_calls: 0, refused: 0, last_seen: null })) }));
    expect(html).toContain("More subagents (3)");
    expect(html).toContain("More names (3)");
    expect(html).not.toContain(">agent-6<");
  });
  it("says why when there is no list to hold, what fills an empty one, and is not drawn for a sign-in app", () => {
    expect(draw(view({ holds: false, why: "This agent was built in Saros.", in_force: [], seen: [] }))).toContain("This agent was built in Saros.");
    expect(draw(view({ in_force: [], stored: [], seen: [] }))).toContain("None listed, and no call has named one.");
    expect(renderToStaticMarkup(h(Subagents, { reference: "app:casedesk" }))).toBe("");
  });
  it("says so when nobody can approve", () => {
    expect(approverWords([])).toContain("Nobody can approve it yet");
    expect(approverWords(["A", "B", "C", "D"])).toBe("Can approve: A, B, C and 1 more.");
  });

  it("says 'you' to a reader the service lists, and names only the others", () => {
    const me = { name: "Grace", email: "grace@example.com" };
    expect(approverWords(["Grace", "Alan"], me)).toBe("You can approve it, or: Alan.");
    expect(approverWords(["Grace"], me)).toBe("You can approve it.");
    expect(approverWords(["Alan"], me)).toBe("Can approve: Alan.");
  });
});

describe("the list a change sends", () => {
  it("refuses a bad or repeated name in words", () => {
    expect(nameProblem("Sweep", [])).toContain("small letters");
    expect(nameProblem("sweep", LIST)).toContain("already");
    expect(nameProblem("", [])).toContain("name");
    expect(nameProblem("judge", LIST)).toBe("");
  });
  it("offers no parent that would make a loop", () => {
    expect(parentsFor("discovery", [...LIST, { name: "fix", parent: "sweep" }, { name: "judge" }]).map((a) => a.name)).toEqual(["judge"]);
    expect(parentsFor("", LIST).map((a) => a.name)).toEqual(["discovery", "sweep"]);
  });
  it("carries a new name down to who sat under the old one, and clears it when it goes", () => {
    expect(put(LIST, "discovery", { name: "find" })).toEqual([{ name: "find" }, { name: "sweep", parent: "find" }]);
    expect(without(LIST, "discovery")).toEqual([{ name: "sweep" }]);
  });
  it("leaves empty parts out, and says what changed", () => {
    expect(trimmed({ name: " a ", title: " ", purpose: " P ", parent: undefined })).toEqual({ name: "a", purpose: "P" });
    expect(changesOf(LIST, LIST)).toEqual([]);
    expect(changeWords(changesOf(LIST, [{ name: "discovery" }, { name: "judge" }]))).toBe("Adds judge. Changes discovery. Removes sweep.");
  });
  it("counts calls as a run does, the refused ones apart", () => {
    const of = (model_calls: number, tool_calls: number, refused: number) => callsText({ name: "a", model_calls, tool_calls, refused, last_seen: null });
    expect(of(4, 0, 6)).toBe("4 model calls, 6 refused");
    expect(of(1, 2, 0)).toBe("1 model call, 2 tool calls");
    expect(of(0, 0, 0)).toBe("0 model calls");
  });
});
