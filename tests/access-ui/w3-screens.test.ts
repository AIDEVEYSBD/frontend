import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";
import { readShownEvidence, readShownHealth, withheldOut } from "@/lib/api/access-ui";
import { evidencePackOf, healthOf } from "@/lib/api/assurance";
import { HealthView } from "@/components/observability-health";
import { EvidencePackView } from "@/components/evidence";
import { WITHHELD_LINE } from "@/components/access/withheld";
import { decisionLine, stampLine } from "@/lib/evidence";
import * as words from "@/lib/assurance-words";

/* Wave 3 (wave3/work/access-ui.md): screens over answers recorded from the owning backend team's own code. */

const root = path.join(__dirname, "..", "..");
const fixture = (f: string) => JSON.parse(readFileSync(path.join(root, "tests/access-ui/fixtures", f), "utf8"));
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const html = (node: ReturnType<typeof createElement>) => renderToStaticMarkup(node);
const count = (s: string, sub: string) => s.split(sub).length - 1;

describe("W3-access-ui-02: withheld fields on platform health and evidence (recorded by observability's routes as a view-only person)", () => {
  afterEach(() => vi.unstubAllGlobals());
  const W = fixture("withheld-screens.json");

  it("the recorded answers carry the marker where the screens draw text", () => {
    expect(W.health.runs.latest_failures[0].error).toEqual({ withheld: "needs replay.read" });
    expect(W.health.alerts.items.some((a: { detail: unknown }) => typeof a.detail === "object")).toBe(true);
    expect(W.evidence.firings.every((f: { detail: unknown }) => typeof f.detail === "object")).toBe(true);
    expect(W.evidence.decisions[0].note).toEqual({ withheld: "needs replay.read" });
  });

  it("guard: the shared mappers alone write the marker as \"[object Object]\" (why the screens read through readShown*)", () => {
    expect(healthOf(W.health).runs.latest_failures[0].error).toBe("[object Object]");
    expect(evidencePackOf(W.evidence).firings[0].detail).toBe("[object Object]");
  });

  it("platform health: no throw, no [object Object], the one line once", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(200, W.health)));
    const shown = await readShownHealth({ hours: 24 });
    expect(shown.withheld).toBe(true);
    const page = html(createElement(HealthView, { h: shown.health, withheld: shown.withheld }));
    expect(page).not.toContain("[object Object]");
    expect(count(page, WITHHELD_LINE)).toBe(1);
    expect(page).toContain(W.run);
  });

  it("evidence: a firing's withheld detail and a gate's withheld note: no [object Object], the one line once", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(200, W.evidence)));
    const shown = await readShownEvidence({ control: "AF-AC-01" });
    expect(shown.withheld).toBe(true);
    const page = html(createElement(EvidencePackView, { pack: shown.pack, withheld: shown.withheld }));
    expect(page).not.toContain("[object Object]");
    expect(count(page, WITHHELD_LINE)).toBe(1);
    // The run page's decision line leaves a withheld note out (it was written into the string as "[object Object]").
    const line = decisionLine({ ...W.evidence.decisions[0] });
    expect(line.startsWith("Approved by aud@example.com ")).toBe(true);
    expect(line).not.toMatch(/object|withheld/);
    expect(decisionLine({ ...W.evidence.decisions[0], note: "kept for audit" })).toMatch(/: kept for audit$/);
  });

  it("mutation: the raw answer handed to the views draws \"[object Object]\" and no line, so the tests above fail on it", () => {
    const raw = html(createElement(HealthView, { h: healthOf(W.health) }));
    expect(raw).toContain("[object Object]");
    expect(count(raw, WITHHELD_LINE)).toBe(0);
  });

  it("an answer without the marker reads as it is, with no line", () => {
    const clean = { runs: { latest_failures: [{ run: "r1", error: "boom" }] } };
    expect(withheldOut(clean)).toEqual({ body: clean, withheld: false });
  });
});

describe("W3-access-ui-20: a decision read from the hash chain says so, in one wording", () => {
  it("chained, agreeing: Read from the hash chain; disagreeing: the chain's; not chained: outside the chain", () => {
    expect(stampLine({ chained: true, disagrees: [] })).toBe("Read from the hash chain");
    expect(stampLine({ chained: true, disagrees: [{ field: "by", record: "a", chain: "b" }] })).toBe("The record's copy disagrees with the chain on by: this is the chain's");
    expect(stampLine({ chained: false, disagrees: [] })).toBe("Controls stamped on the record, outside the chain");
  });
  it("the evidence page and the run page use the one function (no second copy in assurance-words)", () => {
    expect(words.stampLine).toBe(stampLine);
    expect(words.decisionLine).toBe(decisionLine);
  });
});
