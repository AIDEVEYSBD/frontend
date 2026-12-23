import { isSink, lineageOf, type LineageEntry } from "@/lib/lineage";

/**
 * Where untrusted content entered a run, where it was marked, and where it went.
 *
 * A mark says how far it reaches. An external agent's reaches the whole run (`data.scope: "run"`): Saros sees what the
 * agent was handed and what it sends, not what happens in between, so every later call counts as carrying it. That is
 * said as "whole run" and never as a trace of a value. A native run's mark is per value: where it went is what cites it.
 */

export type Reach = "run" | "cited" | "withheld";

/** How far a `taint` entry reaches. With its data withheld (no `replay.read`) that is not known, and is said so. */
export function reachOf(mark: LineageEntry): Reach {
  if (!mark.data) return "withheld";
  return mark.data.scope === "run" ? "run" : "cited";
}

const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x !== "") : []);

/**
 * A model call through the gateway that failed or was refused. The gateway did not always mark these entries, so in a record written
 * before it did they are known by where they come from.
 */
const gatewayCall = (e: LineageEntry) => e.data?.via === "gateway" && (e.kind === "error" || e.kind === "denied");

/** The later entries a whole-run mark reaches: those the service marked as carrying untrusted content, and every model call, in journal order. */
export function carriedAfter<E extends LineageEntry>(entries: readonly E[], mark: E): E[] {
  if (mark.kind !== "taint" || reachOf(mark) !== "run") return [];
  const at = entries.findIndex((e) => e.id === mark.id);
  return at < 0 ? [] : entries.slice(at + 1).filter((e) => (e.tainted === true || gatewayCall(e)) && e.kind !== "taint");
}

/** The whole-run marks an entry carries because it came after them, in journal order. */
export function wholeRunMarks<E extends LineageEntry>(entries: readonly E[], entry: E): E[] {
  if ((entry.tainted !== true && !gatewayCall(entry)) || entry.kind === "taint") return [];
  const at = entries.findIndex((e) => e.id === entry.id);
  return entries.slice(0, Math.max(0, at)).filter((e) => e.kind === "taint" && reachOf(e) === "run");
}

export interface Went {
  /** `failed`: calls sent to the provider that it did not answer; the content went with them all the same. */
  model: { name: string; provider: string; calls: number; failed: number }[];
  /** `outward`: the tool acts outside the platform, or is rated risky or destructive. */
  tools: { name: string; calls: number; outward: boolean }[];
  /** Calls refused before the content left with them. */
  refused: number;
  /** Everything it reached, for the list behind the figures. */
  entries: number;
}

export interface Crossing {
  id: string;
  t: number;
  reach: Reach;
  /** The sources this mark added; a later mark repeats the earlier ones, which are not named again. */
  sources: string[];
  /** The agent's other runs the content was carried from; empty when it entered here. */
  carriedFrom: string[];
  /** The entry that brought it in, when the mark cites one. */
  by: string;
  went: Went;
}

function wentOf(entries: readonly LineageEntry[]): Went {
  const model = new Map<string, Went["model"][number]>();
  const tools = new Map<string, Went["tools"][number]>();
  let refused = 0;
  for (const e of entries) {
    const failedCall = e.kind === "error" && typeof e.data?.model === "string" && e.data.model !== "";
    if (e.kind === "model.call" || failedCall) {
      const name = String(e.data?.model ?? e.title ?? "");
      const provider = String(e.data?.provider ?? "");
      const held = model.get(`${name}\n${provider}`) ?? { name, provider, calls: 0, failed: 0 };
      held.calls += 1;
      if (failedCall) held.failed += 1;
      model.set(`${name}\n${provider}`, held);
    } else if (e.kind === "tool.call") {
      const name = String(e.data?.tool ?? e.title ?? "");
      const held = tools.get(name) ?? { name, calls: 0, outward: false };
      held.calls += 1;
      held.outward ||= isSink(e);
      tools.set(name, held);
    } else if (e.kind === "denied" || e.kind === "contract.breach") refused += 1;
  }
  return { model: [...model.values()], tools: [...tools.values()], refused, entries: entries.length };
}

/** Every crossing of the run's trust boundary, in journal order. */
export function crossingsOf(entries: readonly LineageEntry[]): Crossing[] {
  const named = new Set<string>();
  const byId = new Map(entries.map((e) => [e.id, e]));
  return entries
    .filter((e) => e.kind === "taint")
    .map((e) => {
      const reach = reachOf(e);
      const sources = strs(e.data?.sources).filter((s) => !named.has(s));
      sources.forEach((s) => named.add(s));
      const cause = byId.get(e.because?.[0] ?? "");
      let reached: LineageEntry[] = [];
      if (reach === "run") {
        // The call the mark cites is the one the agent sent the content in, answered, failed or refused: it went there first.
        reached = [...(cause && (cause.kind === "model.call" || gatewayCall(cause)) ? [cause] : []), ...carriedAfter(entries, e)];
      } else if (reach === "cited") {
        const seen = new Set<string>([e.id]);
        for (const from of [e.id, ...(e.because ?? [])])
          for (const hop of lineageOf(entries, from).downstream)
            if (!seen.has(hop.entry.id)) {
              seen.add(hop.entry.id);
              reached.push(hop.entry);
            }
      }
      return { id: e.id, t: e.t, reach, sources, carriedFrom: strs(e.data?.carried_from), by: cause?.id ?? "", went: wentOf(reached) };
    });
}

const calls = (n: number) => `${n} call${n === 1 ? "" : "s"}`;

/** Where it went, in one line. */
export function wentLine(c: Pick<Crossing, "reach" | "went">): string {
  if (c.reach === "withheld") return "Where it went is withheld.";
  const parts = [
    ...c.went.model.map((m) => `${m.name || "a model"}${m.provider ? ` at ${m.provider}` : ""} (${calls(m.calls)}${m.failed ? `, ${m.failed} failed` : ""})`),
    ...c.went.tools.map((x) => `${x.name}${x.outward ? ", acts outside" : ""} (${calls(x.calls)})`),
  ];
  const refused = c.went.refused ? `${c.went.refused} refused` : "";
  if (!parts.length) return refused ? `No call carried it on; ${refused}.` : "No call so far.";
  return `${parts.join(" · ")}${refused ? ` · ${refused}` : ""}`;
}
