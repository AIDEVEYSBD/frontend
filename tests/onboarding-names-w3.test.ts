import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// W3-onboarding-08 and W3-onboarding-21: the strings qe-journeys' wizard walks look for. Each is pinned here so a
// change to one turns this file red and goes out as a patch request to qe-journeys, never silently.
vi.mock("@/lib/use-session", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/use-session")>();
  const session = { name: "Audrey", email: "auditor@example.com", sub: "sso:aud", sso: true, roles: [], groups: [], appRoles: ["auditor"], permissions: ["view"] };
  return { ...real, useSession: () => ({ session, loaded: true, failure: null, can: (p: string) => session.permissions.includes(p), signOut: async () => {} }) };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/onboarding" }));

import { STEP_LABEL, stepsOf } from "@/components/onboarding/logic";
import { READ_ONLY_LINE } from "@/components/onboarding/steps";
import { OnboardingWizard, WIZARD_LINE, WIZARD_TITLE } from "@/components/onboarding/wizard";
import { CopyButton } from "@/components/code";

const ROOT = join(__dirname, "..");
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

describe("the wizard's stable names (W3-onboarding-08, W3-onboarding-21)", () => {
  it("the heading reads Onboarding, the sentence is the line under it, and the read-only line replaces it for a viewer", () => {
    expect(WIZARD_TITLE).toBe("Onboarding");
    // tests/nav.test.ts reads the heading from the source's literal title="...": keep it a literal, equal to the constant.
    expect(readFileSync(join(ROOT, "components/onboarding/wizard.tsx"), "utf8")).toContain(`<PageHeader title="${WIZARD_TITLE}">`);
    expect(WIZARD_LINE).toBe("Onboard an agent or application: each step is checked as you go; nothing is written until you submit.");
    expect(READ_ONLY_LINE).toBe("Read only: submitting needs the configure permission, so every field is disabled.");
    const html = renderToStaticMarkup(createElement(OnboardingWizard, {}));
    const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/);
    expect(h1 && text(h1[1]).trim()).toBe("Onboarding");
    expect(text(html)).toContain(READ_ONLY_LINE);
    expect(text(html)).not.toContain(WIZARD_LINE);
  });

  it("the page's heading for the navigation check is the first PageHeader literal, and it reads Onboarding (V1-02)", () => {
    // tests/nav.test.ts `drawnTitle` takes the FIRST `<PageHeader title="...">` literal of the page's component, so any
    // other heading drawn before the main one (the resubmitted screen) must not be a literal. Same expression as there.
    const src = readFileSync(join(ROOT, "components/onboarding/wizard.tsx"), "utf8");
    const first = src.match(/<(?:Shell)?PageHeader\s+title="([^"]+)"/);
    expect(first?.[1]).toBe(WIZARD_TITLE);
    expect([...src.matchAll(/<(?:Shell)?PageHeader\s+title="([^"]+)"/g)].map((m) => m[1])).toEqual([WIZARD_TITLE]);
  });

  it("every step label, in order, for both kinds", () => {
    expect(STEP_LABEL).toEqual({
      what: "What you are onboarding",
      identity: "Identity and placement",
      usecase: "Use case",
      models: "Models",
      tools: "Tools and grants",
      prompt: "System prompt",
      screening: "Screening",
      limits: "Limits and budget",
      review: "Review",
    });
    expect(stepsOf("agent").map((s) => STEP_LABEL[s])).toEqual(["What you are onboarding", "Identity and placement", "Use case", "Models", "Tools and grants", "Screening", "Limits and budget", "Review"]);
    expect(stepsOf("application").map((s) => STEP_LABEL[s])[4]).toBe("System prompt");
  });

  it("the first step draws the kind cards, Cancel and Next", () => {
    const t = text(renderToStaticMarkup(createElement(OnboardingWizard, {})));
    for (const s of ["What you are onboarding", "Runs and tools", "Chat application", "Cancel", "Next"]) expect(t).toContain(s);
  });

  it("Back, Submit for approval, the result's key line and Copy keep their words", () => {
    const src = readFileSync(join(ROOT, "components/onboarding/wizard.tsx"), "utf8");
    expect(src).toMatch(/>\s*Back\s*</);
    expect(src).toMatch(/>\s*Submit for approval\s*</);
    expect(src).toMatch(/title=\{ok \? "Submitted for approval" : "Submission stopped"\}/);
    expect(src).toMatch(/<Status tone=\{works \? "ok" : "neutral"\}>key<\/Status>/);
    expect(src).toMatch(/<CopyButton text=\{r\.key\} \/>/);
    expect(text(renderToStaticMarkup(createElement(CopyButton, { text: "k" }))).trim()).toBe("Copy");
  });
});
