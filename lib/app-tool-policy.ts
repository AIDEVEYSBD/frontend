/**
 * What an application's policy says about its tool calls (agentfactory/applications/policy.py): the tools granted, the
 * risk at which a call waits for a person, the review of what it sends, the limits on its arguments, and how many calls
 * of one outside-acting tool pass before each further one waits. A field the policy does not carry reads as not set.
 */

export const RISKS = ["read", "write", "risky", "destructive"] as const;
export type Risk = (typeof RISKS)[number];
/** The service's count when the policy names none. */
export const DEFAULT_MASS_ACTION = 10;

export interface ArgumentLimit {
  tool: string;
  arg: string;
  min?: number;
  max?: number;
  allowed?: string[];
}

export interface ToolPolicy {
  grants: string[];
  gate_at: Risk | null;
  review_before_sinks: boolean;
  argument_limits: ArgumentLimit[];
  mass_action: number | null;
}

/** One limit as the form holds it: every bound as typed. */
export interface LimitDraft {
  tool: string;
  arg: string;
  min: string;
  max: string;
  allowed: string;
}

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const texts = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export function toolPolicyOf(policy: unknown): ToolPolicy {
  const p = rec(policy);
  const max = rec(p.mass_action).max;
  return {
    grants: texts(p.grants),
    gate_at: RISKS.includes(p.gate_at as Risk) ? (p.gate_at as Risk) : null,
    review_before_sinks: p.review_before_sinks === true,
    argument_limits: (Array.isArray(p.argument_limits) ? p.argument_limits : []).map((x) => {
      const l = rec(x);
      return {
        tool: String(l.tool ?? ""),
        arg: String(l.arg ?? ""),
        ...(typeof l.min === "number" ? { min: l.min } : {}),
        ...(typeof l.max === "number" ? { max: l.max } : {}),
        ...(Array.isArray(l.allowed) ? { allowed: l.allowed.map(String) } : {}),
      };
    }),
    mass_action: typeof max === "number" ? max : null,
  };
}

export function limitWords(l: ArgumentLimit): string {
  const bounds = [l.min !== undefined ? `at least ${l.min}` : "", l.max !== undefined ? `at most ${l.max}` : "", l.allowed ? `one of ${l.allowed.join(", ")}` : ""].filter(Boolean);
  return `${l.tool}, ${l.arg}: ${bounds.join(", ")}`;
}

/** How the application's rules apply (`enforcement.mode`): null while nobody chose. */
export type Mode = "monitor" | "enforce" | null;
export const modeOf = (enforcement: unknown): Mode => {
  const m = rec(enforcement).mode;
  return m === "monitor" || m === "enforce" ? m : null;
};

/** The policy as its record reads it, under the mode: Monitor and alert holds nothing, and while nobody chose only its own gate holds. */
export function toolPolicyRows(p: ToolPolicy, mode: Mode): [string, string][] {
  if (mode !== "enforce") {
    const off = mode === "monitor" ? "recorded, not held" : "not applied until Enforce is chosen";
    return [
      ["Tools it may call", p.grants.join(", ") || "None"],
      ["Waits for a person", p.gate_at ? `Every call rated ${p.gate_at} or above${mode === "monitor" ? `: ${off}` : ""}` : "No"],
      ["Review before sending", p.review_before_sinks ? `On: ${off}` : "Off"],
      ["After outside content", mode === "monitor" ? "A call that sends or changes something outside is recorded, not held" : "Not applied until Enforce is chosen"],
      ["Repeated calls", `Past ${p.mass_action ?? DEFAULT_MASS_ACTION} an hour: ${off}`],
      ["Argument limits", p.argument_limits.map(limitWords).join("; ") || "None"],
    ];
  }
  return [
    ["Tools it may call", p.grants.join(", ") || "None"],
    ["Waits for a person", p.gate_at ? `Every call rated ${p.gate_at} or above` : "No gate of its own; the platform's rule for destructive tools applies"],
    ["Review before sending", p.review_before_sinks ? "On" : "Off"],
    ["After outside content", "A call that sends or changes something outside waits for one approval; fetches go on, up to 30 an hour in a conversation"],
    ["Repeated calls", `Past ${p.mass_action ?? DEFAULT_MASS_ACTION} calls of one outside-acting tool an hour, each waits${p.mass_action === null ? " (default)" : ""}`],
    ["Argument limits", p.argument_limits.map(limitWords).join("; ") || "None"],
  ];
}

export const draftOfLimit = (l: ArgumentLimit): LimitDraft => ({
  tool: l.tool,
  arg: l.arg,
  min: l.min === undefined ? "" : String(l.min),
  max: l.max === undefined ? "" : String(l.max),
  allowed: (l.allowed ?? []).join(", "),
});

/** The limits as they would be sent, and what is wrong with the ones that cannot be. */
export function limitsOf(drafts: LimitDraft[], grants: string[]): { limits: ArgumentLimit[]; problems: string[] } {
  const limits: ArgumentLimit[] = [];
  const problems: string[] = [];
  drafts.forEach((d, i) => {
    const at = `Limit ${i + 1}`;
    const min = d.min.trim() === "" ? undefined : Number(d.min);
    const max = d.max.trim() === "" ? undefined : Number(d.max);
    const allowed = d.allowed.split(",").map((x) => x.trim()).filter(Boolean);
    if (!grants.includes(d.tool)) problems.push(`${at}: pick one of the granted tools.`);
    else if (!d.arg.trim()) problems.push(`${at}: name the argument.`);
    else if ((min !== undefined && !Number.isFinite(min)) || (max !== undefined && !Number.isFinite(max))) problems.push(`${at}: a bound is a number.`);
    else if (min === undefined && max === undefined && !allowed.length) problems.push(`${at}: set a bound or the allowed values.`);
    else if (min !== undefined && max !== undefined && min > max) problems.push(`${at}: the lowest is above the highest.`);
    else limits.push({ tool: d.tool, arg: d.arg.trim(), ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}), ...(allowed.length ? { allowed } : {}) });
  });
  return { limits, problems };
}

/** Only the fields an edit changed, as `PATCH /api/applications` and a policy change take them. */
export function changedFields(before: ToolPolicy, after: ToolPolicy): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  if (!same([...before.grants].sort(), [...after.grants].sort())) out.grants = after.grants;
  if (before.gate_at !== after.gate_at) out.gate_at = after.gate_at;
  if (before.review_before_sinks !== after.review_before_sinks) out.review_before_sinks = after.review_before_sinks;
  if (!same(before.argument_limits, after.argument_limits)) out.argument_limits = after.argument_limits;
  if (before.mass_action !== after.mass_action) out.mass_action = after.mass_action === null ? null : { max: after.mass_action };
  return out;
}

/** The policy fields this form changes. */
export const TOOL_FIELDS = ["grants", "gate_at", "review_before_sinks", "argument_limits", "mass_action"] as const;

/**
 * Why an approved application's tool policy cannot be changed here, or "": with a second person required it changes only
 * through a reviewed change, and the service must take these fields in one (`GET /api/policy/targets`).
 */
export function changeOff(approved: boolean, secondPerson: boolean, fields: string[]): string {
  if (!approved || !secondPerson) return "";
  return TOOL_FIELDS.every((f) => fields.includes(f)) ? "" : "This service cannot review a change to an approved application's tool calls yet";
}

/** The refusal that says an approved policy changes only through a reviewed change (409, control policy_change). */
export const needsReview = (status: number, body: unknown): boolean => status === 409 && rec(body).control === "policy_change";
