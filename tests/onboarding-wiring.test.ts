import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * The components read through their hooks, not around them (W3-onboarding-18, and the wave 3 hooks of 05, 09, 10, 16).
 * Each hook module is replaced by a spy that answers a marker value; the component is rendered on the server and the
 * marker must be what it draws. A component that read its address itself, or kept its own state in place of the hook,
 * would not call the spy and would not draw the marker.
 */

vi.mock("@/lib/use-session", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/use-session")>();
  const session = { name: "Second Admin", email: "second.admin@example.com", sub: "sso:second-admin", sso: true, roles: [], groups: [], appRoles: ["platform_admin"], permissions: ["view", "configure", "approve", "deploy"] };
  return { ...real, useSession: () => ({ session, loaded: true, failure: null, can: () => true, signOut: async () => {} }) };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/breakers" }));

const hooks = vi.hoisted(() => ({
  breakers: vi.fn(),
  approval: vi.fn(),
  offer: vi.fn(),
  firstRun: vi.fn(),
}));
vi.mock("@/components/onboarding/use-breakers-view", () => ({ BREAKERS_POLL_MS: 5000, useBreakersView: hooks.breakers }));
vi.mock("@/components/onboarding/use-approval-view", () => ({ useApprovalView: hooks.approval }));
vi.mock("@/components/onboarding/use-offer-picker", () => ({ useOfferPicker: hooks.offer }));
vi.mock("@/components/onboarding/use-first-run", () => ({ useFirstRun: hooks.firstRun }));

import { Breakers } from "@/components/breakers";
import { ApprovalBody, ServerRow } from "@/components/tool-servers";
import { OfferedSkills } from "@/components/peers";
import { FirstRun } from "@/components/workload-first-run";
import { boundRegistryOf } from "@/lib/api/onboarding";
import { WITHHELD_LINE } from "@/components/access/withheld";
import { buttons } from "./onboarding/markup";

const html = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(el).replace(/&#x27;/g, "'");

describe("/breakers draws what useBreakersView answers (W3-onboarding-18)", () => {
  it("calls the hook and draws its marker breaker", () => {
    hooks.breakers.mockReset();
    hooks.breakers.mockReturnValue({
      status: "ready",
      data: { open: { "marker-from-the-hook.lookup": "2026-12-11T10:00:05+00:00" }, openings: [], thresholds: { calls: 0, window_s: 60, failures: 5, cooldown_s: 30 }, truncated: false },
      error: null,
      refreshing: false,
      reload: () => {},
    });
    const out = html(createElement(Breakers));
    expect(hooks.breakers).toHaveBeenCalled();
    expect(out).toContain("marker-from-the-hook.lookup");
    expect(out).toContain("1 open");
  });
});

const server = (digest: string, tools: string[], over: Record<string, unknown> = {}) =>
  boundRegistryOf({
    servers: [{ id: "case-desk", label: "Case desk", transport: "http", url: "https://desk.example.com/mcp", status: "pending", registration_digest: "sha256:reg", pin: { digest, at: "2026-12-11T09:00:00+00:00", tools: tools.map((name) => ({ name, description: "", risk: null })) }, approvals: [], added_by: "First Admin <first.admin@example.com>", header_names: [], env_names: [], credentials: [], ...over }],
    count: 1,
    two_person: true,
  }).servers[0];

describe("a tool server row reads its approval through useApprovalView (W3-onboarding-18, -16)", () => {
  it("the row calls the hook with its server and its re-read", () => {
    hooks.approval.mockReset();
    const live = server("sha256:pin-live", ["lookup", "close"]);
    hooks.approval.mockReturnValue({ shown: live, reviewed: { registration: "sha256:reg", pin: "sha256:pin-live" }, moved: null, held: false, open: () => {}, refused: () => {} });
    const onChanged = () => {};
    renderToStaticMarkup(createElement(ServerRow, { server: live, twoPerson: true, me: { name: "Second Admin", email: "second.admin@example.com", roles: ["platform_admin"] }, onChanged }));
    expect(hooks.approval).toHaveBeenCalledWith(live, onChanged);
  });

  it("the dialog draws the view the hook captured, whose digests the approval carries, never the live row", () => {
    const opened = server("sha256:pin-opened", ["marker-opened-tool"]);
    const view = { shown: opened, reviewed: { registration: "sha256:reg", pin: "sha256:pin-opened" }, moved: { said: "marker: the server moved", landed: true, reloaded: true, same: false }, held: false, open: () => {}, refused: () => {} };
    const out = html(createElement(ApprovalBody, { view: view as never, credentials: false, busy: null, error: null, onCancel: () => {}, onCredentials: () => {}, onApprove: () => {} }));
    expect(out).toContain("Risk of marker-opened-tool");
    expect(out).not.toContain("Risk of close");
    expect(out).toContain("marker: the server moved. Shown below as it is now: review it and approve again.");
    expect(view.reviewed.pin).toBe(view.shown.pin?.digest);
  });
});

describe("the peers page offers agents through useOfferPicker (W3-onboarding-05)", () => {
  it("draws a closed picker as one button, with no agent list read", () => {
    hooks.offer.mockReset();
    hooks.offer.mockReturnValue({ picking: false, agents: null, agentsError: "", open: async () => {} });
    const out = html(createElement(OfferedSkills));
    expect(hooks.offer).toHaveBeenCalled();
    expect(buttons(out).map((b) => b.text)).toContain("Offer an agent to peers");
    expect(out).not.toContain("Agent to offer to peers");
  });

  it("draws the picker with the hook's agents once opened", () => {
    hooks.offer.mockReturnValue({ picking: true, agents: [{ id: "marker-agent", name: "Marker", deployed_version: 1, retired: false }], agentsError: "", open: async () => {} });
    const out = html(createElement(OfferedSkills));
    expect(out).toContain("Agent to offer to peers");
    expect(buttons(out).map((b) => b.text)).toContain("Offer to peers");
  });
});

describe("the first-run panel draws what useFirstRun reads (W3-onboarding-09, -10)", () => {
  it("a record whose content was withheld: the one withheld line, and no marker object drawn as text", () => {
    hooks.firstRun.mockReset();
    hooks.firstRun.mockReturnValue({ run: { state: "failed", agent: "w-fifth", journal: { entries: [] }, suspension: { node: "review", approvers: ["lead"] } }, withheld: true, error: "", reading: false, retry: () => {} });
    const out = html(createElement(FirstRun, { run: "run-1" }));
    expect(hooks.firstRun).toHaveBeenCalledWith("run-1");
    expect(out).toContain(WITHHELD_LINE);
    expect(out).not.toContain("[object Object]");
    expect(out).not.toContain("No error text recorded.");
  });

  it("the same record with strings renders as before", () => {
    hooks.firstRun.mockReturnValue({ run: { state: "failed", agent: "w-fifth", error: "marker: the model endpoint refused the call", journal: { entries: [] } }, withheld: false, error: "", reading: false, retry: () => {} });
    const out = html(createElement(FirstRun, { run: "run-1" }));
    expect(out).toContain("marker: the model endpoint refused the call");
    expect(out).not.toContain(WITHHELD_LINE);
  });
});
