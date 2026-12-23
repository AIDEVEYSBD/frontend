import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

let held: string[] = [];
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: () => {} }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/use-session", () => ({ useSession: () => ({ loaded: true, session: { permissions: held }, can: (p: string) => held.includes(p) }) }));
vi.mock("@/components/pending", async (real) => ({ ...(await real<object>()), useDoor: () => ({ answer: { state: "ok", data: { use_cases: [] } }, reload: () => {} }) }));

import { UseCases } from "@/components/use-cases";
import { statusOf } from "@/components/apps/page";
import { joinRows } from "@/components/apps/rows";
import { rowOf } from "@/lib/api/onboarding";

describe("Register a use case", () => {
  const draw = () => renderToStaticMarkup(h(UseCases, { workloads: null, calm: false, register: [] }));
  it("is offered to who can, and not drawn greyed for anyone else", () => {
    held = ["view", "configure"];
    expect(draw()).toContain("Register a use case");
    held = ["view", "request"];
    expect(draw()).toContain("No use case is registered yet.");
    expect(draw()).not.toContain("Register a use case");
  });
});

describe("the status of a listed use case", () => {
  const status = (w: object, tool?: { added: unknown }) => {
    const [row] = joinRows({ rows: [rowOf({ id: "sast", kind: "declared", name: "SAST/DAST", ...w })] }, { rows: [] }, { rows: [] }, { rows: [] }, null);
    return renderToStaticMarkup(h("div", null, statusOf(row, null, tool)));
  };
  it("says Not added yet while no agent runs it", () => {
    expect(status({})).toContain("Not added yet");
    expect(status({ runner: "sast-agent" })).not.toContain("Not added yet");
    // Its agent was retired: the card still names it, and the Add window says nobody has added one.
    expect(status({ runner: "sast-agent" }, { added: null })).toContain("Not added yet");
    expect(status({ runner: "sast-agent" }, { added: { state: "named" } })).not.toContain("Not added yet");
  });
});
