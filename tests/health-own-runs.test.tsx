import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/observability/health" }));

import { HealthView } from "@/components/observability-health";
import { healthOf } from "@/lib/api/assurance";

const own_only = { said: "You can see only the runs you started. The Auditor role sees every run.", who: { role: "Access admin", people: ["Admin"] } };
const zero = { runs: { failed: 0 }, workers: { live: [], running: true, within_s: 30 }, controls: {}, alerts: { items: [], count: 0 }, dependencies: {}, telemetry: { traces: {}, logs: { configured: true, destination: "log" } } };
const text = (answer: object) => renderToStaticMarkup(<HealthView h={healthOf(answer)} />).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("Platform health for someone who sees only their own runs", () => {
  const mine = { ...zero, runs_hidden: true, own_only, queue: null };

  it("says the counts are of their runs, and tells of the service only whether it works", () => {
    const said = text(mine);
    expect(said).toContain("in flight now · only runs of yours");
    expect(said).toContain("None you can see failed in the window.");
    expect(said).toContain("Up: a worker is running.");
    expect(said).not.toMatch(/waiting to be taken|live worker processes|behind|0 waiting/);
    expect(text({ ...mine, workers: { live: [], running: false } })).toContain("Down: no worker is running.");
  });

  it("is as before for whoever sees every run", () => {
    const said = text({ ...zero, queue: { due: 2 }, workers: { live: [{ id: "w" }], running: true } });
    expect(said).toContain("waiting to be taken");
    expect(said).toContain("No run failed in the window.");
    expect(said).not.toMatch(/you can see|of yours|a worker is running/);
  });
});
