import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { OwnOnlyLine } from "@/components/own-only";
import { AgentsInsidePanel, insideView } from "@/components/agents-inside";
import { runListOf } from "@/components/runs";
import { subagentsOf } from "@/lib/api/subagents";
import { gatesSub, ownOnlyOf } from "@/lib/own-only";
import { ToastProvider } from "@/components/kit/Toast";

/** Screens 49 and 51: someone who may see only their own runs is told so, and who can give more, never "none recorded". */

const OWN = { said: "You can see only the runs you started. The Auditor role sees every run.", who: { role: "Access admin", people: ["Ada"], link: "/access" } };
const text = (el: React.ReactElement) => renderToStaticMarkup(<ToastProvider>{el}</ToastProvider>).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const ZERO = { name: "triage", source: "reported", declared: true, runs: 0, model_calls: 0 };

describe("only your own runs", () => {
  it("is read from the run list, and is null for whoever sees them all", () => {
    expect(runListOf({ runs: [], own_only: OWN }).ownOnly).toEqual({ said: OWN.said, who: { role: "Access admin", people: ["Ada"], link: null }, whose: "of yours" });
    expect(runListOf({ runs: [] }).ownOnly).toBeNull();
    expect(runListOf({ runs: [], own_only: { said: "" } }).ownOnly).toBeNull();
  });
  it("says others may exist, what is seen and who can give more, with nothing to press", () => {
    const said = text(<OwnOnlyLine own={runListOf({ runs: [], own_only: OWN }).ownOnly!} none />);
    expect(said).toContain("There may be others");
    expect(said).toContain("The Auditor role sees every run");
    expect(said).toContain("Who can give it: Access admin: Ada.");
    expect(said).not.toMatch(/recorded/);
  });
  it("labels a count of waiting gates as those of their runs, whatever the inbox lists", () => {
    const own = ownOnlyOf(OWN);
    expect([gatesSub(own, "no gates open"), gatesSub(ownOnlyOf({ ...OWN, apps: true }), "x"), gatesSub(null, "no gates open")]).toEqual(["in runs of yours", "in runs of your apps", "no gates open"]);
  });
  it("Agents inside shows that in place of a table of zeros, and above a table that leaves runs out", () => {
    const none = subagentsOf({ agent: { id: "a", kind: "saved" }, reason: null, agents: [ZERO], totals: { runs: 0 }, own_only: OWN });
    expect(insideView(none, "").kind).toBe("own");
    const said = text(<AgentsInsidePanel of={{ agent: "a" }} answer={none} error="" again={() => {}} />);
    expect(said).toContain("only the runs you started");
    expect(said).not.toContain("Model calls");
    const some = subagentsOf({ agent: { id: "a", kind: "saved" }, reason: null, agents: [{ ...ZERO, runs: 1 }], totals: { runs: 1 }, own_only: OWN });
    expect(insideView(some, "").kind).toBe("table");
    expect(text(<AgentsInsidePanel of={{ agent: "a" }} answer={some} error="" again={() => {}} />)).toMatch(/only the runs you started.*Model calls/);
    expect(insideView(subagentsOf({ agent: { id: "a", kind: "saved" }, agents: [ZERO], totals: { runs: 0 } }), "").kind).toBe("table");
  });
});
