import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readsAsText } from "@/components/deliverables";
import { ModelMark, modelCallOf } from "@/components/run-model";
import { WorkloadRows, roomWorkloadsOf } from "@/components/security/room-workloads";

/** What a person met while trying the 60 features on the sandbox (2026-12-23). */

const rooms = roomWorkloadsOf({ workloads: [{ id: "scan", kind: "agent", name: "Scan", byWindow: {} }, { id: "desk", kind: "application", name: "Desk", byWindow: {} }] })!;

describe("the estate list", () => {
  it("ticks attached agents for a fleet action, and never an application", () => {
    const html = renderToStaticMarkup(<WorkloadRows workloads={rooms} win="24h" onOpen={vi.fn()} selected={new Set(["scan"])} onSelect={vi.fn()} held={{ scan: { mode: "pause", reason: "checking" } }} />);
    expect(html).toContain('aria-label="Select Scan"');
    expect(html).not.toContain('aria-label="Select Desk"');
    expect(html).toContain("Paused");
  });
});

describe("a model call's row", () => {
  it("names the connection only when its id says something", () => {
    const mark = (provider: string) => renderToStaticMarkup(<ModelMark m={modelCallOf({ data: { model: "gemini", provider } })} />);
    expect(mark("conn-ebc697ff1fb7")).not.toContain("conn-");
    expect(mark("vertex")).toContain("on vertex");
  });
});

describe("reading a deliverable on the page", () => {
  it("is offered for text files only", () => {
    expect(["report.md", "rows.csv", "out.sarif", "a.JSON"].every(readsAsText)).toBe(true);
    expect(["report.pdf", "deck.pptx", "page.html", "file"].some(readsAsText)).toBe(false);
  });
});
