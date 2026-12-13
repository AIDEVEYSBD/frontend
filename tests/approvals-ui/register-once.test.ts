import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, useEffect, useState, type ComponentProps, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import { readFileSync } from "node:fs";

/* W3-approvals-ui-V1-08 (fix round 1, found measuring item 14): the shell's useResource shares no read between hook
   instances, so every component that named a workload read GET /api/workloads/offers itself: one read per findings
   drill link on /outcomes, one per acceptance record, two on /findings. A page now reads the register once and shares
   it (WorkloadOffersProvider + useOffers), and a closed drill link reads nothing. Hooks mounted for real (mount.ts). */

vi.mock("@/components/drill", async () => ({
  ...(await import("./support")),
  // A closed drill link: its subtitle is drawn only when it opens.
  DrillLink: ({ children }: { children: ReactNode }) => createElement("span", null, children),
  useDrill: () => ({ open() {} }),
}));

// The shell's resource hook, as it is, with its calls counted (a closed link must not even ask for the register).
const asked: (string | null)[] = [];
vi.mock("@/components/shell/resource", async (real) => {
  const mod = await real<typeof import("@/components/shell/resource")>();
  return { ...mod, useResource: (path: string | null, ...rest: unknown[]) => (asked.push(path), (mod.useResource as (...a: unknown[]) => unknown)(path, ...rest)) };
});

import { FindingsDrillLink, WorkloadOffersProvider, useOffers, useWorkloadName } from "@/components/finding-marks";
import { html } from "./support";
import { mount, pass, stage, unstage, type StubDocument } from "./mount";

const OFFERS = [{ id: "sbom-scan", name: "SBOM scanner", kind: "application", line: "", inputs: [], gates: [] }];

let doc: StubDocument;
let root: Root | null = null;
const calls: string[] = [];
const offersReads = () => calls.filter((u) => u.split("?")[0] === "/api/workloads/offers").length;
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const names: string[] = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  doc = stage();
  calls.length = 0;
  names.length = 0;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push(url);
    return new Response(JSON.stringify({ offers: OFFERS, workloads: OFFERS }), { status: 200, headers: { "content-type": "application/json" } });
  });
});

afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  unstage();
});

/** A record that names its workload, as an acceptance record or a findings row does; renders nothing. */
function Named({ id }: { id: string }) {
  names.push(useWorkloadName()(id));
  return null;
}

describe("the workload register is read once per page", () => {
  it("five components under a page's one read ask once, even those drawn after it answered", async () => {
    // Identical GETs in flight already share one request (lib/api/shell.ts), so components drawn together would hide
    // the defect: the repeats came from rows drawn after the register had answered (outcome cells and acceptance
    // records appear once their own list arrives). Here two rows are drawn at once and three more a second later.
    function Page() {
      const offered = useOffers();
      const [rows, setRows] = useState(2);
      useEffect(() => {
        const t = setTimeout(() => setRows(5), 1000);
        return () => clearTimeout(t);
      }, []);
      return createElement(WorkloadOffersProvider, { value: offered }, ...Array.from({ length: rows }, (_, n) => createElement(Named, { key: n, id: "sbom-scan" })));
    }
    root = mount(doc, Page);
    await pass(10, advance);
    await advance(1500);
    await pass(10, advance);
    expect(offersReads()).toBe(1);
    expect(names.slice(-5)).toEqual(Array(5).fill("SBOM scanner"));
  });

  it("a component outside such a page still reads the register itself", async () => {
    root = mount(doc, () => createElement(Named, { id: "sbom-scan" }));
    await pass(10, advance);
    expect(offersReads()).toBe(1);
    expect(names.at(-1)).toBe("SBOM scanner");
  });

  it("a closed findings drill link does not ask for the register", () => {
    asked.length = 0;
    html(createElement("div", null, ...[1, 2, 3].map((n) => createElement(FindingsDrillLink, { href: "/findings?workload=sbom-scan&severity=high", title: "Open" } as ComponentProps<typeof FindingsDrillLink>, String(n)))));
    expect(asked.filter((p) => p === "/api/workloads/offers")).toEqual([]);
  });

  it("the findings, acceptance and outcomes pages share their one read", () => {
    for (const file of ["components/findings.tsx", "components/acceptance.tsx", "components/outcomes.tsx"]) {
      const src = readFileSync(file, "utf8");
      expect(src, file).toContain("<WorkloadOffersProvider value={offered}>");
      expect(src.match(/useWorkloadOffers\(\)/g) ?? [], file).toHaveLength(1);
    }
  });
});
