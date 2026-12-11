import { describe, expect, it, vi } from "vitest";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/** The kill-all confirmation on /control: the shell's DrillModal, with a solid red confirm. */

// DrillModal renders client-side only (a portal); stand it in with its title and body so the server render shows them.
vi.mock("@/components/drill", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/drill")>()),
  DrillModal: ({ title, children }: { title: ReactNode; children: ReactNode }) => createElement("section", { "data-drill-modal": "" }, createElement("h2", null, title), children),
}));
vi.mock("@/lib/use-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/use-session")>()),
  useSession: () => ({ session: { appRoles: ["administrator"], permissions: ["view", "run", "configure"] }, loaded: true, failure: null, can: () => true, signOut: async () => {} }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), usePathname: () => "/control", useSearchParams: () => new URLSearchParams() }));

describe("kill all runs", () => {
  it("the kill-all confirmation is a DrillModal whose confirm button is solid red", async () => {
    const { StopForm, StopFooter } = await import("@/components/stop-form");
    const form = renderToStaticMarkup(createElement(StopForm, { initial: "all", agents: [], names: (id: string) => id, lockdown: null, onClose: () => {}, onDone: () => {} }));
    expect(form).toMatch(/^<section data-drill-modal="">/);
    expect(form).toContain("Stop, pause or resume");
    expect(form).not.toContain('className="fixed inset-0');

    const review = renderToStaticMarkup(
      createElement(StopFooter, { step: "review", confirmLabel: "Stop every run", releases: false, permission: "run", busy: false, blocked: false, onClose: () => {}, onBack: () => {}, onReview: () => {}, onConfirm: () => {} }),
    );
    const confirm = review.match(/<button[^>]*>(?:(?!<\/button>)[\s\S])*Stop every run(?:(?!<\/button>)[\s\S])*<\/button>/)?.[0] ?? "";
    expect(confirm).toBeTruthy();
    // Button tone "err", variant "solid": the solid red fill (components/ui.tsx), never an outline or a transparent one.
    expect(confirm).toMatch(/bg-err\b/);
    const cancel = review.match(/<button[^>]*>(?:(?!<\/button>)[\s\S])*Cancel(?:(?!<\/button>)[\s\S])*<\/button>/)?.[0] ?? "";
    expect(cancel).toMatch(/bg-err\b/);
  });
});
