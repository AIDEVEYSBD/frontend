import { request } from "./shell";
import { errorText } from "./client";
import type { StaleReport } from "../knowledge-stale";

/**
 * Reads of the knowledge addresses that more than one page makes. The
 * platform service answers them (the console forwards every /api request to
 * it), so these are plain same-origin reads.
 */

/** `GET /api/knowledge/stale`: the admitted documents stale against their source, in the namespaces named. */
export async function readStaleDocuments(namespaces: readonly string[]): Promise<StaleReport> {
  const qs = namespaces.map((n) => `namespace=${encodeURIComponent(n)}`).join("&");
  const res = await request(`/api/knowledge/stale${qs ? `?${qs}` : ""}`, { cache: "no-store", credentials: "include" });
  const body = (await res.json().catch(() => null)) as StaleReport | { error?: string } | null;
  if (!res.ok || !body || !("stale" in body)) throw new Error(errorText(body, res));
  return body;
}

/** One knowledge table as the database's catalog has it: `held` is why its policies would not hold the service's user, "" when they would. */
export interface RowSecurityTable {
  table: string;
  present: boolean;
  enabled: boolean;
  forced: boolean;
  owner: string;
  owned_by_user: boolean;
  policies: string[];
  held: string;
}

/** `GET /api/knowledge/row-security` (knowledge/rls.py on the service): the tables, the control, and whether the database user bypasses. */
export interface RowSecurity {
  control: string;
  user: string;
  bypasses: boolean;
  bypass: string | null;
  applies: boolean;
  tables: RowSecurityTable[];
  /** One sentence, for a tooltip; the page shows its own short line. */
  said: string;
}

export async function readRowSecurity(): Promise<RowSecurity> {
  const res = await request("/api/knowledge/row-security", { cache: "no-store", credentials: "include" });
  const body = (await res.json().catch(() => null)) as RowSecurity | { error?: string } | null;
  if (!res.ok || !body || !("tables" in body)) throw new Error(errorText(body, res));
  return body;
}

/** The one line the Indexed card shows, and its tone: the bypass and a table its policy does not hold are errors, said plainly. */
export function rowSecurityLine(r: RowSecurity): { tone: "ok" | "err" | "neutral"; text: string } {
  const loose = r.tables.find((t) => t.held);
  if (r.bypasses) return { tone: "err", text: `Row-level security: ${r.control} · the database user bypasses it` };
  if (loose) return { tone: "err", text: `Row-level security: ${r.control} · not in force on ${loose.table}` };
  return { tone: r.applies ? "ok" : "neutral", text: `Row-level security: ${r.control} · ${r.tables.length} tables` };
}

/** What a removal or a rollback counted of one copy, in every table that derives from it (knowledge/removal.py on the service). */
export interface RemovalCounts {
  passages: number;
  vectors: number;
  full_text: number;
  sections: number;
}

/** The counts before and after for each copy an act took out, their sums, and what is left in all; 0 left is the proof. */
export interface RemovalProof {
  copies: { document: string; version: number; was: string; before: RemovalCounts; after: RemovalCounts }[];
  before: RemovalCounts;
  after: RemovalCounts;
  left: number;
  /** The tables and columns counted, in the service's words. */
  counted: string[];
  /** A removal only: the source's copies waiting for a person, before and after. */
  staged?: { before: number; after: number };
}

/** `POST /api/knowledge/rollback` answers the copy put back in use, the copy taken out, and the counts. */
export interface RollbackResult {
  document: string;
  version: number;
  rolled_back: { document: string; version: number };
  model: string;
  proof: RemovalProof;
  note: string;
}

const plural = (n: number, one: string) => `${n.toLocaleString("en-GB")} ${one}${n === 1 ? "" : "s"}`;

/** The one line a page shows after a removal or a rollback: what was deleted, and what is left. */
export function proofLine(proof: RemovalProof, of?: string): string {
  return `Removed ${plural(proof.before.passages, "chunk")} and ${plural(proof.before.vectors, "embedding")}${of ? ` of ${of}` : ""}; ${proof.left.toLocaleString("en-GB")} left.`;
}

async function sendKnowledge<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const res = await request(path, { method: "POST", headers: { "content-type": "application/json" }, credentials: "include", body: JSON.stringify(body) });
  const said = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok || !said) throw new Error(errorText(said, res));
  return said;
}

/** `POST /api/knowledge` with `enabled: false`: take a source out of a corpus and delete every chunk, embedding and section its copies made. */
export function removeSource(namespace: string, id: string): Promise<{ proof: RemovalProof; note: string }> {
  return sendKnowledge("/api/knowledge", { namespace, id, enabled: false });
}

/** `POST /api/knowledge/rollback`: put a source back on its previous admitted copy; `document` is the copy in use, which is taken out. */
export function rollBack(namespace: string, document: string, note = ""): Promise<RollbackResult> {
  return sendKnowledge("/api/knowledge/rollback", { namespace, document, note });
}
