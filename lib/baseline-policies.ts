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
 * Every sentence was checked against the service (2026-12-23) and says where a
 * platform-built agent, an external agent and an app differ. A rule that does
 * not reach one of them says so here rather than reading as if it did; change
 * the sentence in the same change as the rule. The sentences describe Enforce;
 * a policy that only records in Monitor and alert has a line that says so
 * (the service's tests/pipeline/test_baseline_claims.py tries both).
 *
 * `changes` is the way the default moves.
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
  changes: "policy change" | "agent version" | "deployment setting" | "platform list" | "use case" | "control" | "cannot be changed";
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

/** The line that says where Monitor and alert, chosen when an external agent or app is approved, makes a rule record instead of act. */
const MONITOR = "In Monitor and alert";

export const BASELINE: BaselinePolicy[] = [
  /* ── Access ── */
  {
    id: "BP-01",
    area: "Access",
    name: "Least-privilege tool access",
    requires: "A step or an external agent may call only the tools granted to it, with arguments inside the limits declared for the tool. An app's calls are held to its granted tools; its arguments are not checked against limits.",
    kind: "fixed",
    settings: [
      { name: "Tool not granted", value: "refused" },
      { name: "Argument outside the declared scope or limit", value: "refused; not checked for an app" },
      { name: "Step, agent or app with no grant", value: "no tools" },
    ],
    changes: "agent version",
    controls: ["AF-AC-01", "AF-AC-02", "AF-AC-05"],
  },
  {
    id: "BP-02",
    area: "Access",
    name: "Outbound network allowlist",
    requires: "A web request Saros makes for a tool reaches only hosts on the allowlist, over https, at public addresses, and every redirect is checked again. A registered tool server is reached at its own address. What an external agent's own process connects to is outside Saros.",
    kind: "default",
    settings: [
      { name: "Allowlist", value: "empty at first; a host is added by two people or by the deployment" },
      { name: "Private and internal addresses", value: "refused; a tool server's own private address needs a second admin" },
      { name: "Redirect to another origin", value: "checked again, credentials stripped" },
      { name: "Proxy", value: "none unless the deployment names one" },
    ],
    changes: "platform list",
    controls: ["AF-AC-04"],
  },
  {
    id: "BP-03",
    area: "Access",
    name: "Delegation never widens authority",
    requires: "Work handed to another agent holds only the tools, scopes and data class its caller holds, and is held to the caller's approval gates as well as its own. Limits on argument values are not handed down.",
    kind: "default",
    settings: [
      { name: "Delegation depth", value: "3 levels for a platform-built agent; for an external agent, a deeper run opens and is marked" },
      { name: "A delegate using a tool or scope its caller does not hold", value: "refused" },
      { name: MONITOR, value: "a caller's gate holds no call; tools and scopes still apply" },
    ],
    changes: "agent version",
    controls: ["AF-AC-06", "AF-RS-02"],
  },
  {
    id: "BP-04",
    area: "Access",
    name: "Third-party agents start with nothing",
    requires: "An agent or app built elsewhere holds no tool grant until its policy gives it one, and the model calls and tool calls it makes through Saros are screened.",
    kind: "default",
    settings: [
      { name: "Tools granted when it is added", value: "none" },
      { name: "Screening of its calls", value: "a block refuses in Enforce; in Monitor and alert it is recorded" },
      { name: "Approval for an agent's calls", value: "a destructive tool waits for a platform admin; every write does too when the risk tier is high, until the policy names a gate of its own" },
      { name: "Approval for an app's calls", value: "in Enforce a destructive tool waits for a platform admin; other tools wait from the level its policy names" },
      { name: "Before its policy is approved", value: "its model and tool calls are refused; an app's are answered if 'Applications need approval' is set to 'Record only', or if it was calling before that rule" },
      { name: MONITOR, value: "no call waits for a person because of its risk" },
    ],
    changes: "policy change",
    controls: ["AF-AC-01", "AF-AU-03"],
  },

  /* ── Data ── */
  {
    id: "BP-05",
    area: "Data",
    name: "Untrusted content cannot drive an action",
    requires: "Content from outside is marked untrusted. A platform-built agent's mark follows each value built from it; an external agent's whole run is marked. A marked call that acts or sends data outside is refused. An app's conversation is marked, and in Enforce such a call of it waits for a person.",
    kind: "default",
    settings: [
      { name: "Untrusted content at a tool that acts or sends data outside", value: "refused; held for a person when the agent's policy turns the refusal off" },
      { name: "Model reply built from untrusted input", value: "marked untrusted" },
      { name: "An external agent's other runs", value: "marked too, for 1 hour" },
      { name: "Apps", value: "tool results are labelled untrusted; in Enforce a later call that acts or sends data outside waits for a person; an app nobody chose a mode for is not held" },
      { name: MONITOR, value: "the call goes on and is recorded" },
    ],
    changes: "agent version",
    controls: ["AF-DP-01", "AF-DP-02"],
  },
  {
    id: "BP-06",
    area: "Data",
    name: "Prompt and response screening",
    requires: "Prompts, tool results, model replies and calls that act outside are screened before they go further. A block refuses; in Monitor and alert it is recorded and the call goes on, except for child safety.",
    kind: "default",
    settings: [
      { name: "Instruction override and jailbreak phrases", value: "block in a prompt or a tool result; recorded in a reply or a call that acts outside" },
      { name: "Credential or private key", value: "block in a reply or a call that acts outside; recorded in a prompt or a tool result" },
      { name: "Hidden characters", value: "recorded" },
      { name: "With Model Armor", value: "a match of its template blocks; sensitive data coming in is recorded" },
      { name: "Screener cannot be reached", value: "block, unless the deployment says to record; recorded in Monitor and alert" },
      { name: "A read tool's arguments", value: "recorded, not refused" },
    ],
    changes: "policy change",
    controls: ["AF-DP-04"],
  },
  {
    id: "BP-07",
    area: "Data",
    name: "Redaction of records",
    requires: "Vault values are masked in every run record. Secrets and personal data are redacted from stored model calls. A run's other entries are redacted only where the agent's definition asks for it; an external agent's tool calls, results and own entries are kept as sent.",
    kind: "default",
    settings: [
      { name: "Vault values in a run record", value: "masked, always" },
      { name: "Model calls: keys, tokens, passwords, email, phone, payment card and national identity numbers", value: "redacted at every data class" },
      { name: "A platform-built run's other entries", value: "as its definition says; no rule by default" },
      { name: "An external agent's tool calls, results and own entries", value: "kept as sent" },
      { name: "Redaction", value: "on by default; Settings, Controls" },
    ],
    changes: "control",
    controls: ["AF-ID-02", "AF-DP-06"],
  },
  {
    id: "BP-08",
    area: "Data",
    name: "Data class ceiling",
    requires: "A run keeps its data class, raised by the classed data it reads. A step or an external agent may not call a tool that returns data above its class, nor send a tool data above the class the tool takes; an external agent's tool calls keep the class its run opened with. An app's tool calls are not checked against the tool's class.",
    kind: "default",
    settings: [
      { name: "Classes", value: "public, internal, confidential, restricted" },
      { name: "Run with no class stated", value: "internal, unless the deployment sets another or refuses it" },
      { name: "Tool with no class declared", value: "no class limit applies to it" },
      { name: "Task from another agent with no stated class", value: "refused" },
      { name: "Result above the use case's class", value: "withheld; with no use case, an external agent's later model calls need a model cleared for the higher class" },
      { name: MONITOR, value: "what a run reads does not raise its class" },
    ],
    changes: "agent version",
    controls: ["AF-DP-06", "AF-DP-05"],
  },

  /* ── Human oversight ── */
  {
    id: "BP-09",
    area: "Human oversight",
    name: "Approval gates never pass by themselves",
    requires: "Where a gate is declared, the action waits for a person. By default that can be the person who started the run; a policy can ask for someone else. A gate nobody answers is never taken as approval.",
    kind: "default",
    settings: [
      { name: "Unanswered gate in a run", value: "after 24 hours it moves to the next approver named; with none left, the run is stopped" },
      { name: "Unanswered gate outside a run", value: "expires, unless it names an approver to move to" },
      { name: "Who may answer", value: "whoever holds the gate's approver role; a platform admin if none is named" },
      { name: "The person who started the run", value: "may answer, unless the agent's policy asks for someone else" },
      { name: "A gate set to proceed on timeout", value: "refused when it is saved" },
      { name: MONITOR, value: "a policy's gates hold no call; an approval the agent asks for still waits" },
    ],
    changes: "agent version",
    controls: ["AF-HO-01", "AF-HO-02"],
  },
  {
    id: "BP-10",
    area: "Human oversight",
    name: "Mass-action gate",
    requires: "A run that has called tools that act outside a set number of times waits for a person before each further one. Each run has its own count, all such tools together. An app has no such count.",
    kind: "default",
    settings: [
      { name: "Outside-acting calls before a person is asked", value: "10 per run" },
      { name: MONITOR, value: "calls past it go on and are recorded" },
    ],
    changes: "agent version",
    controls: ["AF-RS-04"],
  },
  {
    id: "BP-11",
    area: "Human oversight",
    name: "Two people to change a policy",
    requires: "A change to an agent's, an app's or the estate's reviewed policy is proposed by one person and approved by another, and so is a rollback. A limit, allowed host or alert rule takes two people to loosen and one to tighten.",
    kind: "default",
    settings: [
      { name: "Second admin for use cases, agents, apps, policy changes and model connections", value: "required" },
      { name: "A new app before that approval", value: "refused, unless 'Applications need approval' is set to 'Record only'" },
      { name: "Enforce or Monitor and alert", value: "one person may turn Enforce on; Monitor and alert takes two" },
      { name: "Approving your own proposal", value: "refused" },
      { name: "Rollback", value: "needs the approve permission and a second person, unless it only tightens a limit, host list or alert rule" },
      { name: "With second-admin approval switched off", value: "one person is enough; a rollback is applied at once and raised for 24 hours" },
      { name: "Record of every change", value: "kept in the audit trail" },
    ],
    changes: "control",
    controls: ["AF-HO-04", "AF-HO-02"],
  },
  {
    id: "BP-12",
    area: "Human oversight",
    name: "Autonomy tiers",
    requires: "A use case is registered at a tier from L0 to L5. A platform-built agent is not deployed to production while a control its tier requires is missing. An external agent's or app's policy that newly lacks one is not approved; one already running is only warned.",
    kind: "default",
    settings: [
      { name: "L0 Assist", value: "a person takes every action that matters" },
      { name: "L1 Supervised", value: "a named owner; every destructive call waits for a person" },
      { name: "L2 Bounded", value: "its own budget; risky calls wait for a person" },
      { name: "L3 Conditional", value: "every write and outside-acting call behind a gate; watched by the guardian" },
      { name: "L4 High", value: "untrusted content refused at outside-acting tools; data classes declared; limits outside the model; an evaluation suite" },
      { name: "L5 Full", value: "an approved review for every deployment; owner attestation every 30 days" },
      { name: "Owner attestation period for any agent", value: "90 days" },
      { name: MONITOR, value: "a gate counts for the tier at approval, but holds no call" },
    ],
    changes: "use case",
    controls: ["AF-HO-01"],
  },
  {
    id: "BP-13",
    area: "Human oversight",
    name: "Guardian limits on runs in flight",
    requires: "The guardian holds runs in flight to three limits per run: tool calls, cost and refused calls. Past one, it holds the run's next call at or above write for a person, stops the run, or raises it for a person. It is a rule check, unless the control that asks a model is on.",
    kind: "off",
    settings: [
      { name: "Tool calls one run may make", value: "not set" },
      { name: "What one run may cost", value: "not set" },
      { name: "Refused calls one run may have", value: "not set" },
      { name: "Past a limit", value: "raise it for a person" },
      { name: "With none of these set", value: "it acts only on per-run limits set under Limits, and on the model check when that is on" },
      { name: MONITOR, value: "past refused calls, or on the model check, it only raises it for a person" },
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
    requires: "A run has a ceiling on tool calls. A platform-built run that reaches its cost budget pauses for a person; one that reaches another bound stops. An external agent's calls past a limit are refused.",
    kind: "default",
    settings: [
      { name: "Tool calls per run", value: "200" },
      { name: "Cost of a new external agent or app", value: "$100 a day, unless its policy or its approver sets another amount" },
      { name: "Tokens, elapsed time and any other cost", value: "not capped until a budget or limit is set" },
      { name: "Time allowed for one tool call", value: "60 seconds, unless the tool sets another" },
      { name: "Platform-built agents: steps inside one delegating step", value: "12" },
      { name: "Platform-built agents: visits to one step in a cycle", value: "8" },
      { name: "Platform-built agents: items one step works on at once", value: "4" },
      { name: MONITOR, value: "calls past the 200 are recorded, not refused; limits on spending or set by a person still refuse" },
    ],
    changes: "agent version",
    controls: ["AF-RS-01"],
  },
  {
    id: "BP-15",
    area: "Resilience",
    name: "Circuit breakers",
    requires: "A tool that fails too often, or is called too often across the estate, is cut off for a cooling period: for one agent or app when the failures in a row are all its own, for the whole estate when they span several. For external agents and apps every tool counts; for platform-built agents, tools that act outside.",
    kind: "default",
    settings: [
      { name: "Failures in a row that open a breaker", value: "5" },
      { name: "Calls across the estate that open a breaker", value: "off (0)" },
      { name: "Window the calls rule counts over", value: "60 seconds" },
      { name: "Cooling period", value: "5 minutes" },
      { name: MONITOR, value: "an open breaker is recorded and the call goes on" },
    ],
    changes: "policy change",
    controls: ["AF-RS-01"],
    live: "breakers",
  },
  {
    id: "BP-16",
    area: "Resilience",
    name: "Rate limits",
    requires: "Each agent is limited in how many runs and sub-runs it may start each minute, and a whole tree of runs has a limit of its own. A refused start answers 429. An app opens no runs; its policy limits its calls.",
    kind: "default",
    settings: [
      { name: "Run starts per agent", value: "30 a minute" },
      { name: "Sub-runs per agent", value: "60 a minute" },
      { name: "Starts within one tree of runs", value: "120 a minute" },
      { name: MONITOR, value: "starts past these defaults are recorded; a rate someone set still refuses" },
    ],
    changes: "policy change",
    controls: ["AF-RS-01"],
    live: "rate_limits",
  },
  {
    id: "BP-17",
    area: "Resilience",
    name: "Stop and lockdown",
    requires: "An operator can stop any run. A platform-built run stops before its next tool call, model call or step; an external agent's next model or tool call through Saros is refused, and what its own process does is outside Saros. A lockdown refuses every new run and every model and tool call of an external agent or app; a platform-built run's writes and outside-acting calls wait for a person.",
    kind: "fixed",
    settings: [
      { name: "Stop", value: "checked before every tool call and model call, and every step of a platform-built run" },
      { name: "Lockdown", value: "off until switched on" },
      { name: "While locked down: new runs", value: "refused" },
      { name: "While locked down: external agents and apps", value: "every model and tool call refused until it is lifted" },
      { name: "While locked down: platform-built runs", value: "writes and outside-acting calls wait for a person" },
    ],
    changes: "cannot be changed",
    controls: ["AF-RS-03"],
  },

  /* ── Integrity ── */
  {
    id: "BP-18",
    area: "Integrity",
    name: "Tool servers and peers are pinned",
    requires: "A tool server or a peer agent is used only in the form a person approved. One never approved is refused. A tool server whose tool list changed is refused at the next call; a peer whose card changed, once a rescan finds it. Each stays refused until approved again.",
    kind: "default",
    settings: [
      { name: "Tool server with no approved pin", value: "refused" },
      { name: "Tool list changed after approval", value: "detached until approved again" },
      { name: "Tool description that tries to override, conceal or exfiltrate", value: "refused at admission (default; a control can record it instead)" },
      { name: MONITOR, value: "a changed list is alerted, and the tools approved before still run" },
    ],
    changes: "control",
    controls: ["AF-IN-05", "AF-HO-04"],
  },
  {
    id: "BP-19",
    area: "Integrity",
    name: "Unsafe designs do not load",
    requires: "A platform-built agent's definition is checked before it is saved: one that would let untrusted content reach an outside-acting tool in the same step, or that names a tool tagged as writing to control systems or touching a safety system, is refused. An external agent's or app's grants are not checked for this.",
    kind: "fixed",
    settings: [
      { name: "A step holding both an untrusted-content tool and an outside-acting tool", value: "refused" },
      { name: "Tools tagged as writing to operational technology or touching a safety system", value: "refused" },
      { name: "Tools tagged as reading operational technology", value: "read-only, never outside-acting" },
      { name: "Step inputs and outputs", value: "type-checked; a mismatch is recorded as a breach" },
    ],
    changes: "cannot be changed",
    controls: ["AF-IN-02", "AF-IN-01"],
  },
  {
    id: "BP-20",
    area: "Integrity",
    name: "Isolated code execution",
    requires: "Code run with Saros's sandbox tool is isolated or not run at all: no network, a read-only file system, no privileges, and small limits on memory and time. Code an external agent runs in its own process is outside Saros.",
    kind: "fixed",
    settings: [
      { name: "No isolation available", value: "code is not run" },
      { name: "Network", value: "none" },
      { name: "File system", value: "read-only, with a small temporary folder" },
      { name: "Memory", value: "256 MB" },
      { name: "Time", value: "30 seconds, unless the deployment sets another" },
    ],
    changes: "cannot be changed",
    controls: ["AF-IN-04"],
  },

  /* ── Identity and records ── */
  {
    id: "BP-21",
    area: "Identity and records",
    name: "Credentials by reference",
    requires: "An agent definition names a credential and never contains one. The value is read from the vault at the moment of the call and masked in the run's record. An external agent or app never receives a vault value.",
    kind: "fixed",
    settings: [
      { name: "Credential in an agent definition", value: "a name only" },
      { name: "When the value is read", value: "at the call" },
      { name: "Value in a run record", value: "masked, in its common encodings too" },
      { name: "A vault name in an external agent's or app's arguments", value: "refused" },
      { name: MONITOR, value: "passed on as plain text; no value is read from the vault" },
    ],
    changes: "cannot be changed",
    controls: ["AF-ID-02"],
  },
  {
    id: "BP-22",
    area: "Identity and records",
    name: "Record retention",
    requires: "Runs, their journals, evaluations, deliverables and the audit trail are never deleted by the retention sweep. A period can be set only for uploads no run used and for model-call records outside a run.",
    kind: "off",
    settings: [
      { name: "Retention period", value: "none set: everything is kept" },
      { name: "Runs, journals and the audit trail", value: "never deleted, whatever the period" },
      { name: "What the sweep removes", value: "leaves a tombstone with its digest" },
    ],
    changes: "deployment setting",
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
  const now = rulesNow(target, current);
  // Whatever the rules now are, Monitor and alert only records them: that line stays.
  return now && [...now, ...(BASELINE.find((p) => p.live === target)?.settings.filter((s) => s.name === MONITOR) ?? [])];
}

function rulesNow(target: LiveTarget, current: Record<string, unknown> | null | undefined): { name: string; value: string }[] | null {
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
    ...(anySet ? [] : [{ name: "With none of these set", value: "it acts only on per-run limits set under Limits, and on the model check when that is on" }]),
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
  "policy change": "A policy change: proposed by one person, approved by another unless second-admin approval is switched off.",
  "agent version": "The agent's own rules: a new version of a platform-built agent, a policy change for an external one.",
  "deployment setting": "A deployment setting, made where the platform is deployed.",
  "platform list": "A list a platform admin keeps in the console, applied at once and audited.",
  "use case": "The use case it belongs to: an edit is approved again before it counts.",
  control: "A control under Settings: applied at once and audited; loosening one waits for a second person where the deployment asks for that.",
  "cannot be changed": "It is part of the platform and has no setting.",
};
