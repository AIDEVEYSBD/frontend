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
import { lastRunCell, placementCell, RegisterUseCases, versionCell } from "@/components/onboarding/register";
import { joinRows } from "@/components/apps/rows";
import { ApproveCell, heldBy, workloadChoicesOf } from "@/components/use-cases";
import { buttons } from "./onboarding/markup";
import { NOT_LISTED } from "@/lib/may-answer";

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
// Apps and agents draws the use cases under its list from the rows it read (components/apps/page.tsx).
const view = (rows: RegisterRow[] | null) => renderToStaticMarkup(createElement(RegisterUseCases, { rows }));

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
    expect([lastRunCell(one), lastRunCell(two)]).toEqual(["10 Dec 2026, 08:00 UTC · completed", "no run yet"]);
  });

  it("says the placement the register records, and 'not recorded' when it answers none", () => {
    expect(placementCell(REGISTER[0])).toBe("high risk · runs in high");
    expect(placementCell(REGISTER[1])).toBe("not recorded");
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

describe("who is offered Approve on a waiting use case (W-onboarding-37)", () => {
  const uc = { id: "uc-1", name: "Triage", state: "awaiting_approval", workload: "triage", registered_by: { email: "lead@example.com" } } as unknown as Parameters<typeof ApproveCell>[0]["u"];
  const cell = (over: Partial<Parameters<typeof ApproveCell>[0]> = {}) => renderToStaticMarkup(createElement(ApproveCell, { u: uc, held: null, may: true, whyNot: "", onRequest: () => {}, onApprove: () => {}, ...over }));
  const asked = (over: object = {}) => ({ id: "r-1", name: "Triage", state: "waiting", app_id: "triage", connect_ref: "triage", listed: null, ...over }) as unknown as NonNullable<Parameters<typeof ApproveCell>[0]["held"]>;

  it("offers it to a person the service says may approve", () => {
    expect(buttons(cell())).toMatchObject([{ text: "Approve", off: false }]);
  });

  it("offers no Approve to anyone else, and says the service's reason", () => {
    const mine = cell({ whyNot: "You registered it, so someone else approves it." });
    expect(buttons(mine)).toEqual([]);
    expect(mine).toContain("someone else approves it.");
    expect(cell({ may: false })).toBe("");
    expect(cell({ whyNot: NOT_LISTED })).toBe("");
  });

  it("offers the request that holds it instead, whoever reads it", () => {
    for (const may of [true, false]) expect(buttons(cell({ held: asked(), may }))).toMatchObject([{ text: "Open the request", off: false }]);
  });

  it("finds that request by the use case or its app, and only while it waits", () => {
    expect(heldBy([asked()], uc)?.id).toBe("r-1");
    expect(heldBy([asked({ app_id: "scan", connect_ref: "scan-agent", listed: { id: "uc-1", name: "Triage" } })], uc)?.id).toBe("r-1");
    expect(heldBy([asked({ state: "approved" })], uc)).toBeNull();
    expect(heldBy([asked({ app_id: "other", connect_ref: "other" })], uc)).toBeNull();
  });
});

describe("the register at size (W-onboarding-75)", () => {
  it("joins 200 rows from one answer, each once", () => {
    const many = registerOf({ workloads: Array.from({ length: 200 }, (_, i) => ({ id: `w-${i}`, kind: i % 3 ? "agent" : "application", name: `W ${i}`, state: "approved" })) });
    const t = performance.now();
    const rows = joinRows({ rows: many }, { rows: [] }, { rows: [] }, { rows: null }, null);
    expect(rows).toHaveLength(200);
    expect(new Set(rows.map((r) => r.id)).size).toBe(200);
    expect(performance.now() - t).toBeLessThan(2000);
  });
});
