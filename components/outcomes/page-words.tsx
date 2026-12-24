import { refusalOf, type ResultRun, type ResultTool, type RunState } from "@/lib/api/results-view";
import { asApiError } from "@/lib/api/http";
import { startedByWords } from "@/components/started-by";
import { stamp } from "@/lib/when";
import type { ChipTone, DotTone } from "../kit/primitives";

/** The words of the Results page that its parts share. */

const STATE: Record<RunState, { word: string; tone: ChipTone; dot: DotTone; pulse?: boolean }> = {
  finished: { word: "finished", tone: "ok", dot: "ok" },
  failed: { word: "failed", tone: "err", dot: "err" },
  stopped: { word: "stopped", tone: "neutral", dot: "idle" },
  going: { word: "still going", tone: "neutral", dot: "run", pulse: true },
};

/** How a run stands, for a Chip. */
export const stateOf = (r: Pick<ResultRun, "state" | "waiting">) => (r.waiting ? { ...STATE.going, word: "waiting for a person", pulse: false } : (STATE[r.state] ?? { word: String(r.state), tone: "neutral" as const, dot: "idle" as const, pulse: false }));

/** Who or what started a run, and whose word that is when it isn't proven: "Asha Rao", "Schedule", "Asha Rao (reported by app)". */
export function startedText(r: Pick<ResultRun, "started_by">): string {
  if (!r.started_by) return "Starter not reported";
  const { who, mark } = startedByWords(r.started_by);
  if (!who) return mark === "Not reported" ? "Starter not reported" : mark;
  return mark === "Verified" ? who : `${who} (${/^[A-Z]{2}/.test(mark) ? mark : mark[0].toLowerCase() + mark.slice(1)})`;
}

const many = (n: number, one: string) => `${n.toLocaleString("en-US")} ${one}${n === 1 ? "" : "s"}`;

/** What a run sent: "14 findings, 1 document"; "sent nothing", or "nothing yet" while it goes on. */
export function sentText(r: Pick<ResultRun, "findings" | "documents" | "state">): string {
  const parts = [r.findings === null ? "" : many(r.findings, "finding"), r.documents === null ? "" : many(r.documents, "document")].filter(Boolean);
  return parts.join(", ") || (r.state === "going" ? "nothing yet" : "sent nothing");
}

/** How long it took: "42 s", "8 min", "2 h 5 min"; "" when not known. */
export function tookText(r: Pick<ResultRun, "seconds">): string {
  if (r.seconds === null || r.seconds < 0) return "";
  if (r.seconds < 60) return `${Math.round(r.seconds)} s`;
  const m = Math.round(r.seconds / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
}

/** The tool a bare address opens: the service's order (newest result first), a tool with a finished run and in use before the others. */
export function openingTool(tools: readonly ResultTool[]): ResultTool | undefined {
  return tools.find((t) => t.latest_finished && !t.retired) ?? tools.find((t) => t.latest_finished) ?? tools[0];
}

/** The run a tool opens on: the latest finished one, else the latest, else everything. "" when it has no run to show. */
export const openingRun = (t: ResultTool): string => t.latest_finished?.id ?? t.latest_run?.id ?? (t.findings !== null || t.documents !== null ? "all" : "");

export interface Stop {
  title: string;
  line: string;
}

/** Why the address's run can't be shown, in the reader's terms. */
export function runStop(e: unknown): Stop {
  const why = refusalOf(e);
  if (why === "not_allowed") return { title: "You can't read results", line: "Your roles in Saros don't include it." };
  if (why === "gone") return { title: "This run can't be opened", line: "It doesn't exist, or it isn't yours to see." };
  return { title: "The run could not be read", line: asApiError(e).text };
}

export const runName = (r: Pick<ResultRun, "at" | "id">): string => stamp(r.at) || r.id;
