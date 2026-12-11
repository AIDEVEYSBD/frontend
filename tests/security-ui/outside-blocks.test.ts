import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { ScreeningCard } from "@/components/security/screening-modes";
import { ScreeningProfile } from "@/components/screening-profile";
import type { AttachedRow } from "@/lib/attached";
import { html, textOf } from "./harness";

/** Screening modes per workload and per family, the workload's controls card, and the outside-blocks line. */

const me = vi.hoisted(() => ({ permissions: ["view", "configure"] as string[] }));
vi.mock("@/lib/use-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/use-session")>()),
  useSession: () => ({ session: { appRoles: me.permissions.includes("configure") ? ["administrator"] : ["auditor"], permissions: me.permissions }, loaded: true, can: (x: string) => me.permissions.includes(x), signOut: async () => {} }),
}));

afterEach(() => vi.unstubAllGlobals());

describe("the outside-blocks statement", () => {
  it("the screening card shows exactly one outside-blocks line", () => {
    const card = html(createElement(ScreeningCard, { w: { mode: "enforce", modes: {} } }));
    expect(card.match(/data-outside-blocks/g)).toHaveLength(1);
    expect(textOf(card)).toContain("the model provider's safety filters and the LLM firewall can refuse a call in either mode; Saros records each such refusal");
    const agent = { id: "sast", name: "SAST", screening_off: false } as unknown as AttachedRow;
    const profile = html(createElement(ScreeningProfile, { agent, awaiting: false, onSaved: () => {} }));
    expect(profile.match(/data-outside-blocks/g)).toHaveLength(1);
  });
});

