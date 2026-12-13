import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SECURITY_PAGES, inForceDestination } from "@/components/security/area";
import { AREAS } from "@/components/shell/nav";

const ROOT = join(__dirname, "..", "..");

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

describe("each Security heading is its tab's label (W3-security-ui-10)", () => {
  // The labels and ids shell's Security area carries once W3-shell-09 lands: Alerts first, In force named `inforce`.
  const NAV_LABELS: Record<string, string> = { alerts: "Alerts", detections: "Detections", watch: "Guardrail watch", screening: "Screening modes", inforce: "In force" };

  it("every security-ui page's drawn title equals its nav label", () => {
    for (const [id, p] of Object.entries(SECURITY_PAGES)) expect(p.title, id).toBe(NAV_LABELS[id]);
    const area = readFileSync(join(ROOT, "components", "security", "area.tsx"), "utf8");
    expect(area).toMatch(/title=\{SECURITY_PAGES\[page\]\.title\}/);
    expect(readFileSync(join(ROOT, "app", "guardrails", "in-force", "page.tsx"), "utf8")).toContain('title: "In force — Saros"');
  });

  it("every SECURITY_PAGES key is a Security tab id in nav.ts with the same label and address; the only gap is the one shell's W3-shell-09 closes", () => {
    const security = AREAS.find((a) => a.id === "security")!;
    const gaps: string[] = [];
    for (const [id, p] of Object.entries(SECURITY_PAGES)) {
      const tab = security.pages.find((t) => t.id === id);
      if (!tab) gaps.push(`${id}: no tab`);
      else {
        expect(tab.label, id).toBe(p.title);
        expect(tab.href, id).toBe(p.href);
      }
    }
    // At I2 shell names the In force tab `enforcement`; W3-shell-09 renames it `inforce`. Nothing else may be missing.
    expect(gaps.filter((g) => g !== "inforce: no tab")).toEqual([]);
    if (gaps.length) expect(security.pages.find((t) => t.id === "enforcement")).toMatchObject({ label: "In force", href: "/guardrails/in-force" });
  });

  it("/finops/catalogue draws one heading, the label this team asks shell to give its navigation line (W3-shell-06)", () => {
    const src = readFileSync(join(ROOT, "app", "finops", "catalogue", "page.tsx"), "utf8");
    expect(src.match(/<PageHeader title="([^"]+)"/)?.[1]).toBe("Models and routing");
  });
});
