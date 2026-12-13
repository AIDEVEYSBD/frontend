import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { readFileSync } from "node:fs";

/* W-approvals-ui-36: scoped lists say "None you can see" (contracts/16 section 6); a 404 record read is not a broken page. */

vi.mock("@/lib/workloads", async (real) => ({ ...(await real<Record<string, unknown>>()), useWorkloadOffers: () => ({ status: "ready", data: [], error: null, refreshing: false, reload() {} }) }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(""), useRouter: () => ({ replace() {}, push() {} }), usePathname: () => "/" }));
vi.mock("@/components/drill", async () => ({ ...(await import("./support")), DrillLink: () => null, useDrill: () => ({ open() {} }) }));

import { NOT_FOUND_LINE, emptyListTitle, isNotFound } from "@/components/finding-marks";
import { DeliverablesListView } from "@/components/deliverables";
import { listDeliverables } from "@/lib/api/l8b";
import { WorkloadCard } from "@/components/outcomes";
import { emptyTitle } from "@/components/inbox/inbox-page";
import { html, textOf } from "./support";

describe("an empty list", () => {
  it("findings: scoped true says None you can see; scoped false says none yet; filters say no match", () => {
    expect(emptyListTitle(true, false, "finding")).toBe("None you can see");
    expect(emptyListTitle(false, false, "finding")).toBe("No findings yet");
    expect(emptyListTitle(undefined, false, "finding")).toBe("No findings yet");
    expect(emptyListTitle(true, true, "finding")).toBe("No finding matches these filters");
    expect(readFileSync("components/findings.tsx", "utf8")).toContain('emptyListTitle(answer.data?.scoped, set > 0, "finding")');
  });
  it("deliverables: scoped true says None you can see; otherwise no match", () => {
    const base = { deliverables: [], count: 0, states: {}, not_built: [] };
    expect(textOf(html(createElement(DeliverablesListView, { list: { ...base, scoped: true } })))).toBe("None you can see.");
    expect(textOf(html(createElement(DeliverablesListView, { list: { ...base, scoped: false } })))).toBe("No deliverable matches.");
  });
  it("outcomes: a workload card with nothing on a scoped summary says None you can see", () => {
    const card = (scoped: boolean) => textOf(html(createElement(WorkloadCard, { id: "sast", name: "Code scanning", line: "", entry: undefined, state: "ok", win: "all", scoped })));
    expect(card(true)).toContain("None you can see.");
    expect(card(false)).toContain("No findings recorded.");
  });
  it("inbox: the same rule", () => {
    expect(emptyTitle("mine", true, false)).toMatch(/None you can see/);
  });
});

/* W3-approvals-ui-38: the deliverables half proved through the real path: the answer I2's `GET /api/deliverables`
   gives (api/routes/results.py list_deliverables: `{deliverables, count, states, scoped}`), read by `listDeliverables`
   through `deliverableListOf`, into the list view. */
describe("deliverables, from the served answer", () => {
  const served = (scoped: boolean) =>
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ deliverables: [], count: 0, states: {}, scoped }), { status: 200, headers: { "content-type": "application/json" } }));
  it("scoped true says None you can see; scoped false says no match", async () => {
    for (const [scoped, line] of [[true, "None you can see."], [false, "No deliverable matches."]] as const) {
      served(scoped);
      const list = await listDeliverables();
      expect(list.scoped).toBe(scoped);
      expect(textOf(html(createElement(DeliverablesListView, { list })))).toBe(line);
      vi.unstubAllGlobals();
    }
  });
});

describe("a record read answered 404", () => {
  it("reads as not found, never as a failure banner", () => {
    expect(isNotFound({ state: "error", status: 404 })).toBe(true);
    expect(isNotFound({ state: "error", status: 500 })).toBe(false);
    expect(NOT_FOUND_LINE).toBe("Not found, or not yours to see.");
    const findings = readFileSync("components/findings.tsx", "utf8");
    expect(findings).toContain("{isNotFound(answer) && <p");
    expect(findings).toContain('answer?.state === "error" && !isNotFound(answer)');
    const deliverables = readFileSync("components/deliverables.tsx", "utf8");
    expect(deliverables).toContain("e instanceof DoorError && e.status === 404");
    expect(deliverables).toContain("{missing && <p");
  });
});
