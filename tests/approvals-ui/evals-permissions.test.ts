import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";

/* W-approvals-ui-14: on /evals a person without `configure` (the auditor) is not offered enabled openers for writes.
   W3-approvals-ui-02: shell's Button marks an off-for-a-reason control `aria-disabled="true"` with the reason as its title
   (W-shell-39); that counts as off, and an enabled opener is a failure. */

const who = vi.hoisted(() => ({ permissions: ["view"] as string[] }));
vi.mock("@/lib/use-session", () => ({
  useSession: () => ({ session: { sub: "u", email: "auditor@example.test", name: "Auditor", permissions: who.permissions, appRoles: ["auditor"] }, loaded: true, failure: null, can: (p: string) => who.permissions.includes(p), signOut: async () => {} }),
}));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(""), useRouter: () => ({ replace() {}, push() {} }), usePathname: () => "/evals" }));

import { NewBenchmarkButton, NoEvaluations } from "@/components/evals";
import { html, offWithReason, textOf } from "./support";

/** The label of the first button in markup (the opener). */
const openerLabel = (markup: string) => textOf([...markup.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)][0][1].replace(/<span[^>]*class="sr-only"[^>]*>[\s\S]*?<\/span>/g, ""));

describe("the openers on /evals", () => {
  it("are disabled with the reason for a person without configure", () => {
    who.permissions = ["view"];
    for (const el of [createElement(NewBenchmarkButton, { onClick() {} }), createElement(NoEvaluations, { onBuild() {} })]) {
      const markup = html(el);
      expect(offWithReason(markup, openerLabel(markup), 'Needs the "configure" permission. Your roles: auditor.')).toBe(true);
    }
  });
  it("are enabled for a person with configure", () => {
    who.permissions = ["view", "configure"];
    for (const el of [createElement(NewBenchmarkButton, { onClick() {} }), createElement(NoEvaluations, { onBuild() {} })]) {
      const markup = html(el);
      expect(offWithReason(markup, openerLabel(markup))).toBe(false);
    }
  });
});
