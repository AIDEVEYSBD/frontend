import { describe, expect, it } from "vitest";
import { SECURITY_PAGES, inForceDestination } from "@/components/security/area";

/** The Security area's pages and the old In force address (decision W-security-ui-22, contracts/12 §1). */

describe("security navigation", () => {
  it("the Security header uses the tab ids asked of shell, Alerts first, one In force page", () => {
    expect(Object.keys(SECURITY_PAGES)).toEqual(["alerts", "detections", "watch", "screening", "inforce"]);
    expect(Object.values(SECURITY_PAGES).map((p) => p.href)).toEqual(["/guardrails/alerts", "/guardrails/detections", "/guardrails/watch", "/guardrails/screening", "/guardrails/in-force"]);
    expect(Object.values(SECURITY_PAGES).filter((p) => /in force/i.test(p.title))).toHaveLength(1);
  });

  it("/observability/controls follows the recorded decision: no agent goes to /guardrails/in-force, ?agent= stays the per-agent panel", () => {
    expect(inForceDestination(null)).toBe("/guardrails/in-force");
    expect(inForceDestination("")).toBe("/guardrails/in-force");
    expect(inForceDestination("triage")).toBeNull();
  });
});

describe("a server route calls only server-callable code", () => {
  it("/observability/controls takes its redirect from a module with no \"use client\" (it fell over with React error 441)", async () => {
    const fs = await import("node:fs");
    const page = fs.readFileSync("app/observability/controls/page.tsx", "utf8");
    expect(page).not.toMatch(/^\s*["']use client["']/);
    const from = page.match(/import \{[^}]*\binForceDestination\b[^}]*\} from "@\/([^"]+)"/)?.[1];
    expect(from).toBe("components/security/pages");
    expect(fs.readFileSync(`${from}.ts`, "utf8")).not.toMatch(/^\s*["']use client["']/);
  });
});
