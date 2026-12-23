import { beforeEach, describe, expect, it, vi } from "vitest";

let session: object | null = null;
const calls: string[] = [];
vi.mock("react", async (real) => ({ ...(await real<object>()), useState: (v: unknown) => [v, () => {}], useEffect: (f: () => void) => void f() }));
vi.mock("@/lib/use-session", async (real) => ({ ...(await real<object>()), loadSession: () => Promise.resolve(session) }));
vi.stubGlobal("fetch", (url: unknown) => {
  calls.push(String(url));
  return Promise.resolve(new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
});

import { useAppRows } from "@/components/apps/use-rows";

/** A read this person is refused goes on the audit trail and, ten times over, raises an alert: it is not sent. */
describe("Apps and agents asks for the sign-in apps only for who may read them", () => {
  beforeEach(() => void (calls.length = 0));
  const opened = async (s: object | null) => {
    session = s;
    useAppRows();
    await new Promise((r) => setTimeout(r, 20));
    return calls.some((c) => c.includes("/api/authz/apps"));
  };
  it("an operator: no; whoever holds identity everywhere, to read, or somewhere: yes", async () => {
    expect(await opened({ permissions: ["view", "run", "approve", "deploy", "request"] })).toBe(false);
    expect(calls.some((c) => c.includes("/api/workloads/register"))).toBe(true);
    expect(await opened(null)).toBe(false);
    expect(await opened({ permissions: ["view", "identity"] })).toBe(true);
    calls.length = 0;
    expect(await opened({ permissions: ["view"], reads: ["audit.read"] })).toBe(true);
    calls.length = 0;
    expect(await opened({ permissions: ["view"], scopedPermissions: { identity: ["country:in"] } })).toBe(true);
  });
});
