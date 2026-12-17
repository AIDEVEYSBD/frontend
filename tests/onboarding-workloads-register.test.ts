import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/lib/use-session", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/use-session")>();
  const session = { name: "Lead", email: "lead@example.com", sub: "sso:lead", sso: true, roles: [], groups: [], appRoles: ["platform_admin"], permissions: ["view", "configure", "approve"] };
  return { ...real, useSession: () => ({ session, loaded: true, failure: null, can: () => true, signOut: async () => {} }) };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/workloads" }));

import { registerOf, type RegisterRow } from "@/lib/api/onboarding";
import { FILTERS, filterOf, lastRunCell, placementCell, RegisterView, rowsFor, versionCell } from "@/components/onboarding/register";
import { approveBar, ApproveCell, workloadChoicesOf } from "@/components/use-cases";
import { buttons } from "./onboarding/markup";

/** `GET /api/workloads/register` as workloads answers it (api/workloads.md section 2), with a fifth agent onboarded through the wizard. */
const REGISTER = registerOf({
  workloads: [
    { id: "w-one", kind: "agent", name: "One", state: "approved", owner: "AppSec", version: 3, last_run: { id: "run-1", at: "2026-12-10T08:00:00Z", state: "completed" }, approval: { state: "approved" }, risk_tier: "high", allowed_environments: ["high"] },
    { id: "w-two", kind: "agent", name: "Two", state: "proposed", owner: "", version: null, last_run: null, approval: { state: "awaiting" } },
    { id: "w-three", kind: "application", name: "Three", state: "approved", version: null, last_run: null, approval: { state: "approved" } },
    { id: "w-four", kind: "declared", name: "Four", state: "approved" },
    { id: "w-fifth", kind: "agent", name: "Fifth, onboarded today", state: "proposed", version: null, last_run: null },
    { id: "w-gone", kind: "agent", name: "Gone", state: "approved", retired: { at: "2026-12-01T00:00:00Z" } },
  ],
});
const view = (rows: RegisterRow[] | null, filter = filterOf(null)) =>
  renderToStaticMarkup(createElement(RegisterView, { rows, error: "", filter, onFilter: () => {}, onOpen: () => {}, open: null, onClose: () => {}, onboard: null }));

describe("the workload list comes from the register (W-onboarding-06, W-onboarding-07)", () => {
  it("offers a fifth onboarded workload to a use case, and no retired one", () => {
    const choices = workloadChoicesOf(REGISTER, null).map((c) => c.value);
    expect(choices).toContain("w-fifth");
    expect(choices).not.toContain("w-gone");
  });

  it("names no workload id in the code that lists workloads", () => {
    const root = process.cwd();
    const files = ["lib/workloads.ts", "components/workloads.tsx", "components/use-cases.tsx", ...readdirSync(join(root, "components")).filter((f) => /^workload-.*\.tsx$/.test(f)).map((f) => `components/${f}`), ...readdirSync(join(root, "components/onboarding")).map((f) => `components/onboarding/${f}`)];
    for (const f of files) expect(readFileSync(join(root, f), "utf8"), f).not.toMatch(/\b(sast|pentest|firewall|threat_hunt|threat-hunting|firewall-review)\b/);
  });
});

describe("version and last run (W-onboarding-16)", () => {
  it("says the version and the last run, and 'no run yet' for none, never a zero or a blank date", () => {
    const [one, two, three] = REGISTER;
    expect([versionCell(one), versionCell(two), versionCell(three)]).toEqual(["v3", "none approved", "not said"]);
    expect([lastRunCell(one), lastRunCell(two)]).toEqual(["2026-12-10 08:00 UTC · completed", "no run yet"]);
    const out = view(REGISTER);
    expect(out).toContain('data-cell="version">v3<');
    expect(out).toContain('data-cell="last-run">no run yet<');
  });

  it("says the placement the register records, and 'not recorded' when it answers none", () => {
    expect(placementCell(REGISTER[0])).toBe("high risk · runs in high");
    expect(placementCell(REGISTER[1])).toBe("not recorded");
  });
});

describe("filters (W-onboarding-40, W-onboarding-52, W-onboarding-76)", () => {
  it("has a Declared filter, and the kinds' counts add up to All, each listing exactly its count", () => {
    const counts = FILTERS.map((f) => rowsFor(REGISTER, f.value).length);
    // Sign-in apps come from the access service, not the register: the register's kinds still add up to its All.
    expect(FILTERS.map((f) => f.value)).toEqual(["all", "agent", "application", "declared", "signin"]);
    expect(counts[1] + counts[2] + counts[3]).toBe(counts[0]);
    for (const f of FILTERS.slice(1)) {
      const out = view(REGISTER, f.value);
      const listed = (out.match(/<tr class="cursor-pointer/g) ?? []).length;
      expect(listed, f.value).toBe(rowsFor(REGISTER, f.value).length);
    }
  });

  it("is a tab list whose selected tab says so", () => {
    const out = view(REGISTER, "application");
    expect(out).toContain('role="tablist"');
    expect(out).toMatch(/role="tab" aria-selected="true"[^>]*>Applications 1</);
    expect((out.match(/aria-selected="true"/g) ?? []).length).toBe(1);
  });

  it("opens the filter a ?tab= link names, and All for anything else", () => {
    expect([filterOf("agent"), filterOf("application"), filterOf("declared"), filterOf("nonsense"), filterOf(null)]).toEqual(["agent", "application", "declared", "all", "all"]);
    // The plural a link from another page may write.
    expect([filterOf("agents"), filterOf("applications")]).toEqual(["agent", "application"]);
  });
});

describe("one use-cases section (W-onboarding-59)", () => {
  it("renders exactly one #use-cases under a served register", () => {
    expect((view(REGISTER).match(/id="use-cases"/g) ?? []).length).toBe(1);
  });

  it("gives every column header of the use-case table a name, the actions column included (W-onboarding-V1-10)", () => {
    // The table renders once the list answers, which a static render never sees; the source is read instead.
    const src = readFileSync(join(__dirname, "../components/use-cases.tsx"), "utf8");
    expect(src).not.toMatch(/<th\b[^>]*>\s*<\/th>/);
    expect(src).not.toMatch(/<th\b[^>]*\/>/);
    expect(src).toMatch(/<th\b[^>]*>\s*<span className="sr-only">Actions<\/span>\s*<\/th>/);
  });
});

describe("the proposer's own use case (W-onboarding-37)", () => {
  const uc = { id: "uc-1", name: "Triage", state: "awaiting_approval", registered_by: { email: "lead@example.com" } } as unknown as Parameters<typeof approveBar>[0];

  it("disables Approve for the registrant with the reason, and enables it for a second person", () => {
    expect(approveBar(uc, "LEAD@example.com", true)).toBe("You registered this use case, so someone else approves it");
    expect(approveBar(uc, "second@example.com", true)).toBe("");
    expect(approveBar(uc, "lead@example.com", false)).toBe("");
    const mine = renderToStaticMarkup(createElement(ApproveCell, { u: uc, bar: approveBar(uc, "lead@example.com", null), onApprove: () => {} }));
    // Off for the registrant, with the reason on the button (the shell's aria-disabled form, W-shell-39) and under it.
    const [own] = buttons(mine);
    expect(own).toMatchObject({ text: "Approve", off: true });
    expect(own.reason).toBe("You registered this use case, so someone else approves it");
    expect(mine).toContain("someone else approves it.");
    const theirs = renderToStaticMarkup(createElement(ApproveCell, { u: uc, bar: approveBar(uc, "second@example.com", null), onApprove: () => {} }));
    expect(buttons(theirs)).toMatchObject([{ text: "Approve", off: false }]);
    expect(theirs).not.toMatch(/disabled=""|aria-disabled="true"/);
  });
});

describe("the register at size (W-onboarding-75)", () => {
  it("renders 200 rows from one answer", () => {
    const many = registerOf({ workloads: Array.from({ length: 200 }, (_, i) => ({ id: `w-${i}`, kind: i % 3 ? "agent" : "application", name: `W ${i}`, state: "approved" })) });
    const t = performance.now();
    const out = view(many);
    const ms = performance.now() - t;
    expect((out.match(/<tr class="cursor-pointer/g) ?? []).length).toBe(200);
    expect(ms).toBeLessThan(2000);
    console.info(`register render, 200 rows: ${ms.toFixed(1)} ms`);
  });
});
