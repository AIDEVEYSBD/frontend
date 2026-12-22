import { describe, expect, it } from "vitest";
import { LOCKDOWN_HOLDS } from "@/components/operate";
import { TIER_CHOICES } from "@/components/use-cases-dialog";
import { BASELINE, CHANGES_LABEL, liveSettings } from "@/lib/baseline-policies";

/** Item 83: the 22 baseline policies say only what the service does, for platform-built agents, external agents and apps. */

const all = (id: string) => {
  const p = BASELINE.find((x) => x.id === id)!;
  return [p.name, p.requires, ...p.settings.map((s) => `${s.name}: ${s.value}`)].join("\n");
};

describe("baseline policy sentences", () => {
  it("is the same 22, each with controls, settings and a way it changes", () => {
    expect(BASELINE.map((p) => p.id)).toEqual(Array.from({ length: 22 }, (_, i) => `BP-${String(i + 1).padStart(2, "0")}`));
    for (const p of BASELINE) expect([p.controls.length > 0, p.settings.length > 0, Boolean(CHANGES_LABEL[p.changes])], p.id).toEqual([true, true, true]);
  });

  it("BP-09: the run's own starter may answer by default, so it is a default and not fixed", () => {
    expect(BASELINE.find((p) => p.id === "BP-09")!.kind).toBe("default");
    expect(all("BP-09")).not.toMatch(/never the one who started/);
    expect(all("BP-09")).toMatch(/started the run: may answer/);
  });

  it("BP-11: a rollback needs approve and a second person", () => {
    expect(all("BP-11")).not.toMatch(/configure permission/);
    expect(all("BP-11")).toMatch(/Rollback: needs the approve permission and a second person/);
  });

  it("BP-15: a breaker can open for one agent or app, and every tool of an external one counts", () => {
    expect(all("BP-15")).not.toMatch(/no breaker for one agent/);
    expect(all("BP-15")).toMatch(/for one agent or app/);
    expect(all("BP-15")).toMatch(/every tool counts/);
  });

  it("BP-02: https only", () => {
    expect(all("BP-02")).toContain("over https");
    expect(all("BP-02")).not.toMatch(/http or https/);
  });

  it("BP-04 and BP-11: a high tier's writes wait until the policy names a gate; an app is answered before it is approved, by which setting", () => {
    expect(all("BP-04")).toMatch(/risk tier is high, until the policy names a gate of its own/);
    for (const id of ["BP-04", "BP-11"]) expect(all(id)).toMatch(/app.*(answered).*'Applications need approval' is set to 'Refuse until approved'/);
    expect(all("BP-11")).not.toMatch(/Second admin for use cases, agents, apps/);
  });

  it("BP-06, 08, 13, 18 and 19 say what tests on the service found", () => {
    expect(all("BP-06")).toMatch(/recorded in a reply or a call that acts outside/);
    expect(all("BP-06")).toMatch(/sensitive data coming in is recorded/);
    expect(all("BP-08")).toMatch(/with no use case, an external agent's run takes on the higher class/);
    expect(all("BP-13")).toMatch(/Past a limit: raise it for a person/);
    expect(all("BP-18")).toMatch(/a peer whose card changed, once a rescan finds it/);
    expect(all("BP-19")).toMatch(/external agent's or app's grants are not checked/);
  });

  it("a rule that does not reach external agents or apps says so", () => {
    for (const id of ["BP-01", "BP-05", "BP-07", "BP-08", "BP-10", "BP-12", "BP-19"]) expect(all(id), id).toMatch(/\bnot\b|\bno\b|kept as sent/);
    expect(all("BP-07")).toMatch(/external agent's tool calls, results and own entries: kept as sent/);
    expect(all("BP-12")).toMatch(/external agent or app the tier is recorded with its approval and not checked/);
  });

  it("the guardian row does not claim it does nothing while per-run limits can still act", () => {
    expect(all("BP-13")).not.toContain("does nothing");
    expect(JSON.stringify(liveSettings("guardian", { agents: "*" }))).not.toContain("does nothing");
  });

  it("BP-17 and the lock dialog: external calls are refused, platform-built writes wait for a person", () => {
    for (const said of [all("BP-17"), LOCKDOWN_HOLDS]) {
      expect(said).toMatch(/every model and tool call/);
      expect(said).toMatch(/refused until|refuses every new run/);
      expect(said).toMatch(/writes and outside-acting calls wait for a person/i);
      expect(said).not.toMatch(/runs in flight go on with writes held|across the estate for a person/);
    }
  });

  it("the tiers a use case picks still read their names from BP-12", () => {
    expect(TIER_CHOICES.map((t) => t.label)).toEqual(["L0 Assist", "L1 Supervised", "L2 Bounded", "L3 Conditional", "L4 High", "L5 Full"]);
  });
});
