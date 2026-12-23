import { whenHere } from "@/lib/when";

/** An outside agent that has gone quiet while its run stays open (`silent` on a run and on its row in the list); null while it reports. */
export type Silence = { since: string; closesAt: string };

export function silenceOf(run: unknown): Silence | null {
  const s = (run as { silent?: unknown } | null)?.silent as { since?: unknown; closes_at?: unknown } | null | undefined;
  return s && typeof s.since === "string" && s.since ? { since: s.since, closesAt: typeof s.closes_at === "string" ? s.closes_at : "" } : null;
}

const span = (ms: number): string => {
  const m = Math.max(1, Math.floor(ms / 60_000));
  return m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`;
};

/** "No word from the agent for 12 min. Closes at 24 December 2026, 14:08 IST if it stays quiet." `zone` only for a test. */
export const silenceLine = (s: Silence, now: number, zone?: string): string =>
  `No word from the agent for ${span(now - Date.parse(s.since))}.${s.closesAt ? ` Closes at ${whenHere(s.closesAt, zone)} if it stays quiet.` : ""}`;

/** How often a page showing a silent run asks again, so the line goes at the agent's next sign of life. */
export const SILENCE_REREAD_MS = 30_000;
