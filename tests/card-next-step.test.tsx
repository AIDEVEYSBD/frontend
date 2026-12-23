import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

let may = true;
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: () => {} }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/use-session", () => ({ useSession: () => ({ loaded: true, session: { permissions: may ? ["configure"] : ["view"] } }) }));

import { CardNextStep, addHref } from "@/components/apps/next-step";
import { ToastProvider } from "@/components/kit/Toast";
import { onboardOf } from "@/components/onboarding/register";
import { rowOf } from "@/lib/api/onboarding";

/** Screen 18: opening a listed use case says how its agent is added, so nobody adds a second one. */

const draw = (w: object) => renderToStaticMarkup(h(ToastProvider, null, h(CardNextStep, { row: rowOf({ id: "scan.2", handle: "scan", kind: "declared", name: "Code scan", state: "approved", ...w }) })));

describe("a listed use case", () => {
  it("with no agent: not connected, add its agent under its own name, no run to set up", () => {
    may = true;
    const html = draw({});
    expect(html).toContain("Not connected");
    expect(html).toContain("Add its agent");
    expect(html).toContain('under the name <b class="text-fg">scan</b>');
    expect(html).toContain("do not add a second one");
    expect(html).not.toContain("Set up a run");
    expect(html).not.toContain("Saros is ready");
  });
  it("shows no button to someone who cannot, and says who can", () => {
    may = false;
    const html = draw({});
    expect(html).not.toContain("Add its agent");
    expect(html).toContain("A platform admin adds it.");
  });
  it("with an agent that runs it, the next step is a run", () => {
    expect(draw({ runner: "scan-agent" })).toContain("Set up a run");
    expect(draw({ runner: "scan-agent" })).not.toContain("second one");
  });
  it("the address carries the name to the wizard", () => {
    expect(onboardOf(new URL(addHref("threat_hunt"), "http://x").searchParams)).toEqual({ open: true, start: "agent", name: "threat_hunt" });
  });
});
