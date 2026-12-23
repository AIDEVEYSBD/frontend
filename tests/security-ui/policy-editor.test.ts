import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import type { ScreeningControl, ScreeningControls } from "@/lib/api/connections";
import { INJECTION_ALIAS, detectorState, detectorsOf, effectiveFlags, flaggedSummary, policyFor, setDetector } from "@/lib/screening-detectors";
import { limitProblem, limitWords, modelOptions, routingProblem } from "@/lib/agent-policy-view";
import { DetectorList, DetectorRow, MODE_LINE, ScreeningProfile, proposeScreening } from "@/components/screening-profile";
import { policyRows } from "@/components/apps/agent-policy";
import type { AttachedRow } from "@/lib/attached";
import { html, textOf } from "./harness";

/** The service's own check of its screener, answering: what the lines about screening and child safety are read from. */
vi.mock("@/components/screener-health", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/screener-health")>()),
  useScreenerHealth: () => ({ status: "ready", data: { ok: true, implementation: "model_armor", fail_closed: true, detail: { child_safety: true } } }),
}));

vi.mock("@/lib/use-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/use-session")>()),
  useSession: () => ({ session: { email: "a@example.com", permissions: ["view", "configure"], appRoles: ["administrator"] }, loaded: true, can: (x: string) => ["view", "configure"].includes(x), signOut: async () => {} }),
}));

afterEach(() => vi.unstubAllGlobals());

/** The service's list, built as agentfactory/attached/profile.py `controls()` builds it. */
const WHERE: Record<string, string> = {
  prompt: "on prompts",
  tool_result: "on tool results",
  reply: "on replies and proposed tool calls",
  broker_args: "on arguments of tools the platform calls",
  broker_result: "on results of tools the platform calls",
};
const SHORT: Record<string, string> = {
  "deployment.pattern": "Deployment patterns",
  "platform.override": "Instruction override (platform)",
  "platform.jailbreak": "Jailbreak (platform)",
  "platform.credential": "Secrets (platform)",
  "modelarmor.pi_and_jailbreak": "Prompt injection and jailbreak (Model Armor)",
  "modelarmor.malicious_uris": "Malicious URIs (Model Armor)",
  "modelarmor.rai.dangerous": "Dangerous content (Model Armor)",
  "modelarmor.rai": "Responsible AI, type not named (Model Armor)",
  "modelarmor.sdp": "Secrets and sensitive data (Model Armor)",
  "modelarmor.csam": "Child safety (Model Armor)",
};
const INJ = ["deployment.pattern", "platform.override", "platform.jailbreak", "modelarmor.pi_and_jailbreak"];
const SOFT: Record<string, string[]> = {
  prompt: [...INJ, "modelarmor.malicious_uris", "modelarmor.rai.dangerous", "modelarmor.rai"],
  tool_result: [...INJ, "modelarmor.malicious_uris", "modelarmor.rai.dangerous", "modelarmor.rai"],
  reply: ["platform.credential", "modelarmor.pi_and_jailbreak", "modelarmor.malicious_uris", "modelarmor.rai.dangerous", "modelarmor.rai", "modelarmor.sdp"],
  broker_args: ["deployment.pattern", "platform.credential", "modelarmor.pi_and_jailbreak", "modelarmor.malicious_uris", "modelarmor.rai.dangerous", "modelarmor.rai", "modelarmor.sdp"],
  broker_result: [...INJ, "modelarmor.malicious_uris", "modelarmor.rai.dangerous", "modelarmor.rai"],
};
const control = (where: string, hit: string, softenable: boolean): ScreeningControl => ({ control: `${where}:${hit}`, label: `${SHORT[hit]}, ${WHERE[where]}`, where, softenable });
const CONTROLS: ScreeningControl[] = [
  ...Object.entries(SOFT).flatMap(([w, hits]) => hits.map((h) => control(w, h, true))),
  ...Object.keys(WHERE).map((w) => control(w, "modelarmor.csam", false)),
];
const PRESET = [
  ...["prompt", "tool_result"].flatMap((w) => ["platform.override", "platform.jailbreak", "modelarmor.pi_and_jailbreak"].map((h) => `${w}:${h}`)),
  ...Object.entries(SOFT).flatMap(([w, hits]) => ["modelarmor.malicious_uris", "modelarmor.rai.dangerous"].filter((h) => hits.includes(h)).map((h) => `${w}:${h}`)),
].sort();
const LIST: ScreeningControls = { controls: CONTROLS, presets: [{ name: "security_testing", label: "Security testing (SAST/DAST)", flags: PRESET } as ScreeningControls["presets"][number]] };

const soft = detectorsOf(CONTROLS.filter((c) => c.softenable));
const det = (hit: string) => soft.find((d) => d.hit === hit)!;

describe("screening detectors, one row each", () => {
  it("groups every place of a detector into one row, and names it without its place (a comma in the name kept)", () => {
    expect(soft.map((d) => d.hit)).toEqual([...INJ, "modelarmor.malicious_uris", "modelarmor.rai.dangerous", "modelarmor.rai", "platform.credential", "modelarmor.sdp"]);
    expect(soft).toHaveLength(new Set(CONTROLS.filter((c) => c.softenable).map((c) => c.control.split(":")[1])).size);
    expect(det("modelarmor.rai").label).toBe("Responsible AI, type not named (Model Armor)");
    expect(det("modelarmor.malicious_uris").places.map((p) => p.where)).toEqual(["prompt", "tool_result", "reply", "broker_args", "broker_result"]);
    expect(det("platform.override").places.map((p) => p.place)).toEqual(["on prompts", "on tool results", "on results of tools the platform calls"]);
  });

  it("one toggle sets a detector at every place; set differently by place it reads Mixed", () => {
    const flags = setDetector([], det("modelarmor.rai.dangerous"), "flag");
    expect(flags).toHaveLength(5);
    expect(detectorState(det("modelarmor.rai.dangerous"), flags)).toBe("flag");
    expect(detectorState(det("modelarmor.rai.dangerous"), flags.slice(1))).toBe("mixed");
    expect(detectorState(det("modelarmor.rai.dangerous"), setDetector(flags, det("modelarmor.rai.dangerous"), "block"))).toBe("block");
  });

  it("a stored injection: \"flag\" shows as the alias's detectors flagged, Mixed where the alias does not reach every place", () => {
    const flags = effectiveFlags({}, "flag");
    expect(flags).toEqual([...INJECTION_ALIAS].sort());
    expect(detectorState(det("platform.override"), flags)).toBe("flag");
    expect(detectorState(det("platform.jailbreak"), flags)).toBe("flag");
    expect(detectorState(det("deployment.pattern"), flags)).toBe("mixed");
    expect(detectorState(det("modelarmor.pi_and_jailbreak"), flags)).toBe("mixed");
    expect(detectorState(det("modelarmor.malicious_uris"), flags)).toBe("block");
  });

  it("the security-testing preset reads as override, jailbreak and Model Armor injection mixed, URIs and dangerous content flagged", () => {
    expect(detectorState(det("platform.override"), PRESET)).toBe("mixed");
    expect(detectorState(det("platform.jailbreak"), PRESET)).toBe("mixed");
    expect(detectorState(det("modelarmor.pi_and_jailbreak"), PRESET)).toBe("mixed");
    expect(detectorState(det("modelarmor.malicious_uris"), PRESET)).toBe("flag");
    expect(detectorState(det("modelarmor.rai.dangerous"), PRESET)).toBe("flag");
    expect(flaggedSummary(soft, PRESET)).toEqual({ all: ["Malicious URIs (Model Armor)", "Dangerous content (Model Armor)"], some: ["Instruction override (platform)", "Jailbreak (platform)", "Prompt injection and jailbreak (Model Armor)"] });
  });
});

describe("a save means what the rows show", () => {
  it("an untouched draft sends nothing, with or without the alias", () => {
    expect(policyFor(effectiveFlags({}, "flag"), { screening: {}, injection: "flag" })).toEqual({});
    const own = { "reply:modelarmor.sdp": "flag" as const };
    expect(policyFor(effectiveFlags(own, "block"), { screening: own, injection: "block" })).toEqual({});
    expect(policyFor(effectiveFlags({ ...own, "prompt:platform.override": "flag" }, "flag"), { screening: { ...own, "prompt:platform.override": "flag" }, injection: "flag" })).toEqual({});
  });

  it("with the alias kept, a new flag is written to screening and injection stays", () => {
    const flags = setDetector(effectiveFlags({}, "flag"), det("modelarmor.sdp"), "flag");
    expect(policyFor(flags, { screening: {}, injection: "flag" })).toEqual({ screening: { "broker_args:modelarmor.sdp": "flag", "reply:modelarmor.sdp": "flag" } });
  });

  it("an alias detector set back to block turns injection to block and writes the alias flags still meant", () => {
    const flags = setDetector(effectiveFlags({}, "flag"), det("platform.override"), "block");
    const out = policyFor(flags, { screening: {}, injection: "flag" });
    expect(out.injection).toBe("block");
    expect(Object.keys(out.screening ?? {}).sort()).toEqual(INJECTION_ALIAS.filter((c) => !c.endsWith(":platform.override")).sort());
    // Round trip: what is sent means exactly what the rows showed.
    expect(effectiveFlags(out.screening ?? {}, out.injection ?? "flag")).toEqual(flags);
  });

  it("the preset pressed on an injection: \"flag\" agent sends injection: \"block\" and the preset's flags", () => {
    const out = policyFor(PRESET, { screening: {}, injection: "flag" });
    expect(out.injection).toBe("block");
    expect(Object.keys(out.screening ?? {}).sort()).toEqual(PRESET);
    expect(effectiveFlags(out.screening ?? {}, "block")).toEqual(PRESET);
  });

  it("never turns injection to flag on its own", () => {
    expect(policyFor([...INJECTION_ALIAS], { screening: {}, injection: "block" }).injection).toBeUndefined();
  });
});

describe("the screening section", () => {
  const agent = (over: Record<string, unknown> = {}) => ({ id: "pentest", name: "Pentest", screening_off: false, injection: "block", screening: {}, ...over }) as unknown as AttachedRow;

  it("draws one row per detector with one toggle, Mixed and By place only where the places differ, the control keys out of the main text", () => {
    const rows = soft.map((d) => html(createElement(DetectorRow, { d, flags: PRESET, onFlags: () => {}, open: false, onOpen: () => {} })));
    const mixed = rows.filter((r) => textOf(r).includes("Mixed"));
    expect(mixed).toHaveLength(3);
    expect(mixed.every((r) => textOf(r).includes("By place"))).toBe(true);
    expect(rows.filter((r) => textOf(r).includes("By place"))).toHaveLength(3);
    // Each row is one radiogroup of two: Block and Flag.
    for (const r of rows) expect(r.match(/role="radio"/g)).toHaveLength(2);
    expect(rows.some((r) => textOf(r).includes("prompt:"))).toBe(false);
    // A mixed row has neither choice selected.
    expect(mixed[0]).not.toMatch(/aria-checked="true"/);
  });

  it("By place lists the detector's places, each with its own toggle and its control key", () => {
    const open = textOf(html(createElement(DetectorRow, { d: det("platform.override"), flags: PRESET, onFlags: () => {}, open: true, onOpen: () => {} })));
    expect(open).toContain("On prompts");
    expect(open).toContain("prompt:platform.override");
    expect(open).toContain("broker_result:platform.override");
  });

  it("Monitor hides the per-detector rows; Enforce draws one per detector", () => {
    const list = (mode: "enforce" | "monitor") =>
      html(createElement(DetectorList, { mode, off: false, state: "read", detectors: soft, flags: [], onFlags: () => {}, opened: {}, onOpen: () => {} }));
    expect(list("monitor")).toBe("");
    expect(list("enforce").match(/data-detector=/g)).toHaveLength(soft.length);
    expect(MODE_LINE.monitor).toBe("Saros records, flags and alerts. It never refuses, holds or changes a call because of its content.");
  });

  it("child safety is one detector over its five places, said in one line", () => {
    const locked = detectorsOf(CONTROLS.filter((c) => !c.softenable));
    expect(locked).toHaveLength(1);
    expect(locked[0]).toMatchObject({ hit: "modelarmor.csam", label: "Child safety (Model Armor)" });
    expect(locked[0].places).toHaveLength(5);
    const text = textOf(html(createElement(ScreeningProfile, { agent: agent(), awaiting: false, onSaved: () => {} })));
    expect(text.match(/always blocks/g)).toHaveLength(1);
    expect(text).not.toMatch(/always block\b/);
  });

  it("the editor has no Injection filter dropdown, and its own save never sends injection", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(__dirname, "..", "..", "components/attached-agents.tsx"), "utf8");
    expect(src).not.toContain("Injection filter");
    const editor = src.slice(src.indexOf("export function AgentPolicyEditor"), src.indexOf("function ago("));
    // Before approval: the patch names its fields, injection not among them; after: the split is given the agent's own injection.
    expect(editor).toMatch(/setAttachedPolicy\(\{ id: agent\.id, grants, gate_at, model, models, fallbacks, limits/);
    expect(editor).not.toMatch(/injection: draft|draft\.injection/);
    expect(editor).toContain("injection: agent.injection");
  });

  it("an approved agent's screening and its injection alias go in one reviewed proposal; the mode in its own", async () => {
    const asked: Record<string, unknown>[] = [];
    const propose = async (body: { proposed: Record<string, unknown> }) => {
      asked.push(body.proposed);
      return { id: `chg-${asked.length}`, diff: { changes: [{ field: "screening_mode" }] }, proposed: body.proposed } as never;
    };
    const base = { target: { kind: "attached" as const, id: "pentest" }, effective_at: null, reason: "SAST work" };
    const changes = { ...policyFor(PRESET, { screening: {}, injection: "flag" }), screening_mode: "monitor" as const };
    await proposeScreening(base, changes, propose as never, () => {});
    expect(asked[0]).toEqual({ screening: Object.fromEntries(PRESET.map((c) => [c, "flag"])), injection: "block" });
    expect(asked[1]).toEqual({ screening_mode: "monitor" });
  });
});

describe("models and limits", () => {
  it("offers tiers then models from the deployment's list, keeping a stored name no longer offered, marked", () => {
    const opts = modelOptions({ models: ["stand-chat", "stand-free"], tiers: { large: "stand-chat" } }, ["", "gone-model"]);
    expect(opts.map((o) => o.value)).toEqual(["large", "stand-chat", "stand-free", "gone-model"]);
    expect(opts.find((o) => o.value === "gone-model")?.label).toBe("gone-model (not offered now)");
    expect(opts.find((o) => o.value === "large")?.label).toBe("large tier (stand-chat)");
  });

  it("says the service's routing rule before it refuses: the default and fallbacks must be allowed", () => {
    expect(routingProblem({ model: "", models: [], fallbacks: ["x"] })).toBe("");
    expect(routingProblem({ model: "stand-chat", models: ["stand-free"], fallbacks: [] })).toMatch(/stand-chat is not among the allowed models/);
    expect(routingProblem({ model: "", models: ["stand-free"], fallbacks: ["stand-free"] })).toBe("");
  });

  it("a limit is the default or a number above 0 (whole for requests and tokens)", () => {
    expect(limitWords("tokens_per_day", undefined)).toBe("Saros's default");
    expect(limitWords("tokens_per_day", 200000)).toBe("200,000");
    expect(limitWords("cost_per_day_usd", "abc" as unknown as number)).toBe("can't be read");
    expect(limitWords("cost_per_day_usd", 5)).toBe("$5.00");
    expect(limitProblem("", true)).toMatch(/default/);
    expect(limitProblem("1.5", true)).toMatch(/whole number/);
    expect(limitProblem("1.5", false)).toBe("");
    expect(limitProblem("0", false)).toMatch(/above 0/);
  });
});

describe("the record's read view of an agent's policy", () => {
  const row = (over: Record<string, unknown> = {}) =>
    ({ id: "pentest", name: "Pentest", grants: ["finding.record"], gate_at: "write", injection: "flag", screening: {}, screening_mode: "enforce", model: "", models: ["stand-chat"], fallbacks: ["stand-chat"], limits: { tokens_per_day: 1000 }, approval: { state: "approved" }, ...over }) as unknown as AttachedRow;
  const text = (r: AttachedRow, list: ScreeningControls | null = LIST, error = "") =>
    textOf(html(createElement("dl", null, ...policyRows(r, list, error).map(([k, v]) => createElement("div", { key: k }, k, ": ", v)))));

  it("reads the gate, tools, mode, what flags (the alias included), models and limits", () => {
    const t = text(row());
    expect(t).toContain("Gate: Write, risky and destructive calls wait for a person");
    expect(t).toContain("Tools granted: finding.record");
    expect(t).toContain("Content and risk rules: Enforce");
    expect(t).toContain("Instruction override (platform), Jailbreak (platform)");
    expect(t).toContain("At some places only: Deployment patterns, Prompt injection and jailbreak (Model Armor)");
    expect(t).toContain("Models it may name: stand-chat");
    expect(t).toContain("If a model fails: 1. stand-chat");
    // The defaults are not read here: said as none of its own, never as no limit.
    expect(t).toContain("Requests a minute: None of its own · Tokens a day: 1,000 · Dollars a day: None of its own");
  });

  it("monitor mode reads as every detector flagged, and a failed read of the detectors says so, never \"none\"", () => {
    expect(text(row({ screening_mode: "monitor" }))).toContain("Flags instead of blocking: Every detector");
    const failed = text(row({ injection: "block" }), null, "GET /api/attached/screening-controls answered 503");
    expect(failed).toContain("could not be read");
    expect(failed).not.toContain("None: every detector blocks");
  });
});

describe("one agent's record shows its policy, not the fleet", () => {
  it("the record's Policy tab draws the agent's read view and editor, never the attached-agents table", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const record = readFileSync(join(__dirname, "..", "..", "components/apps/record.tsx"), "utf8");
    expect(record).not.toMatch(/<AttachedAgents\b/);
    expect(record).toMatch(/<AgentPolicy\b/);
    const view = readFileSync(join(__dirname, "..", "..", "components/apps/agent-policy.tsx"), "utf8");
    expect(view).toContain("AgentPolicyEditor");
    expect(view).toMatch(/Edit policy/);
    for (const action of ["Block", "Retire", "Approve", "AgentHold"]) expect(view).toContain(action);
  });

  it("a chatbot's policy reads one row per field, an unset limit as the default that holds, never as no limit", async () => {
    const { appPolicyRows } = await import("@/components/application-dashboard");
    const p = { models: ["stand-chat"], knowledge_stores: ["default"], data_class: "internal", rate_per_minute: null, budget: null, system_prompt: "", answers: "text" } as Parameters<typeof appPolicyRows>[1];
    expect(appPolicyRows("chatbot", p)).toEqual([
      ["Data class", "internal"],
      ["Models it may name", "stand-chat"],
      ["Requests a minute", "None of its own"],
      ["Budget", "None of its own"],
    ]);
    const now = { limits: [{ key: "calls_per_minute", value: 100000, unit: "a minute", own: false, at: "Refused", raisedTo: null }, { key: "usd_per_day", value: 16000, unit: "USD", own: false, at: "Alert only", raisedTo: null }] } as unknown as Parameters<typeof appPolicyRows>[3];
    expect(appPolicyRows("chatbot", p, null, now).slice(2)).toEqual([
      ["Requests a minute", "100,000 a minute by default"],
      ["Budget", "$16,000 by default, alert only"],
    ]);
    expect(appPolicyRows("rag", p).at(-1)).toEqual(["Knowledge stores", "default"]);
  });
});
