import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";
import { getEvidence, getFrameworkView, getHealth, verifyLedger } from "@/lib/api/assurance";
import { ledgerOf } from "@/lib/api/l9";
import { FailureOrUnserved, failureText } from "@/components/observability-shared";
import { ledgerHeadline } from "@/lib/chain";
import { frameworkLine } from "@/lib/frameworks";

/* W-access-ui-11..14: health, ledger, evidence and frameworks on the merged backend: a door this deployment does not
 * serve reads as not available with its status (never as a failure), and the recorded answers read as they say. */

const root = path.join(__dirname, "..", "..");
const src = (f: string) => readFileSync(path.join(root, f), "utf8");
const text = (node: ReturnType<typeof createElement>) => renderToStaticMarkup(node).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const answer = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "x-request-id": "r1" } }));

describe("W-access-ui-11 / 12 / 13 / 14: a 501 is not available with its status", () => {
  afterEach(() => vi.unstubAllGlobals());
  const cases: [string, string, () => Promise<unknown>][] = [
    ["11 health", "/api/observability/health", () => getHealth({ hours: 24 })],
    ["12 ledger", "/api/ledger/verify", () => verifyLedger({})],
    ["13 evidence", "/api/evidence", () => getEvidence({ control: "c1" } as never)],
    ["14 frameworks", "/api/frameworks/{name}/view", () => getFrameworkView("dora")],
  ];
  for (const [name, door, read] of cases)
    it(`${name}: the page says not available with the door and the status, plainly, never as an error`, async () => {
      vi.stubGlobal("fetch", answer(501, { error: "not built on this deployment" }));
      const e = await read().then(() => null, (x: unknown) => x);
      const line = failureText(e, "GET", door);
      expect(line).toBe(`Not available on this service yet: GET ${door} answered 501.`);
      const html = renderToStaticMarkup(createElement(FailureOrUnserved, { what: "x", message: line }));
      expect(html).toContain("data-unavailable");
      expect(text(createElement(FailureOrUnserved, { what: "x", message: line }))).toBe(line);
    });
  it("the router's own 404 is not served too; a refusal stays the error it is", () => {
    expect(failureText({ status: 404, message: "this service has no address GET /api/evidence" }, "GET", "/api/evidence")).toBe("Not available on this service yet: GET /api/evidence answered 404.");
    expect(failureText(Object.assign(new Error("needs the view permission (403 from GET /api/evidence)"), { status: 403 }), "GET", "/api/evidence")).toBe("needs the view permission (403 from GET /api/evidence)");
  });
  it("each page reads its failures through the one rule", () => {
    for (const f of ["chain", "frameworks", "observability-health", "evidence"]) expect(src(`components/${f}.tsx`), f).toContain("failureText(e, \"GET\"");
  });
});

describe("W-access-ui-12 / 14: recorded merged answers read as they say", () => {
  it("12: a broken chain names its first break; an empty ledger never reads verified", () => {
    const broken = ledgerOf({ valid: false, anchors: 3, runs: 3, breaks: [{ run_id: "r2", seq: 4, why: "hash differs" }], counts: { unanchored: 0, unchained: 0 } });
    expect(ledgerHeadline(broken)).toMatchObject({ title: "The ledger does not verify", tone: "err" });
    const empty = ledgerOf({ valid: true, anchors: 0, runs: 0, breaks: [], counts: { unanchored: 0, unchained: 0 } });
    expect(ledgerHeadline(empty).title).toBe("Nothing anchored in this view");
    expect(ledgerHeadline(empty).tone).not.toBe("ok");
  });
  it("14: a framework with no mapped clause says so", () => {
    expect(frameworkLine({ obligations: [], kind: "law", short: "DPDP", why: "" } as never)).toBe("no obligations mapped");
  });
});
