import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { basisLabel, gateOutcome, readPack, type OutsideGate } from "@/lib/evidence-pack";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(""), usePathname: () => "/evidence", useRouter: () => ({ push: () => {} }) }));
const { EvidencePackView } = await import("@/components/evidence");

/** F046: a pack shows agent and app approvals, gates opened outside a run, and an external run's approved policy. */

const AT = "2026-12-20T10:00:00.000Z";
const body = (o: object = {}) => ({
  scoped: false,
  pack: { format: 2, control: "AF-HO-01", from: AT, to: AT, generated_at: AT, generated_by: "ada@example.test", keys: [] },
  controls: [{ id: "AF-HO-01", title: "Authorisation gate", statement: "s" }],
  firings: [{ run: null, agent: "sast", entry: null, detection: "d1", at: AT, key: "gate", control_ids: ["AF-HO-01"], kind: "detection", title: "t", detail: "" }],
  decisions: [],
  requests: { rows: [{ id: "ar1", workload: "letters", state: "answered", approved: false, opened_by: "application:letters", requested_for: "eve@example.test", by: "bob@example.test", via: "console", at: AT, prompt: "Send it?", note: "no" }], count: 1, truncated: false },
  approvals: {
    rows: [
      { id: "wa1", workload: "sast", kind: "agent", name: "SAST", outcome: "approved", digest: "sha256:aaa", version: 2, basis: "one_person", single_admin: true, proposed_by: ["ada@example.test"], by: "ada@example.test", at: AT, reason: "" },
      { id: "wr1", workload: "letters", kind: "application", name: "Letters", outcome: "refused", digest: "sha256:bbb", version: null, basis: null, single_admin: null, proposed_by: null, by: "bob@example.test", at: AT, reason: "no owner named" },
    ],
    count: 2,
    truncated: false,
  },
  empty: false,
  policy: { versions: [{ agent: "sast", version: 2, digest: "sha256:aaa", external: true, draft: false, basis: "second_person", single_admin: false, proposed_by: ["ada@example.test"], approved_by: "bob@example.test", approved_at: AT }], platform: [], changes: [{ id: "pc1", target: { kind: "attached", id: "sast" }, state: "applied", single_admin: true }], deployments: [] },
  identities: [],
  runs: [],
  chain: { status: "no_runs", runs: 0, broken: [] },
  counts: { by_key: {} },
  ...o,
});
const page = async (o: object = {}) => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body(o)), { status: 200, headers: { "content-type": "application/json" } })));
  const shown = await readPack({ control: "AF-HO-01" });
  return renderToStaticMarkup(createElement(EvidencePackView, shown)).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
};
afterEach(() => vi.unstubAllGlobals());

describe("an evidence pack on screen", () => {
  it("names proposer and decider of each approval and refusal, and marks a single admin's", async () => {
    const text = await page();
    expect(text).toMatch(/SAST Agent Approved Single admin Version 2 .*ada@example\.test ada@example\.test/);
    expect(text).toMatch(/Letters App Refused no owner named .*Not recorded bob@example\.test/);
    expect(text).toMatch(/pc1 Single admin/);
  });

  it("shows a gate opened outside a run with who opened it, for whom, and the answer", async () => {
    expect(await page()).toMatch(/letters Send it\? Itself for eve@example\.test Refused by bob@example\.test no/);
  });

  it("an external run is shown under its approved policy, never as a draft", async () => {
    const text = await page();
    expect(text).toMatch(/sast External Policy version 2 .*by bob@example\.test Two people proposed by ada@example\.test/);
    expect(text).not.toContain("a draft");
    expect(await page({ policy: { versions: [{ agent: "sast", version: null, digest: "", external: true, draft: false }], platform: [], changes: [], deployments: [] } })).toMatch(/sast External Not recorded Not recorded on the run Approval not recorded on the run/);
    expect(await page({ policy: { versions: [{ agent: "n", version: null, digest: "d", external: false, draft: true }], platform: [], changes: [], deployments: [] } })).toContain("a draft, never saved as a version");
  });

  it("the summary counts what was decided outside runs, and an unknown enforcement is not drawn as a failure", async () => {
    const counts = { firings: 1, decisions: 0, runs: 1, versions: 1, identities: 2, by_key: {} };
    expect(await page({ counts })).toContain("1 firing · 0 signed decisions · 1 gate outside a run · 2 policy approvals and refusals · 1 run · 1 approved policy · 2 identities");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body({ policy: { versions: [], platform: [{ control: "AF-HO-01", state: null, why: "" }], changes: [], deployments: [] } })), { status: 200, headers: { "content-type": "application/json" } })));
    const html = renderToStaticMarkup(createElement(EvidencePackView, await readPack({ control: "AF-HO-01" })));
    expect(html.slice(0, html.indexOf("Enforcement unknown")).split("<span").pop()).not.toMatch(/err/);
  });

  it("a pack of format 1 says what it does not hold, instead of saying nothing happened", async () => {
    const versions = [{ agent: "sast", version: null, digest: "sha256:ccc", saved_at: "", saved_by: "", deployed: false, draft: true }];
    const text = await page({ pack: { control: "AF-HO-01", from: AT, to: AT, generated_at: AT, generated_by: "a" }, requests: undefined, approvals: undefined, empty: undefined, policy: { versions, platform: [], changes: [], deployments: [] } });
    expect(text).toMatch(/Agent and app approvals policies approved or refused in the period; not on the chain Not recorded in this pack format\./);
    expect(text).toMatch(/sast Kind not recorded in this pack format Not recorded in this pack format\./);
    expect(text).not.toMatch(/No agent or app policy was approved|Platform-built(?! agent)|a draft, never saved/);
    expect(text).not.toMatch(/0 policy approvals/);
  });

  it("an empty control says no records in this period, and a detection outside a run links to no run", async () => {
    expect(await page({ empty: true, empty_says: "no records in this period" })).toContain("No records in this period.");
    expect(await page()).toMatch(/sast outside a run/);
  });
});

it("words: every basis and every way a gate ends", () => {
  expect(["second_person", "policy_change", "grandfathered", "backfill", ""].map((basis) => basisLabel({ basis, single_admin: false }))).toEqual(["Two people", "Policy change", "In place before approvals", "Recorded afterwards", "Basis not recorded"]);
  const g = { state: "answered", approved: true, by: "b", via: "link", answered_as: "platform_admin_override" } as OutsideGate;
  expect(gateOutcome(g)).toBe("Approved by b (by link), as a platform admin without the gate's role");
  expect(gateOutcome({ ...g, state: "expired" })).toBe("Expired unanswered");
  expect(gateOutcome({ ...g, approved: false, by: "", via: "deadline" })).toBe("Refused at its deadline: nobody answered");
  expect(gateOutcome({ ...g, state: "withdrawn" })).toBe("Withdrawn by the workload");
});
