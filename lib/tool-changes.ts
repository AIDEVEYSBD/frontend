/** What changed in an agent's or app's tools and risk level since its last approval, as the service states it (`tool_changes`). Pure. */

export interface ToolChanges {
  /** `first`: never approved. `not_kept`: what stood at the last approval is not known. */
  state: "first" | "not_kept" | "same" | "changed";
  /** The service's own sentence for the state. */
  note: string;
  /** One sentence for each change. */
  changes: string[];
  /** Its tools that a tool server gives, as they stand now. */
  tools: { name: string; risk: string; sends_outside: boolean; address: string }[];
  /** Names what was read; an approval sends it, and is refused when anything moved since. */
  digest: string;
}

const STATES = ["first", "not_kept", "same", "changed"] as const;
const text = (v: unknown): string => (typeof v === "string" ? v : "");
const objs = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === "object") : []);

export function toolChangesOf(v: unknown): ToolChanges | null {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  const state = STATES.find((s) => s === o.state);
  if (!state || !text(o.digest)) return null;
  return {
    state,
    note: text(o.note),
    changes: Array.isArray(o.changes) ? o.changes.filter((c): c is string => typeof c === "string") : [],
    tools: objs(o.tools).map((t) => ({ name: text(t.name), risk: text(t.risk), sends_outside: t.sends_outside === true, address: text(t.address) })),
    digest: text(o.digest),
  };
}

/** The `tool_changes` of a row the generated types do not know yet. */
export const toolChangesIn = (row: unknown): ToolChanges | null => toolChangesOf((row as { tool_changes?: unknown } | null | undefined)?.tool_changes);

/** What an approval sends for it. */
export const toolsRead = (c: ToolChanges | null): { tools_digest?: string } => (c ? { tools_digest: c.digest } : {});

/** The rows an approver reads, `warn` where something needs their eye. Nothing for a first approval with no such tool. */
export function toolChangeRows(c: ToolChanges | null): { k: string; lines: string[]; warn: boolean }[] {
  if (!c) return [];
  const since = c.state === "first" ? [] : [{ k: "Since the last approval", lines: c.state === "changed" ? c.changes : [c.note, ...c.changes], warn: c.state !== "same" }];
  const tools = c.tools.length ? [{ k: "Its tools now", lines: c.tools.map((t) => (t.address ? `${t.name}: ${t.risk}${t.sends_outside ? ", sends data outside" : ""} (${t.address})` : `${t.name}: its tool server is not registered`)), warn: c.tools.some((t) => !t.address) }] : [];
  return [...since, ...tools];
}
