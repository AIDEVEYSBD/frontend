import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { stage, teardown, type Stage } from "./onboarding/stub-dom";
import type { BoundRegistry } from "@/lib/api/onboarding";

/**
 * The tool-server list keeps the newest answer (W3-onboarding-16): `useMcp().refresh` numbers its reads, and an answer
 * older than the newest read asked is dropped, so two list reads landing out of order never put the older list over the
 * newer one while an approval dialog is open over it. The reads are held here at the function the hook calls.
 */

const pending = vi.hoisted(() => [] as { resolve: (r: BoundRegistry) => void; reject: (e: Error) => void }[]);
vi.mock("@/lib/api/onboarding", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/onboarding")>()),
  listToolServers: () => new Promise<BoundRegistry>((resolve, reject) => pending.push({ resolve, reject })),
}));

import { useMcp } from "@/lib/use-mcp";

const list = (digest: string): BoundRegistry => ({ servers: [{ id: "case-desk", pin: { digest } } as never], count: 1, two_person: true, scoped: false });

let s: Stage;
beforeEach(() => {
  s = stage();
  pending.length = 0;
});
afterEach(() => teardown());

describe("two list reads landing out of order (W3-onboarding-16)", () => {
  let seen: ReturnType<typeof useMcp>;
  function Probe() {
    seen = useMcp();
    return null;
  }

  it("keeps the newer answer when the older one lands last", async () => {
    s.mount(createElement(Probe));
    await s.wait(0); // the mount's read
    expect(pending).toHaveLength(1);
    act(() => void seen.refresh()); // a newer read while the first is out
    expect(pending).toHaveLength(2);
    await act(async () => pending[1].resolve(list("sha256:newer")));
    expect(seen.servers?.[0].pin?.digest).toBe("sha256:newer");
    await act(async () => pending[0].resolve(list("sha256:older")));
    expect(seen.servers?.[0].pin?.digest).toBe("sha256:newer");
  });

  it("an older read failing after a newer answer does not overwrite it with an error", async () => {
    s.mount(createElement(Probe));
    await s.wait(0);
    act(() => void seen.refresh());
    await act(async () => pending[1].resolve(list("sha256:newer")));
    await act(async () => pending[0].reject(new Error("the older read failed")));
    expect(seen.error).toBe("");
    expect(seen.servers?.[0].pin?.digest).toBe("sha256:newer");
  });
});
