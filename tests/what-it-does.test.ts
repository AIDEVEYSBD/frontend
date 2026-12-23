import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { whatItDoes, type AppRow } from "@/components/apps/rows";
import { RecordRows } from "@/components/onboarding/register";
import { registerOf } from "@/lib/api/onboarding";

const reg = (line?: string) => registerOf({ workloads: [{ id: "a", kind: "agent", name: "A", state: "approved", line }] })[0];

describe("what an agent does, on the list and its record", () => {
  it("shows the register's sentence, and says so when none is written", () => {
    expect(renderToStaticMarkup(createElement(RecordRows, { w: reg("Sorts alerts.") }))).toContain("Sorts alerts.");
    expect(renderToStaticMarkup(createElement(RecordRows, { w: reg() }))).toContain("Not written");
  });
  it("takes the agent's own sentence first, then that of the use case it runs", () => {
    const row = (own: string, entry: string) => ({ register: reg(own), entry: { register: reg(entry) } }) as unknown as AppRow;
    expect(whatItDoes(row("Own", "Case"))).toBe("Own");
    expect(whatItDoes(row(" ", "Case"))).toBe("Case");
    expect(whatItDoes(row("", ""))).toBe("");
  });
});
