/**
 * Content a reader may not see (contracts/16 section 8): without `replay.read`, run records, call records and Explore
 * replay answer each content field (prompt, reply, tool result, entry detail) as `{"withheld": "needs replay.read"}`.
 * The screens say so once, in one line, and draw no content field of that record.
 */

/** The one line every Runs, Activity and Explore screen shows for a record whose content was withheld. */
export const WITHHELD_WHY = "Your access does not include prompts, replies and tool results.";
export const WITHHELD_LINE = `${WITHHELD_WHY} An access admin can give it.`;

/** A field the service replaced with its withheld marker. */
export function isWithheld(v: unknown): v is { withheld: string } {
  return Boolean(v && typeof v === "object" && !Array.isArray(v) && typeof (v as { withheld?: unknown }).withheld === "string");
}

/** Whether any field of a record (one level down, as the service writes it) is withheld. */
export function withheldIn(record: object | null | undefined): boolean {
  return record ? Object.values(record).some(isWithheld) : false;
}

/** A content value as text, or null when it was withheld or is absent: a withheld field is never drawn as its marker. */
export function contentText(v: unknown): string | null {
  if (isWithheld(v) || v === null || v === undefined) return null;
  return typeof v === "string" ? v : JSON.stringify(v);
}

export function WithheldLine({ compact = false }: { compact?: boolean }) {
  return (
    <p className={`${compact ? "text-[10.5px]" : "text-[12px]"} text-faint`} data-withheld>
      {WITHHELD_LINE}
    </p>
  );
}

/**
 * A record with its withheld fields taken out (top level and its `data`), so no screen draws a marker as content. The
 * caller says once, with `WithheldLine`, that the content needs `replay.read`.
 */
export function stripWithheld<T extends object>(record: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(record)) {
    if (isWithheld(v)) continue;
    out[k] = k === "data" && v && typeof v === "object" && !Array.isArray(v) ? stripWithheld(v as object) : v;
  }
  return out as T;
}

const isObject = (v: unknown): v is Record<string, unknown> => Boolean(v && typeof v === "object" && !Array.isArray(v));

/**
 * A run record (`GET /api/runs/{id}`) as a screen may draw it, and whether any of its content was withheld. Engine's
 * `withheld_record` replaces `values`, `result` and `error`, a waiting gate's `prompt`, `resume` and `items`, each
 * decision's `note` and every journal entry's `detail` and `data` with the marker; each is taken out here, so a reader
 * sees `error: ""`/`result: null` and never a marker object where text is drawn. A record without the marker is returned
 * as it is.
 */
export function recordView<R extends object>(record: R): { record: R; withheld: boolean } {
  const r = record as Record<string, unknown>;
  const journal = isObject(r.journal) ? r.journal : null;
  const entries = journal && Array.isArray(journal.entries) ? (journal.entries as object[]) : [];
  const waits = isObject(r.suspension) ? r.suspension : null;
  const decisions = Array.isArray(r.decisions) ? (r.decisions as unknown[]) : [];
  const withheld =
    withheldIn(r) ||
    (waits !== null && withheldIn(waits)) ||
    decisions.some((d) => isObject(d) && withheldIn(d)) ||
    entries.some((e) => withheldIn(e) || withheldIn((e as { data?: object }).data));
  if (!withheld) return { record, withheld };
  const out: Record<string, unknown> = stripWithheld(r);
  if (waits) out.suspension = stripWithheld(waits);
  if (decisions.length) out.decisions = decisions.map((d) => (isObject(d) ? stripWithheld(d) : d));
  if (journal) out.journal = { ...journal, entries: entries.map(stripWithheld) };
  return { record: out as R, withheld };
}

/** The run stream's closing frame as decoded by the shell (`RunEnd`): state, error, result and a waiting gate. */
type EndFrame = { state: string; error: string; result: Record<string, unknown>; suspension: object | null };

/**
 * The stream's `end` frame as a screen may draw it. Engine's `_end_shown` withholds `error`, `result` and the gate's
 * `prompt`, `resume` and `items` together; the shell's decoder has already turned a withheld `error` into the text
 * "[object Object]", so a withheld `result` (or gate) clears the error as well.
 */
export function endView<F extends EndFrame>(end: F): { end: F; withheld: boolean } {
  const waits = isObject(end.suspension) ? end.suspension : null;
  const withheld = isWithheld(end.result) || isWithheld(end.error) || (waits !== null && withheldIn(waits));
  if (!withheld) return { end, withheld };
  return { end: { ...end, error: "", result: {}, suspension: waits ? stripWithheld(waits) : null }, withheld };
}

/** One streamed journal entry as a screen may draw it (engine's `withheld_entry` withholds `detail` and `data`). */
export function entryView<E extends object>(entry: E): { entry: E; withheld: boolean } {
  const withheld = withheldIn(entry) || withheldIn((entry as { data?: object }).data);
  return { entry: withheld ? stripWithheld(entry) : entry, withheld };
}
