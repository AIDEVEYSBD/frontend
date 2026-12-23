import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: () => {} }), useSearchParams: () => new URLSearchParams() }));

import { Undeclared } from "@/components/run-agents";
import { OwnOnlyLine } from "@/components/own-only";
import { appsWords } from "@/components/shell/app-shell";
import { StartedBy, startedByOf } from "@/components/started-by";
import { entryWords, isWordless } from "@/lib/entry-words";
import { ownOnlyOf } from "@/lib/own-only";

/** What an app's own person reads on Runs: plain words, and nothing about a role they do not need. */

describe("a row whose words are hidden", () => {
  it("is told from one that has its own, and says what happened", () => {
    expect(isWordless({ kind: "note", title: "note" })).toBe(true);
    expect(isWordless({ kind: "note", title: "Triage begins" })).toBe(false);
    expect(isWordless({ kind: "model.call", title: "model.call", data: { model: "m" } })).toBe(false);
    expect([entryWords("note"), entryWords("model.call"), entryWords("odd.new_kind")]).toEqual(["Step reported", "Asked a model", "Odd new kind"]);
  });
});

describe("an app's own person with no role in Saros", () => {
  it("is named by their app", () => {
    expect(appsWords([{ name: "Desk" }, { name: "Scan", owner: true }])).toBe("Owner of Scan and 1 more");
    expect(appsWords([{ name: "Desk" }])).toBe("On the team of Desk");
    expect(appsWords([])).toBe("");
  });
  it("reads no word about another role, and their count says their apps", () => {
    const own = ownOnlyOf({ said: "You can see only the runs you started and those of your own apps.", who: null, apps: true })!;
    expect(own.whose).toBe("of your apps");
    expect(renderToStaticMarkup(h(OwnOnlyLine, { own }))).not.toContain("Who can give it");
    expect(ownOnlyOf({ said: "x", who: { role: "Access admin", people: [] } })!.whose).toBe("of yours");
  });
});

describe("marks that say what they mean on hover", () => {
  it("an undeclared agent and a starter nobody reported", () => {
    expect(renderToStaticMarkup(h(Undeclared, { a: { name: "sweep", declared: false } }))).toContain("not in the app&#x27;s list of subagents");
    expect(renderToStaticMarkup(h(Undeclared, { a: { name: "sweep", declared: true } }))).toBe("");
    expect(renderToStaticMarkup(h(StartedBy, { value: startedByOf({ kind: null, basis: "not_reported" }) }))).toContain("The app did not say who started this run");
  });
});
