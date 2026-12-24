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

export type RunStanding = Pick<ResultRun, "state" | "waiting"> & Partial<Pick<ResultRun, "findings_sent" | "documents">>;

/** It ended, and nothing says what it found: never drawn as if it were clean. */
export const saysNothing = (r: Partial<Pick<ResultRun, "findings_sent" | "documents">>): boolean => Boolean(r.findings_sent && !["sent", "zero"].includes(r.findings_sent.state) && !r.documents);

/** How a run stands, for a Chip. */
export const stateOf = (r: RunStanding) => (r.waiting ? { ...STATE.going, word: "waiting for a person", pulse: false } : r.state === "finished" && saysNothing(r) ? { ...STATE.finished, tone: "neutral" as const, dot: "idle" as const, pulse: false } : (STATE[r.state] ?? { word: String(r.state), tone: "neutral" as const, dot: "idle" as const, pulse: false }));

/** Who or what started a run, and whose word that is when it isn't proven: "Asha Rao", "Schedule", "Asha Rao (reported by app)". */
export function startedText(r: Pick<ResultRun, "started_by">): string {
  if (!r.started_by) return "Starter not reported";
  const { who, mark } = startedByWords(r.started_by);
  if (!who) return mark === "Not reported" ? "Starter not reported" : mark;
  return mark === "Verified" ? who : `${who} (${/^[A-Z]{2}/.test(mark) ? mark : mark[0].toLowerCase() + mark.slice(1)})`;
}

const many = (n: number, one: string) => `${n.toLocaleString("en-US")} ${one}${n === 1 ? "" : "s"}`;

/** Its findings in a few words. `null` alone is never 0: only a tool that said 0 found nothing. */
export function findingsText(r: Pick<ResultRun, "findings" | "state" | "findings_sent">): string {
  const f = r.findings_sent;
  if (r.findings !== null) return many(r.findings, "finding");
  if (r.state === "going") return "nothing sent yet";
  if (f?.state === "zero") return "0 findings";
  if (f?.state === "said_only" && f.said !== null) return `reported ${many(f.said, "finding")}, sent none`;
  if (f?.state === "in_finish" && f.said !== null) return `${many(f.said, "finding")} only in its closing report`;
  return "sent no findings";
}

/** What a run sent: "14 findings, 1 document". */
export function sentText(r: Pick<ResultRun, "findings" | "documents" | "state" | "findings_sent">): string {
  if (!r.documents) return !r.findings_sent || r.findings_sent.state === "none" ? (r.findings === null && r.state !== "going" ? "sent no results" : findingsText(r)) : findingsText(r);
  const docs = many(r.documents, "document");
  return r.findings === null && r.findings_sent?.state !== "zero" ? docs : `${findingsText(r)}, ${docs}`;
}

/** The run the page offers when the chosen one sent nothing: the newest with results, if that is another. */
export function offerOf(tool: Pick<ResultTool, "latest_with_results">, run: ResultRun | null): string {
  const other = tool.latest_with_results;
  return run && other && other.id !== run.id && run.state !== "going" && !run.findings && !run.documents ? other.id : "";
}

export type RunExtent = Pick<ResultRun, "state"> & Partial<Pick<ResultRun, "checked" | "findings" | "findings_sent">>;
/** It ended well and says itself that it stopped before the end; one that failed or goes on needs no such word. */
export const notWhole = (r: RunExtent | null): boolean => r?.state === "finished" && r.checked?.state === "partial";
/** It ended well and looked at everything, but sent only so many of its findings: that number, else null. */
export const firstOnly = (r: RunExtent | null): number | null =>
  r?.state === "finished" && r.findings && !notWhole(r) && (r.checked?.state === "cap" || (r.findings_sent?.said ?? 0) > r.findings) ? r.findings : null;
export const firstText = (n: number): string => (n === 1 ? "Only the first one was sent" : `Only the first ${n.toLocaleString("en-US")} were sent`);
/** What a list says of a run that isn't whole, or "". */
export const extentText = (r: RunExtent): string => {
  const n = firstOnly(r);
  return n ? firstText(n).replace("Only", "only") : notWhole(r) ? "not checked to the end" : "";
};

/** What it looked at, without the ends of an address nobody reads: "git.example.com/demo/shop". An id says what it is an id of, and a long one its first eight signs. */
export function aboutText(r: Pick<ResultRun, "about">): string {
  if (!r.about) return "";
  const value = String(r.about.value);
  if (/id$/i.test(r.about.key)) return `${r.about.label} ${/^[0-9a-f-]{20,}$/i.test(value) ? value.slice(0, 8) : value}`;
  return value.replace(/^https?:\/\//, "").replace(/(\.git)?\/?$/, "");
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
