import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

let may = true;
let asks = false;
const answered = (adds_agent: boolean, team = false) => ({ page: { adds_agent, may: { team }, access_admins: { role: "Access admin", people: ["Reader One", "Admin A", "Admin B"], link: null } } as unknown, error: "" });
let got: { page: unknown; error: string } = answered(true);
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: () => {} }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/use-session", () => ({ useSession: () => ({ loaded: true, session: { name: "Reader One", permissions: may ? ["configure"] : asks ? ["view", "request"] : ["view"] } }) }));
vi.mock("@/components/connect/use-page", () => ({ useConnectPage: () => got }));

import { CardNextStep, addHref, askLine } from "@/components/apps/next-step";
import { ToastProvider } from "@/components/kit/Toast";
import { onboardOf } from "@/components/onboarding/register";
import { rowOf } from "@/lib/api/onboarding";

/** Screen 18: opening a listed use case says how its agent is added, so nobody adds a second one. */

const draw = (w: object) => renderToStaticMarkup(h(ToastProvider, null, h(CardNextStep, { row: rowOf({ id: "scan.2", handle: "scan", kind: "declared", name: "Code scan", state: "approved", ...w }) })));

describe("a listed use case", () => {
  it("with no agent: not added yet, add its agent under its own name, no run to set up", () => {
    may = true;
    const html = draw({});
    expect(html).toContain("Not added yet");
    expect(html).toContain("Add its agent");
    expect(html).toContain('under the name <b class="text-fg">scan</b>');
    expect(html).toContain("do not add a second one");
    expect(html).not.toContain("Set up a run");
    expect(html).not.toContain("Saros is ready");
  });
  it("shows no button to someone who cannot, and says who can", () => {
    may = false;
    asks = true;
    got = answered(false);
    const html = draw({});
    expect(html).not.toContain("Add its agent");
    expect(html).not.toContain("Name its team");
    expect(html).toContain("Ask Admin A or Admin B to put you on its team.");
    expect(askLine([], "x")).toContain("Nobody else");
  });
  it("whose agent waits for approval: says so, asks for no second one, and who puts you on its team", () => {
    may = true;
    got = answered(false);
    const html = draw({ agent_waits: true });
    expect(html).toContain("Its agent waits for approval");
    expect(html).toContain("Ask Admin A or Admin B to put you on its team.");
    expect(html).not.toContain("add its agent");
    got = answered(true);
    const team = draw({ agent_waits: true });
    expect(team).not.toContain("Add its agent");
    expect(team).not.toContain("to put you on");
  });
  it("on its team: the button; without the right to ask, who gives it", () => {
    may = false;
    asks = true;
    got = answered(true);
    expect(draw({})).toContain("Add its agent");
    asks = false;
    expect(draw({})).not.toContain("Add its agent");
    expect(draw({})).toContain("ask a platform admin");
  });
  it("whoever may name its team gets the button for it here", () => {
    may = true;
    got = answered(true, true);
    expect(draw({})).toContain("Name its team");
    got = answered(true, false);
    expect(draw({})).not.toContain("Name its team");
  });
  it("offers nothing until the service answers, and says when it could not be read", () => {
    got = { page: null, error: "" };
    expect(draw({})).not.toContain("Add its agent");
    got = { page: null, error: "It timed out." };
    expect(draw({})).toContain("Who can add it could not be read. It timed out.");
    got = answered(true);
  });
  it("with an agent that runs it, the next step is a run", () => {
    expect(draw({ runner: "scan-agent" })).toContain("Set up a run");
    expect(draw({ runner: "scan-agent" })).not.toContain("second one");
  });
  it("the address carries the name to the wizard", () => {
    expect(onboardOf(new URL(addHref("threat_hunt"), "http://x").searchParams)).toEqual({ open: true, start: "agent", name: "threat_hunt" });
  });
});
