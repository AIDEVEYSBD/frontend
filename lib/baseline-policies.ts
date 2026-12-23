import { CONTROLS, type Reference } from "@/lib/guardrails";

/**
 * The baseline policy set: the catalogue of policies a deployment starts
 * with, written in words.
 *
 * Each policy names the catalogue controls (lib/guardrails.ts) that carry it,
 * and takes its standards references from them, so a citation is stated once
 * and in one place. `kind` says how firmly it holds:
 *
 *   fixed    the catalogue gives it no setting that loosens it
 *   default  a setting the catalogue starts at this value
 *   off      the catalogue starts it off, until someone sets it
 *
 * It is a catalogue: nothing here says what a deployment enforces. The
 * Policy tab says so at the top while the platform does not report it.
 *
 * `changes` is the only way the default moves: a policy change (proposed,
 * approved by a second person, applied), or the agent's own definition
 * through a new version and its review.
 */

export type BaselineKind = "fixed" | "default" | "off";
export type BaselineArea = "Access" | "Data" | "Human oversight" | "Resilience" | "Integrity" | "Identity and records";

export interface BaselinePolicy {
  id: string;
  area: BaselineArea;
  name: string;
  /** What the policy requires, in one or two sentences. */
  requires: string;
  kind: BaselineKind;
  /** The values it ships with: a name and what it is set to. */
  settings: { name: string; value: string }[];
  /** How the default changes. */
  changes: "policy change" | "agent version" | "deployment setting" | "control" | "cannot be changed";
  /** Catalogue controls that carry it. */
  controls: string[];
  /**
   * A policy-change target whose rules now the platform answers (`GET /api/policy/targets`): the row then shows those
   * values, and `settings` stand only for the platform's defaults while that answer is not read.
   */
  live?: LiveTarget;
}

/** The targets whose values the baseline reads from the platform rather than writing them down. */
export type LiveTarget = "rate_limits" | "breakers" | "guardian";

export const BASELINE_AREAS: { area: BaselineArea; purpose: string }[] = [
  { area: "Access", purpose: "What an agent may reach, and on whose authority." },
  { area: "Data", purpose: "What untrusted content may become, what is screened, and what is kept out of records." },
  { area: "Human oversight", purpose: "Which decisions wait for a person, and who may change the rules." },
  { area: "Resilience", purpose: "How far one run, one agent or one failing tool can go." },
  { area: "Integrity", purpose: "That what runs is what was approved." },
  { area: "Identity and records", purpose: "Where secrets are, and what is kept." },
];

export const BASELINE: BaselinePolicy[] = [
  /* ── Access ── */
  {
    id: "BP-01",
    area: "Access",
    name: "Least-privilege tool access",
    requires: "A step may call only the tools granted to it, with arguments inside the limits declared for the tool. A step with no grant can call nothing.",
    kind: "fixed",
    settings: [
      { name: "Tool not granted to the step", value: "refused" },
      { name: "Argument outside the tool's declared scope", value: "refused" },
      { name: "Step with no grant", value: "no tools" },
    ],
    changes: "agent version",
    controls: ["AF-AC-01", "AF-AC-02", "AF-AC-05"],
  },
  {
    id: "BP-02",
    area: "Access",
    name: "Outbound network allowlist",
    requires: "A run may reach only the hosts on the allowlist, over http or https. Private addresses are refused, proxies are never used and every redirect is checked again.",
    kind: "default",
    settings: [
      { name: "Allowlist", value: "empty: only hosts an administrator registered are reachable" },
      { name: "Private and internal addresses", value: "refused" },
      { name: "Redirect to another origin", value: "checked again, credentials stripped" },
    ],
    changes: "deployment setting",
    controls: ["AF-AC-04"],
  },
  {
    id: "BP-03",
    area: "Access",
    name: "Delegation never widens authority",
    requires: "Work handed to another agent runs with no more than the agent handing it over could do, and is held to that agent's stricter approval gates.",
    kind: "fixed",
    settings: [
      { name: "Delegation depth", value: "3 levels" },
      { name: "A delegate asking for more than its caller holds", value: "refused" },
    ],
    changes: "agent version",
    controls: ["AF-AC-06", "AF-RS-02"],
  },
  {
    id: "BP-04",
    area: "Access",
    name: "Third-party agents start with nothing",
    requires: "An agent built elsewhere and attached to this platform holds no tool grant until someone gives it one, and what it sends is screened.",
    kind: "default",
    settings: [
      { name: "Tools granted when it is added", value: "none" },
      { name: "Screening of what it sends", value: "block" },
      { name: "Approval threshold for its calls", value: "not set" },
    ],
    changes: "policy change",
    controls: ["AF-AC-01", "AF-AU-03"],
  },

  /* ── Data ── */
  {
    id: "BP-05",
    area: "Data",
    name: "Untrusted content cannot drive an action",
    requires: "Content that came from outside is marked untrusted, and the mark follows everything built from it. A marked value reaching a tool that acts outside the platform is refused.",
    kind: "default",
    settings: [
      { name: "Untrusted content at a tool that acts outside", value: "refused" },
      { name: "Model reply built from untrusted input", value: "marked untrusted" },
      { name: "Marks that cannot be restored after a pause", value: "treated as untrusted" },
    ],
    changes: "agent version",
    controls: ["AF-DP-01", "AF-DP-02"],
  },
  {
    id: "BP-06",
    area: "Data",
    name: "Prompt and response screening",
    requires: "Prompts built from untrusted content, every model reply and every call that acts outside are screened for instruction override, jailbreak attempts and leaked credentials before they go further.",
    kind: "default",
    settings: [
      { name: "Instruction override and jailbreak phrases", value: "block" },
      { name: "Credential or private key in a reply", value: "block" },
      { name: "Weaker signals (role override, exfiltration, hidden text, encoded content)", value: "flag at two or more" },
      { name: "Screener cannot be reached", value: "block" },
      { name: "Runs taken from the queue by a worker", value: "screened against the agent's and the estate's own phrases; none are set by default" },
    ],
    changes: "policy change",
    controls: ["AF-DP-04"],
  },
  {
    id: "BP-07",
    area: "Data",
    name: "Secrets and personal data kept out of records",
    requires: "What a run writes to its record is redacted first. Secrets are removed whatever the data class; personal data is removed from internal data upwards.",
    kind: "default",
    settings: [
      { name: "Keys, tokens, passwords, private keys", value: "redacted at every data class" },
      { name: "Email addresses, phone numbers, payment card numbers, national identity numbers", value: "redacted from internal data upwards" },
      { name: "Content with no data class", value: "read as internal" },
      { name: "Vault values in a record", value: "masked, always" },
      { name: "Redaction", value: "on by default; Configuration, Deployment, Controls" },
    ],
    changes: "control",
    controls: ["AF-ID-02", "AF-DP-06"],
  },
  {
    id: "BP-08",
    area: "Data",
    name: "Data class ceiling",
    requires: "Data keeps the class it was given, and a step, a tool or a peer agent may not be handed data above the class it is cleared for.",
    kind: "default",
    settings: [
      { name: "Classes", value: "public, internal, confidential, restricted" },
      { name: "Tool with no declared class, in an agent that uses classes", value: "internal" },
      { name: "Task from another agent with no stated class", value: "restricted" },
      { name: "Result above the step's ceiling", value: "withheld" },
    ],
    changes: "agent version",
    controls: ["AF-DP-06", "AF-DP-05"],
  },

  /* ── Human oversight ── */
  {
    id: "BP-09",
    area: "Human oversight",
    name: "Approval gates never pass by themselves",
    requires: "Where an agent declares a gate, the action waits for a person: never the one who started the run or wrote the version. A gate nobody answers is escalated; it is never taken as approval.",
    kind: "fixed",
    settings: [
      { name: "Unanswered gate", value: "escalates after 24 hours, unless the gate sets another period" },
      { name: "Gate with no named approver", value: "anyone holding the approve permission who neither started the run nor wrote the version" },
      { name: "A gate set to proceed on timeout", value: "refused when the agent is saved" },
    ],
    changes: "agent version",
    controls: ["AF-HO-01", "AF-HO-02"],
  },
  {
    id: "BP-10",
    area: "Human oversight",
    name: "Mass-action gate",
    requires: "Repeated calls to the same tool that acts outside the platform stop and wait for a person once they pass a count, across the whole run and its sub-runs.",
    kind: "default",
    settings: [{ name: "Calls to one outside-acting tool before a person is asked", value: "10 per run" }],
    changes: "agent version",
    controls: ["AF-RS-04"],
  },
  {
    id: "BP-11",
    area: "Human oversight",
    name: "Two people to change a policy",
    requires: "A policy change is proposed by one person and approved by another. An emergency rollback by one person is allowed, recorded as such and raised for review.",
    kind: "default",
    settings: [
      { name: "Second admin for attached agents, their policy changes and model connections", value: "required" },
      { name: "Approving your own proposal", value: "refused" },
      { name: "Emergency rollback", value: "one person holding the configure permission; applied at once and raised in the attention queue for 24 hours" },
      { name: "Record of every change", value: "kept in the audit trail" },
    ],
    changes: "control",
    controls: ["AF-HO-04", "AF-HO-02"],
  },
  {
    id: "BP-12",
    area: "Human oversight",
    name: "Autonomy tiers",
    requires: "An agent is released at a tier from L0 to L5, and each tier adds controls the agent must have before it can be promoted.",
    kind: "default",
    settings: [
      { name: "L0 Assist", value: "a person takes every action that matters" },
      { name: "L1 Supervised", value: "a named owner; every destructive call waits for a person" },
      { name: "L2 Bounded", value: "its own budget; risky calls wait for a person" },
      { name: "L3 Conditional", value: "every write and outside-acting call behind a gate; watched by the guardian" },
      { name: "L4 High", value: "untrusted content refused at outside-acting tools; data classes declared; limits outside the model; an evaluation suite" },
      { name: "L5 Full", value: "an approved review for every deployment; owner attestation every 30 days" },
      { name: "Owner attestation period for any agent", value: "90 days" },
    ],
    changes: "policy change",
    controls: ["AF-HO-01"],
  },
  {
    id: "BP-13",
    area: "Human oversight",
    name: "Guardian limits on runs in flight",
    requires: "The guardian holds runs in flight to three limits per run: tool calls, cost and refused calls. Past one, it holds the run's next call at or above write for a person, stops the run, or raises it for a person. It is a rule check, not a model.",
    kind: "off",
    settings: [
      { name: "Tool calls one run may make", value: "not set" },
      { name: "What one run may cost", value: "not set" },
      { name: "Refused calls one run may have", value: "not set" },
      { name: "Past a limit", value: "raise it for a person" },
      { name: "With no limit set", value: "the guardian does nothing" },
    ],
    changes: "policy change",
    controls: ["AF-RS-03"],
    live: "guardian",
  },

  /* ── Resilience ── */
  {
    id: "BP-14",
    area: "Resilience",
    name: "Execution budget and bounds",
    requires: "Every run has a ceiling on what it may consume, counted across its sub-runs, and every loop has a bound. A run that reaches its cost budget pauses for a person to decide; one that reaches another bound stops.",
    kind: "default",
    settings: [
      { name: "Tool calls per run", value: "200" },
      { name: "Tokens, cost and elapsed time", value: "not capped until the agent declares a budget" },
      { name: "Steps inside one delegating step", value: "12" },
      { name: "Visits to one step in a cycle", value: "8" },
      { name: "Parallel branches", value: "4" },
      { name: "Time allowed for one tool call", value: "60 seconds" },
    ],
    changes: "agent version",
    controls: ["AF-RS-01"],
  },
  {
    id: "BP-15",
    area: "Resilience",
    name: "Circuit breakers",
    requires: "A tool that acts outside the platform that fails too often, or is called too often across the estate, is cut off for a cooling period. Breakers count across the whole estate; there is no breaker for one agent.",
    kind: "default",
    settings: [
      { name: "Failures in a row that open a breaker", value: "5" },
      { name: "Calls across the estate that open a breaker", value: "off (0)" },
      { name: "Window the calls rule counts over", value: "60 seconds" },
      { name: "Cooling period", value: "5 minutes" },
    ],
    changes: "policy change",
    controls: ["AF-RS-01"],
    live: "breakers",
  },
  {
    id: "BP-16",
    area: "Resilience",
    name: "Rate limits",
    requires: "Each agent is limited in how many runs and sub-runs it may start each minute, and a whole tree of runs has a limit of its own. A refused start answers 429.",
    kind: "default",
    settings: [
      { name: "Run starts per agent", value: "30 a minute" },
      { name: "Sub-runs per agent", value: "60 a minute" },
      { name: "Starts within one tree of runs", value: "120 a minute" },
    ],
    changes: "policy change",
    controls: ["AF-RS-01"],
    live: "rate_limits",
  },
  {
    id: "BP-17",
    area: "Resilience",
    name: "Stop and lockdown",
    requires: "An operator can stop any run, and the stop is honoured before the next tool call, model call or step. A lockdown holds every write and every outside-acting call across the estate for a person.",
    kind: "fixed",
    settings: [
      { name: "Stop", value: "checked before every tool call, model call and step" },
      { name: "Lockdown", value: "off until switched on" },
      { name: "While locked down", value: "writes and outside-acting calls wait for a person; new runs are refused" },
    ],
    changes: "cannot be changed",
    controls: ["AF-RS-03"],
  },

  /* ── Integrity ── */
  {
    id: "BP-18",
    area: "Integrity",
    name: "Tool servers and peers are pinned",
    requires: "A tool server or a peer agent is used only in the form a person approved. One that was never approved, or whose tool list changed since, is refused until it is approved again.",
    kind: "default",
    settings: [
      { name: "Tool server with no approved pin", value: "refused" },
      { name: "Tool list changed after approval", value: "detached until approved again" },
      { name: "Tool description that tries to override, conceal or exfiltrate", value: "refused at admission (default; a control can record it instead)" },
    ],
    changes: "control",
    controls: ["AF-IN-05", "AF-HO-04"],
  },
  {
    id: "BP-19",
    area: "Integrity",
    name: "Unsafe designs do not load",
    requires: "An agent definition is checked before it is saved. One that would let untrusted content reach an outside-acting tool in the same step, or that reaches into safety or control systems, is refused.",
    kind: "fixed",
    settings: [
      { name: "A step holding both an untrusted-content tool and an outside-acting tool", value: "refused" },
      { name: "Tools that write to operational technology or touch a safety system", value: "refused" },
      { name: "Tools that read operational technology", value: "read-only, never outside-acting" },
      { name: "Step inputs and outputs", value: "type-checked; a mismatch is recorded as a breach" },
    ],
    changes: "cannot be changed",
    controls: ["AF-IN-02", "AF-IN-01"],
  },
  {
    id: "BP-20",
    area: "Integrity",
    name: "Isolated code execution",
    requires: "Code an agent runs is run in isolation or not at all: no network, no write access, no privileges, and small limits on memory, processes and time.",
    kind: "fixed",
    settings: [
      { name: "No isolation available", value: "code is not run" },
      { name: "Network", value: "none" },
      { name: "File system", value: "read-only" },
      { name: "Memory, processes, time", value: "256 MB, 64, 30 seconds" },
    ],
    changes: "cannot be changed",
    controls: ["AF-IN-04"],
  },

  /* ── Identity and records ── */
  {
    id: "BP-21",
    area: "Identity and records",
    name: "Credentials by reference",
    requires: "An agent definition names a credential and never contains one. The value is read from the vault at the moment of the call and is masked wherever a record might show it.",
    kind: "fixed",
    settings: [
      { name: "Credential in an agent definition", value: "a name only" },
      { name: "When the value is read", value: "at the call" },
      { name: "Value in a record", value: "masked" },
    ],
    changes: "cannot be changed",
    controls: ["AF-ID-02"],
  },
  {
    id: "BP-22",
    area: "Identity and records",
    name: "Record retention",
    requires: "Runs, their journals, evaluations, deliverables and the audit trail are kept until a retention period is set for them. Records needed as evidence are never swept.",
    kind: "off",
    settings: [
      { name: "Retention period", value: "none set: records are kept" },
      { name: "Runs still running or waiting", value: "never deleted" },
      { name: "Runs whose record fails verification", value: "kept as evidence" },
    ],
    changes: "policy change",
    controls: ["AF-AU-01", "AF-AU-02"],
  },
];

const CONTROL_BY_ID = new Map(CONTROLS.map((c) => [c.id, c]));

const n = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const ACT_WORDS: Record<string, string> = { hold: "hold its next call at or above write for a person", stop: "stop the run", raise: "raise it for a person" };
const perMinute = (v: unknown) => (n(v) === null ? "not answered" : n(v) === 0 ? "off (0)" : `${n(v)!.toLocaleString("en-GB")} a minute`);
const seconds = (v: unknown) => (n(v) === null ? "not answered" : n(v)! % 60 === 0 && n(v)! >= 120 ? `${n(v)! / 60} minutes` : `${n(v)} seconds`);

/**
 * A live row's values from the platform's rules now for its target (`current` in `GET /api/policy/targets`), in the
 * same words as the catalogue's; null when the answer holds no rules for it.
 */
export function liveSettings(target: LiveTarget, current: Record<string, unknown> | null | undefined): { name: string; value: string }[] | null {
  if (!current) return null;
  if (target === "rate_limits") {
    return [
      { name: "Run starts per agent", value: perMinute(current.run_starts_per_minute) },
      { name: "Sub-runs per agent", value: perMinute(current.sub_runs_per_minute) },
      { name: "Starts within one tree of runs", value: perMinute(current.tree_per_minute) },
    ];
  }
  if (target === "breakers") {
    const cooldown = n(current.cooldown_s);
    return [
      { name: "Failures in a row that open a breaker", value: n(current.failures) === null ? "not answered" : n(current.failures) === 0 ? "off (0)" : String(n(current.failures)) },
      { name: "Calls across the estate that open a breaker", value: n(current.calls) === null ? "not answered" : n(current.calls) === 0 ? "off (0)" : String(n(current.calls)) },
      { name: "Window the calls rule counts over", value: seconds(current.window_s) },
      { name: "Cooling period", value: cooldown === 0 ? "0: breakers are off" : seconds(current.cooldown_s) },
    ];
  }
  const limit = (v: unknown, unit: (x: number) => string) => (n(v) === null ? "not set" : unit(n(v)!));
  const act = (v: unknown) => ACT_WORDS[String(v)] ?? (v ? String(v) : "not answered");
  const agents = current.agents === "*" ? "every agent" : Array.isArray(current.agents) ? current.agents.join(", ") : "not answered";
  const anySet = [current.tool_calls_per_run, current.cost_per_run_usd, current.refusals_per_run].some((v) => n(v) !== null);
  return [
    { name: "Tool calls one run may make", value: `${limit(current.tool_calls_per_run, String)}${n(current.tool_calls_per_run) !== null ? `; past it, ${act(current.on_tool_calls)}` : ""}` },
    { name: "What one run may cost", value: `${limit(current.cost_per_run_usd, (x) => `$${x}`)}${n(current.cost_per_run_usd) !== null ? `; past it, ${act(current.on_cost)}` : ""}` },
    { name: "Refused calls one run may have", value: `${limit(current.refusals_per_run, String)}${n(current.refusals_per_run) !== null ? `; past it, ${act(current.on_refusals)}` : ""}` },
    { name: "Agents it watches", value: agents },
    ...(anySet ? [] : [{ name: "With no limit set", value: "the guardian does nothing" }]),
  ];
}

/** The standards a policy answers to: the references of the controls that carry it, each once. */
export function referencesOf(p: BaselinePolicy): Reference[] {
  const seen = new Set<string>();
  const out: Reference[] = [];
  for (const id of p.controls) {
    for (const r of CONTROL_BY_ID.get(id)?.references ?? []) {
      const key = `${r.std}|${r.ref}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(r);
    }
  }
  return out;
}

/** A policy's controls as the catalogue names them; an id the catalogue does not hold is left out. */
export function controlsOf(p: BaselinePolicy): { id: string; title: string }[] {
  return p.controls.flatMap((id) => {
    const c = CONTROL_BY_ID.get(id);
    return c ? [{ id: c.id, title: c.title }] : [];
  });
}

export const KIND_LABEL: Record<BaselineKind, string> = { fixed: "No setting", default: "Default setting", off: "Off until set" };
export const KIND_MEANS: Record<BaselineKind, string> = {
  fixed: "The catalogue gives it no setting that loosens it.",
  default: "The catalogue starts it at this value.",
  off: "The catalogue starts it off; it takes effect once someone sets it.",
};
export const CHANGES_LABEL: Record<BaselinePolicy["changes"], string> = {
  "policy change": "A policy change: proposed by one person, approved by another.",
  "agent version": "The agent's own definition: a new version and its review.",
  "deployment setting": "A deployment setting, made where the platform is deployed.",
  control: "A control under Configuration, Deployment: a platform admin sets it, applied at once and audited.",
  "cannot be changed": "It is part of the platform and has no setting.",
};
