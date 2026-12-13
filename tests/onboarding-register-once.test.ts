import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// W3-onboarding-19: /workloads reads the register once. The page's register read is handed to the use-cases section
// through its `register` prop, so that section gives the shell's read hook a null path (no read). Every path the
// page gives the hook is recorded; the V2-02 mutant (the prop dropped) asks for the register twice.
const asked: (string | null)[] = [];
vi.mock("@/lib/data/resource", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/data/resource")>();
  return {
    ...real,
    useResource: (path: string | null, read: (b: unknown) => unknown) => {
      asked.push(path);
      if (path === "/api/workloads/register") return { status: "ok", data: read({ workloads: [{ id: "w-1", kind: "agent", name: "Triage", state: "approved" }] }), error: null, reload: () => {}, retry: () => {} };
      return { status: "loading", data: undefined, error: null, reload: () => {}, retry: () => {} };
    },
  };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/workloads" }));

import { WorkloadRegister } from "@/components/onboarding/register";
import { REGISTER_PATH } from "@/lib/api/onboarding";

describe("the register is read once on /workloads (W3-onboarding-19)", () => {
  it("one register read; the use-cases section gives the hook a null path", () => {
    asked.length = 0;
    const html = renderToStaticMarkup(createElement(WorkloadRegister, { fallback: null }));
    expect(REGISTER_PATH).toBe("/api/workloads/register");
    expect(html).toContain("Triage");
    expect(html).toContain('id="use-cases"');
    expect(asked.filter((p) => p === REGISTER_PATH)).toHaveLength(1);
    expect(asked).toContain(null);
  });
});
