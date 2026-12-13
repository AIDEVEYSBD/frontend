import { describe, expect, it } from "vitest";
import { isOpenPage } from "@/lib/route-policy";

// Which pages stand alone, without the console's chrome (components/shell/app-shell.tsx reads isOpenPage). Layout only: the
// service decides every /api request.
describe("pages without the console's chrome", () => {
  it("the SSO refusal page stands alone, so a person with no console role sees its card, not the no-role screen (qe-journeys request 25)", () => {
    expect(isOpenPage("/sso/denied")).toBe(true);
  });

  it("only the named pages and prefixes stand alone; console pages and API paths keep the chrome", () => {
    for (const p of ["/", "/login", "/no-access", "/answer/abc"]) expect(isOpenPage(p), p).toBe(true);
    for (const p of ["/sso", "/sso/denied/x", "/sso/other", "/control", "/guardrails/alerts", "/api/sso/denied"]) expect(isOpenPage(p), p).toBe(false);
  });
});
