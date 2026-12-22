import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { attentionOf } from "@/lib/api/l5";
import { readWorkloadStandings } from "@/lib/api/workload-ceremony";
import { WorkloadStandingsView, standingOfWorkload } from "@/components/attestations-workloads";

vi.mock("@/components/drill", () => ({ DrillLink: ({ href, children }: { href: string; children: unknown }) => createElement("a", { href }, children as never) }));
afterEach(() => vi.unstubAllGlobals());

const BODY = {
  workloads: [
    { id: "late one", kind: "agent", name: "Late", owner: { sub: "s", email: "o@example.com", name: "" }, last: null, due_at: "2026-11-01T00:00:00.000Z", overdue: true },
    { id: "new", kind: "application", name: "New", owner: { sub: "", email: "", name: "" }, last: null, due_at: null, overdue: false },
  ],
  count: 2, overdue: 1, period_days: 90, scoped: false,
};

describe("attesting a registered agent or application", () => {
  it("an overdue item opens the record at Attest; a native agent's item keeps the attestations page", () => {
    const item = (data: object) => attentionOf({ id: "attestation:x", kind: "attestation", agent: "x", title: "t", severity: 4, action: { method: "", path: "/attestations?workload=x", body: null, says: "Attest it" }, data });
    expect(item({ workload_id: "x", workload_kind: "agent" }).action.href).toBe("/workloads/x?tab=approvals&attest=1");
    expect(item({ due_at: "2026-11-01" }).action.href).toBe("/attestations?agent=x");
  });
  it("lists the register's rows, each linked to its record, and never says Current without an attestation", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(BODY), { status: 200, headers: { "content-type": "application/json" } })));
    const read = await readWorkloadStandings();
    const html = renderToStaticMarkup(createElement(WorkloadStandingsView, { read, overdueOnly: false, onOverdueOnly: () => {} }));
    expect(html).toContain('href="/workloads/late%20one?tab=approvals&amp;attest=1"');
    for (const t of ["Overdue", "Not approved yet", "None on record", "attested every 90 days"]) expect(html).toContain(t);
    expect(html).not.toContain("Current");
    expect(standingOfWorkload({ overdue: false, last: null, dueAt: "2027-01-01" }).tone).toBe("warn");
  });
  it("a failed read is said, never an empty list", () => {
    const html = renderToStaticMarkup(createElement(WorkloadStandingsView, { read: { state: "error", status: 500, message: "boom" } as never, overdueOnly: false, onOverdueOnly: () => {} }));
    expect(html).toContain("boom");
    expect(html).not.toContain("No agent or application");
  });
});
