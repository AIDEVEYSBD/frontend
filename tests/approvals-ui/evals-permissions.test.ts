import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";

/* W-approvals-ui-14: on /evals a person without `configure` (the auditor) is not offered enabled openers for writes. */

const who = vi.hoisted(() => ({ permissions: ["view"] as string[] }));
vi.mock("@/lib/use-session", () => ({
  useSession: () => ({ session: { sub: "u", email: "auditor@example.test", name: "Auditor", permissions: who.permissions, appRoles: ["auditor"] }, loaded: true, failure: null, can: (p: string) => who.permissions.includes(p), signOut: async () => {} }),
}));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(""), useRouter: () => ({ replace() {}, push() {} }), usePathname: () => "/evals" }));

import { NewBenchmarkButton, NoEvaluations } from "@/components/evals";
import { html } from "./support";

const opener = (markup: string) => [...markup.matchAll(/<button([^>]*)>/g)][0][1];

describe("the openers on /evals", () => {
  it("are disabled with the reason for a person without configure", () => {
    who.permissions = ["view"];
    for (const el of [createElement(NewBenchmarkButton, { onClick() {} }), createElement(NoEvaluations, { onBuild() {} })]) {
      const attrs = opener(html(el));
      expect(attrs).toMatch(/\sdisabled=""/);
      expect(attrs).toContain("Needs the &quot;configure&quot; permission. Your roles: auditor.");
    }
  });
  it("are enabled for a person with configure", () => {
    who.permissions = ["view", "configure"];
    for (const el of [createElement(NewBenchmarkButton, { onClick() {} }), createElement(NoEvaluations, { onBuild() {} })]) expect(opener(html(el))).not.toMatch(/\sdisabled=""/);
  });
});
