import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TermsFacts, TermsSummary } from "@/components/onboarding/terms";
import { termsOf, type Terms } from "@/lib/api/terms";

// Deck items 92 and 21: a workload against what its use case asks, as workloads/terms.py `standing` answers it.
const BODY = {
  terms: {
    use_case: { id: "uc-1", name: "Code review" },
    tier: { tier: "L5", name: "Full", judged: true, why: "", missing: ["eval_suite"], requires: [
      { requirement: "owner", title: "A named owner", met: true, detail: "ada answers for it" },
      { requirement: "eval_suite", title: "An evaluation suite", met: false, detail: "no evaluation set is registered for it" },
      { requirement: "attestation_30d", title: "Owner attestation every 30 days", met: null, detail: "due within 30 days of the approval" },
    ] },
    gates: [{ gate: "Release", held: true, detail: "its write calls wait for soc_lead", record: { threshold: "any finding rated high" } }],
    lacks: ['L5 asks for "an evaluation suite": no evaluation set is registered for it'],
  },
};
const html = (t: Terms) => renderToStaticMarkup(createElement(TermsSummary, { terms: t })) + renderToStaticMarkup(createElement(TermsFacts, { terms: t }));

describe("a workload against its use case", () => {
  it("shows met, missing and not applicable apart, and the threshold as a record", () => {
    const out = html(termsOf(BODY) as Terms);
    expect(out).toContain("Would not be approved now");
    expect(out).toContain("It keeps running.");
    expect(out.match(/>Met</g)).toHaveLength(1);
    expect(out.match(/>Missing</g)).toHaveLength(1);
    expect(out.match(/>Not applicable yet</g)).toHaveLength(1);
    expect(out).toContain("Recorded, not enforced: threshold any finding rated high");
  });

  it("reads no tier as Not set, never as a tier or as met", () => {
    const t = termsOf({ terms: { ...BODY.terms, tier: { tier: "Not set", name: "", judged: false, requires: [], why: "its use case 'Code review' has no tier set" }, gates: [], lacks: [] } }) as Terms;
    const out = html(t);
    expect(out).toContain("Not set");
    expect(out).toContain("No tier is set, so no control is asked of it");
    expect(out).not.toContain(">Met<");
  });

  it("tells a service that does not say from a workload with no approved version", () => {
    expect(termsOf({})).toBe("absent");
    expect(termsOf({ terms: null })).toBeNull();
  });

  it("says Not set apart from None, and names a refused tool while the workload keeps running", () => {
    const withBoundary = (b: object) => html(termsOf({ terms: { ...BODY.terms, boundary: b } }) as Terms);
    const unset = withBoundary({ safety: "Not set", ot: "Not set", refused: null });
    expect(unset).toContain("Tool servers reaching safety systems: Not set; OT: Not set.");
    expect(unset).toContain("only the servers&#x27; own tags are checked");
    expect(withBoundary({ safety: "None", ot: "None", refused: null })).not.toContain("own tags are checked");
    expect(withBoundary({ safety: "plant", ot: "None", refused: "'plant.tag' may not be granted: the tool server 'plant' reaches a safety system" })).toContain("Its calls of this tool are refused: &#x27;plant.tag&#x27;");
    expect(html(termsOf(BODY) as Terms)).not.toContain("Tool servers");
  });
});
