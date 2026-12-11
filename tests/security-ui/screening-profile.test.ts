import { afterEach, describe, expect, it, vi } from "vitest";
import { type PolicyChange } from "@/lib/api/l9";
import { proposeScreening } from "@/components/screening-profile";

/** Screening modes per workload and per family, the workload's controls card, and the outside-blocks line. */

const me = vi.hoisted(() => ({ permissions: ["view", "configure"] as string[] }));
vi.mock("@/lib/use-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/use-session")>()),
  useSession: () => ({ session: { appRoles: me.permissions.includes("configure") ? ["administrator"] : ["auditor"], permissions: me.permissions }, loaded: true, can: (x: string) => me.permissions.includes(x), signOut: async () => {} }),
}));

afterEach(() => vi.unstubAllGlobals());

describe("the screening profile save", () => {
  it("a save with profile and mode changed files the profile once and names it when the mode fails", async () => {
    const sent: unknown[] = [];
    const filed: string[] = [];
    let n = 0;
    const propose = async (body: unknown) => {
      sent.push(body);
      n += 1;
      return (n === 1 ? { id: "pc-1", state: "proposed", diff: { changes: [{ field: "screening" }] } } : { id: "pc-2", state: "proposed", diff: { changes: [] } }) as unknown as PolicyChange;
    };
    const base = { target: { kind: "attached" as const, id: "sast" }, effective_at: null, reason: "probe" };
    await expect(proposeScreening(base, { screening: { "modelarmor.prompt.pi_and_jailbreak": "flag" }, screening_mode: "monitor" }, propose, (m, part) => filed.push(`${part}:${m.id}`))).rejects.toThrow(
      /^The profile change was proposed as pc-1; the mode change was not: .*pc-2/,
    );
    expect(sent).toEqual([
      { ...base, proposed: { screening: { "modelarmor.prompt.pi_and_jailbreak": "flag" } } },
      { ...base, proposed: { screening_mode: "monitor" } },
    ]);
    // The profile is filed once and handed back at once, so the caller drops it from its draft before the mode is tried.
    expect(filed).toEqual(["profile:pc-1"]);
  });
});

