import { describe, expect, it } from "vitest";
import { changeLines, ruleLines } from "@/components/inbox/request-facts";

const of = (l: { k: string; lines: string[] }[] | null, k: string) => l?.find((x) => x.k === k)?.lines;
const names = { person: (id: string) => (id === "u1" ? "Ana Lopez" : null), where: (r: string[]) => (r[0] === "country:DE" ? "Country: Germany" : r.join()), type: (t: string) => (t === "country" ? "Country" : t) };

describe("what an approver is asked to agree to, in words", () => {
  it("names an agent's models, limits and the checks only recorded", () => {
    const l = ruleLines("agent", { model: "small", models: ["small", "large"], fallbacks: ["large"], limits: { cost_per_day_usd: 25, requests_per_minute: 60 }, data_class: "confidential", injection: "block", screening: { "prompt:x.y": "flag" } },
      { controls: [{ control: "prompt:x.y", label: "Jailbreak, on prompts", where: "prompt", softenable: true }], presets: [] });
    expect(of(l, "Models")).toEqual(["small (used unless the app names another)", "large", "If one fails: large"]);
    expect(of(l, "Limits")).toEqual(["$25 a day", "60 requests a minute"]);
    expect(of(l, "If you choose Enforce")?.at(-1)).toBe("Jailbreak");
  });
  it("says when nothing limits it, and never invents a screening line for an application", () => {
    const l = ruleLines("application", { models: [], budget: null, rate_per_minute: null });
    expect(of(l, "Models")).toEqual(["Any model Saros offers"]);
    expect(of(l, "Limits")).toEqual(["No spending limit"]);
    expect(of(l, "If you choose Enforce")).toBeUndefined();
    expect(ruleLines("agent", null)).toEqual([]);
  });
  it("puts a web app's roles, access and place in words", () => {
    const l = changeLines({ op: "change", call: "setup_app", args: [{ name: "desk", label: "Desk", actions: [{ name: "close_case", means: "Close a case" }], roles: [{ name: "agent", actions: ["close_case"] }],
      client: { kind: "confidential", redirect_uris: ["https://desk.example/cb"], secret_hash: "h4sh" }, grants: [{ principal: { user: "u1" }, role: "agent", scopes: ["country:DE"] }, { principal: { user: "u2" }, role: "agent", everywhere: true }] }] }, names);
    expect(of(l, "Roles")).toEqual(["Agent: Close a case"]);
    expect(of(l, "Who gets access")).toEqual(["Ana Lopez: Agent, Country: Germany", "A person whose name could not be read: Agent, everywhere"]);
    expect(JSON.stringify(l)).not.toContain("h4sh");
  });
  it("puts new places in words, a parent from the same request included", () => {
    const l = changeLines({ call: "set_up_scopes", args: [{ types: [{ name: "site", label: "Site" }], values: [{ type: "country", value: "SE", label: "Sweden" }, { type: "site", value: "v", label: "Vasteras", parent: "country:SE" }] }] }, names);
    expect(of(l, "New kinds of place")).toEqual(["Site"]);
    expect(of(l, "New places")).toEqual(["Sweden (Country)", "Vasteras (Site), inside Sweden"]);
    expect(changeLines({ call: "patch_role", args: ["a"] }, names)).toBeNull();
  });
});
