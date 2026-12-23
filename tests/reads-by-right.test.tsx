import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

let held: { permissions: string[]; reads?: string[] } | null = null;
vi.mock("next/navigation", () => ({ usePathname: () => "/ledger", useRouter: () => ({ push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/use-session", async (real) => ({ ...(await real<object>()), useSession: () => ({ loaded: held !== null, session: held && { roles: [], appRoles: [], ...held }, can: (p: string) => Boolean(held?.permissions.includes(p)) }) }));

import { ApiKeys } from "@/components/api-keys";
import { LedgerView } from "@/components/chain";

/** What an Operator's page asks for by itself is never refused: the two parts that asked anyway now say who may see them. */
describe("a part this person may not read is not asked for", () => {
  beforeEach(() => void (held = null));
  const operator = { permissions: ["view", "run", "approve", "deploy", "request"] };
  it("the API keys", () => {
    expect(renderToStaticMarkup(h(ApiKeys))).toContain("Reading the keys");
    held = operator;
    expect(renderToStaticMarkup(h(ApiKeys))).toContain("Only an access admin or an auditor can see the API keys.");
    held = { permissions: ["view"], reads: ["audit.read"] };
    expect(renderToStaticMarkup(h(ApiKeys))).not.toContain("Only an access admin");
  });
  it("the check of the record: audit.read only, not identity", () => {
    held = { permissions: ["view", "identity"] };
    expect(renderToStaticMarkup(h(LedgerView))).toContain("Only someone who may read the audit trail");
    held = { permissions: ["view"], reads: ["audit.read"] };
    expect(renderToStaticMarkup(h(LedgerView))).toContain("Check again");
  });
});
