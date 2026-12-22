import type { Tone } from "@/components/ui";
import { scopedOf, withheldOut } from "./api/access-ui";
import { evidencePackOf, type EvidencePack, type EvidenceQuery } from "./api/assurance";
import { getJson } from "./api/shell";
import { NOT_SIGNED, type Verdict } from "./record-check";

/**
 * An evidence pack as the Evidence page reads it: the pack (lib/api/assurance.ts) with what its mapper leaves out.
 * What a pack may say of the runs it cites follows lib/record-check.ts: their chains are not signed with a key.
 */

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const objs = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : []);
const text = (v: unknown): string => (typeof v === "string" ? v : "");

export interface PackMore {
  /** Cited runs whose record is short of what their state says it must hold. */
  incomplete: string[];
  /** Each cited run's verdict. */
  verdicts: Record<string, Verdict>;
}

/** `more` is absent on a pack read by the shared mapper alone. */
export type ShownPack = EvidencePack & { more?: PackMore };

export function packMoreOf(body: unknown): PackMore {
  const o = obj(body);
  const verdicts: Record<string, Verdict> = {};
  for (const r of objs(o.runs)) if (r.verdict === "broken" || r.verdict === "incomplete" || r.verdict === "no_break") verdicts[text(r.id)] = r.verdict;
  return { incomplete: Object.keys(verdicts).filter((id) => verdicts[id] === "incomplete"), verdicts };
}

/** `GET /api/evidence`: the pack, whether content was withheld from the reader, and whether it was cut to their scopes. */
export async function readPack(q: EvidenceQuery): Promise<{ pack: ShownPack; withheld: boolean; scoped: boolean }> {
  const set = Object.entries(q).filter((e): e is [string, string] => typeof e[1] === "string" && e[1] !== "");
  const { body, withheld } = withheldOut(await getJson(`/api/evidence?${new URLSearchParams(set)}`));
  return { pack: { ...evidencePackOf(body), more: packMoreOf(body) }, withheld, scoped: scopedOf(body) };
}

/** What the pack says of the chains of the runs it cites. */
export function citedChain(p: ShownPack): { title: string; tone: Tone; line: string } {
  const n = p.chain.runs;
  const runs = `${n} cited run${n === 1 ? "" : "s"} checked when the pack was built.`;
  if (p.chain.status === "no_runs") return { title: "No run to check", tone: "neutral", line: "" };
  if (p.chain.status === "broken") return { title: "A cited run's chain is broken", tone: "err", line: runs };
  const short = p.more?.incomplete.length ?? 0;
  if (short) return { title: `${short} cited run${short === 1 ? " is" : "s are"} incomplete`, tone: "warn", line: `${runs} ${NOT_SIGNED}` };
  return { title: "No break found in the cited runs", tone: "neutral", line: `${runs} ${NOT_SIGNED}` };
}
