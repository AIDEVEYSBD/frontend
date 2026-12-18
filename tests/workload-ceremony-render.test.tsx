import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/lib/use-session", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/use-session")>();
  const session = { name: "Owner", email: "owner@example.com", sub: "sso:owner", sso: true, roles: [], groups: [], appRoles: ["workload_owner"], permissions: ["view", "configure", "deploy", "run"] };
  return { ...real, useSession: () => ({ session, loaded: true, failure: null, can: () => true, signOut: async () => {} }) };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/workloads" }));

import { Governance } from "@/components/apps/governance";
import { AgentHold } from "@/components/apps/hold";
import { RetireDialog } from "@/components/apps/retire";

/** The sections draw as they first render: reading, never empty or green before a read answers. */
describe("the record's governance sections render (items 1 to 5)", () => {
  it("the Approvals tab's sections start as reading, with Attest offered to a live workload", () => {
    const html = renderToStaticMarkup(createElement(Governance, { id: "att-1", name: "Triage", retired: false }));
    expect(html).toContain("Lifecycle");
    expect(html).toContain("Reading its lifecycle…");
    expect(html).toContain("Owner attestations");
    expect(html).toContain("Reading its attestations…");
    expect(html).toContain(">Attest</button>");
    expect(html).toContain("Approved versions");
    expect(html).toContain("Reading its versions…");
    expect(html).not.toContain("No attestations yet");
    expect(html).not.toContain("Compare two versions");
  });

  it("a retired workload is not offered Attest", () => {
    const html = renderToStaticMarkup(createElement(Governance, { id: "att-1", name: "Triage", retired: true }));
    expect(html).not.toContain(">Attest</button>");
  });

  it("the hold starts as reading, with no action offered before it is read", () => {
    const html = renderToStaticMarkup(createElement(AgentHold, { id: "att-1", name: "Triage" }));
    expect(html).toContain("Pause, drain and kill");
    expect(html).toContain("Reading its hold…");
    expect(html).not.toContain("Not paused");
    expect(html).not.toContain(">Pause</button>");
  });

  // The dialog draws in a layer the static render leaves out: this proves only that it renders without throwing.
  it("the retire dialog renders without throwing", () => {
    expect(() => renderToStaticMarkup(createElement(RetireDialog, { id: "att-1", name: "Triage", kind: "agent", onClose: () => {}, onDone: () => {} }))).not.toThrow();
  });
});
