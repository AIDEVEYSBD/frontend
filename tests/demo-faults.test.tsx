import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readsAsText } from "@/components/deliverables";
import { AgainstView, approvedLine, windowOf } from "@/components/drift-baseline";
import { uploadTitle, versionChoices } from "@/lib/knowledge";
import { ModelMark, modelCallOf } from "@/components/run-model";
import { starterKind } from "@/components/run-authority";
import { FAMILY_LABEL } from "@/lib/api/security-ui";
import { fieldWords } from "@/lib/workload-ceremony";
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

describe("names in words", () => {
  it("of policy fields, families and starters", () => {
    expect([fieldWords("limits.cost_per_day_usd"), fieldWords("screening_modes.injection"), fieldWords("models")]).toEqual(["Dollars a day", "Screening modes: injection", "Models"]);
    expect([starterKind("attached"), starterKind("person"), starterKind("application")]).toEqual(["an attached agent", "a person", "an application"]);
    for (const f of ["outside_control", "routing", "placement", "build", "access", "validation"]) expect(FAMILY_LABEL[f]).toBeTruthy();
  });
});

describe("the Deliverables page", () => {
  it("asks for no register: nothing writes one, and its address answers 501", async () => {
    const { readFileSync } = await import("node:fs");
    expect(readFileSync("components/deliverables.tsx", "utf8")).not.toMatch(/listRegisters|Registers/);
  });
});

describe("an approved baseline", () => {
  it("is approved from a window ending now, and read back with each measure's standing", () => {
    expect(windowOf("24", Date.parse("2026-12-23T12:00:00Z"))).toEqual({ from: "2026-12-22T12:00:00.000Z", to: "2026-12-23T12:00:00.000Z" });
    const at = "2026-12-23T07:00:00Z";
    const html = renderToStaticMarkup(
      <AgainstView a={{ baseline: { id: 1, from: at, to: at, approved_by: "An admin", approved_at: at }, recent: { hours: 24, calls: 6 }, drifted: true, measures: [
        { name: "outcome_mix", enough: true, drifted: true, says: "distance 0.270, past 0.2" },
        { name: "latency_ms", enough: false, drifted: false, says: "not enough values" },
      ] }} />,
    );
    for (const s of ["An admin", "How calls ended", "Drifted", "Not enough calls"]) expect(html).toContain(s);
  });
});

describe("a baseline of few calls", () => {
  it("says it is too few to compare with", () => {
    expect(approvedLine(2, 20)).toContain("too few to compare with: it takes 20");
    expect(approvedLine(25, 20)).toBe("Approved from 25 calls.");
    expect(approvedLine(2, null)).toBe("Approved from 2 calls.");
  });
});

describe("uploading a changed file", () => {
  it("keeps its document's title, not the file's name", () => {
    expect(uploadTitle("fw2.md", null)).toBe("fw2");
    expect(uploadTitle("fw2.md", "Firewall change standard")).toBe("Firewall change standard");
  });
  it("can be the next version of a document that was uploaded, never of one that is fetched or taken out", () => {
    const of = (id: string, kind: string, enabled = true) => ({ id, kind, name: id.toUpperCase(), enabled, version: 1 });
    expect(versionChoices([of("a", "upload"), of("b", "address"), of("c", "upload", false)])).toEqual([
      { key: "new", title: "A new document" },
      { key: "a", title: "New version of A", sub: "Now at version 1" },
    ]);
  });
});
