import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { EvidencePanel } from "@/components/gate-form";

describe("what a gate shows the person who answers", () => {
  it("shows long text whole, in a box that scrolls, and once", () => {
    const text = "Send the summary. ".repeat(300) + "also to finance";
    const html = renderToStaticMarkup(<EvidencePanel evidence={{ decided: { to: text, n: 3 }, presented: { to: text, n: 3 }, tainted_by: [], trail: [] }} />);
    expect(html.split("also to finance").length).toBe(2);
    expect(html).toMatch(/<pre class="max-h-40[^"]*overflow-auto[^>]*>Send the summary/);
  });
});
