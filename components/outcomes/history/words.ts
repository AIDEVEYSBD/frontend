import { stamp } from "@/lib/when";
import type { Filters } from "@/lib/api/results-view";
import { aboutText, firstOnly, firstText, sentText, type RunExtent } from "../page-words";
import { CHANGES, type ChangeKind, type Compared, type Counts, type PastRun, type PastRuns, type Sightings } from "./contract";

/**
 * What the history says, in one place. Two rules hold everywhere: a run that didn't finish proves nothing gone, and
 * "fixed" is only ever the tool's own word.
 */

/** Whether the filters cut findings (not only runs, as the dates do). */
export const cutsFindings = (f: Filters): boolean => f.where.length > 0 || f.q !== "";

export const num = (n: number): string => n.toLocaleString("en-US");
export const many = (n: number, one: string, more = `${one}s`): string => `${num(n)} ${n === 1 ? one : more}`;

const SAID: Record<ChangeKind, string> = {
  new: "new",
  still: "still there",
  not_seen: "not seen this time",
  not_checked: "not checked",
  said_fixed: "marked fixed by the tool",
};
/** `first`: the run sent only so many of its findings; then what is missing was looked at, only not sent. */
export const changeSaid = (kind: ChangeKind, first: number | null = null): string => (kind === "not_checked" && first ? `not among the first ${num(first)}` : SAID[kind]);
export const changeText = (kind: ChangeKind, n: number, first: number | null = null): string => `${num(n)} ${changeSaid(kind, first)}`;

/** The changes there are, in order; a zero or a value the service didn't give is left out. */
export const pieces = (c: Counts | null | undefined): { kind: ChangeKind; n: number }[] => CHANGES.flatMap((kind) => (c?.[kind] ? [{ kind, n: c[kind] as number }] : []));

export interface ChangeWords {
  pieces: { kind: ChangeKind; n: number }[];
  note: string;
  against: Compared["against"] | null;
}

/** What changed in a run, or in a few words why nothing can be said. */
export function changeWords(run: Pick<PastRun, "state" | "changes" | "so_far" | "no_changes" | "part_of_run"> & Partial<Pick<PastRun, "target">> & RunExtent, o: { filtered: boolean; hidden: boolean }): ChangeWords {
  const c = run.changes ?? run.so_far ?? null;
  const found = pieces(c);
  const against = c?.against ?? null;
  // Both runs whole and the code the same: what differs is what the tool answered.
  const sure = run.changes && run.changes.not_seen_sure !== false && run.changes.new_sure !== false && !against?.partial;
  const commit = c?.same_commit ? (sure && found.some((p) => p.kind === "new" || p.kind === "not_seen") ? "Same commit: the scanner's answers differ" : "Same commit") : "";
  if (!run.changes) return { pieces: found, note: [whyNot(run, Boolean(c), o.hidden), commit].filter(Boolean).join(". "), against };
  const before = (run.changes.back ?? 0) + (run.changes.seen_between ?? 0);
  const notes = [
    !found.length && (o.filtered ? "No finding fits the filters" : "No findings in either run"),
    before > 0 && `${num(before)} of the new ${before === 1 ? "was" : "were"} seen earlier`,
    run.changes.not_seen_sure === false && run.changes.not_seen ? "This run wasn't checked to the end" : "",
    (run.changes.new_sure === false || run.changes.against.partial) && run.changes.new ? `${against?.first ? `${firstText(against.first)} by the run before` : "The run before wasn't checked to the end"}, so new may be older` : "",
    commit,
  ];
  return { pieces: found, note: notes.filter(Boolean).join(". "), against };
}

export function whyNot(run: Pick<PastRun, "state" | "no_changes" | "part_of_run"> & Partial<Pick<PastRun, "target">> & RunExtent, soFar: boolean, hidden: boolean): string {
  const why = run.no_changes;
  if (run.part_of_run || why === "part_of_run") return "Part of another run, compared there";
  if (run.state === "going") return soFar ? "So far" : "Still going";
  if (why === "part_not_finished") return "A part didn't finish, so nothing is proven gone";
  if (why === "not_finished" || run.state === "failed" || run.state === "stopped") return soFar ? "Didn't finish, so nothing is proven gone" : "Didn't finish, not compared";
  const first = firstOnly(run);
  if (why === "partial" && first) return soFar ? `${firstText(first)}, so nothing is proven gone` : `${firstText(first)}, not compared`;
  if (why === "partial" && run.checked?.state === "hidden") return soFar ? "It may not be whole, so nothing is proven gone" : "It may not be whole, not compared";
  if (why === "partial") return soFar ? "Not checked to the end, so nothing is proven gone" : "Not checked to the end, not compared";
  if (why === "said_nothing") return soFar ? "Sent no findings and no count, so nothing is proven gone" : "Sent no findings and no count, not compared";
  if (why === "nothing_sent") return "No findings in either run";
  if (why === "first") return hidden ? "The first finished run you can see" : "The first finished run";
  if (why === "other_target" && run.target === "not_sent") return "Didn't say what it looked at, not compared";
  if (why === "other_target" || why === "first_of_this") return hidden ? "No earlier run you can see on the same target" : "No earlier run on the same target";
  if (why === "against_not_finished") return "The run before didn't finish, not compared";
  if (why === "against_said_nothing") return "The run before sent no findings and no count, not compared";
  return "Not compared";
}

/** What the runs looked at, short enough for a button: without the address they all share. */
export function aboutTexts(all: readonly { value: string }[]): string[] {
  const full = all.map((a) => aboutText({ about: { key: "", label: "", value: a.value } }));
  const host = full[0]?.split("/")[0] ?? "";
  return full.length > 1 && full.every((t) => t.startsWith(`${host}/`) && t.length > host.length + 1) ? full.map((t) => t.slice(host.length + 1)) : full;
}

/** What a run found, under the filters: "none that fits" is not "sent nothing". */
export function foundText(run: Pick<PastRun, "state" | "findings" | "findings_sent" | "documents">, filtered: boolean): string {
  if (filtered && !run.findings && run.state !== "going") return run.findings_sent && !["sent", "zero"].includes(run.findings_sent.state) ? sentence(sentText(run)) : "None that fits";
  return sentence(sentText(run));
}
const sentence = (s: string): string => s[0].toUpperCase() + s.slice(1);

const SEV_ORDER = ["critical", "high", "medium", "low", "info"];
/** Worst first; a word the scale doesn't know stands after it, as it was sent. */
export const severities = (by: Record<string, number> | null | undefined): { sev: string; n: number }[] => {
  const place = (s: string) => (SEV_ORDER.includes(s.toLowerCase()) ? SEV_ORDER.indexOf(s.toLowerCase()) : SEV_ORDER.length);
  return Object.entries(by ?? {}).filter(([, n]) => n > 0).map(([sev, n]) => ({ sev, n })).sort((a, b) => place(a.sev) - place(b.sev));
};

const day = (at: string): string => stamp(at).replace(/,.*$/, "");

/** The line under the history's title. */
export function sumText(p: PastRuns, narrowed: boolean): string {
  const runs = `${many(p.total, "run")}${p.runs_hidden ? " you can see" : ""}`;
  if (p.findings === null || p.findings === 0) return p.total ? `${runs} · ${narrowed ? "no finding fits" : "no findings sent yet"}` : runs;
  const span = p.first && p.last ? (day(p.first) === day(p.last) ? day(p.first) : `${day(p.first)} to ${day(p.last)}`) : "";
  return [runs, many(p.findings, "different finding"), span].filter(Boolean).join(" · ");
}

/** Why the list of runs is empty. */
export function emptyRuns(p: Pick<PastRuns, "runs_hidden">, cut: boolean): { title: string; line: string } {
  if (cut) return { title: "No run in this selection", line: p.runs_hidden ? "Some runs may be hidden from you." : "Change the dates or how it ended." };
  return p.runs_hidden ? { title: "No run you can see", line: "Some may be hidden from you." } : { title: "No runs yet", line: "Runs show here after the first one starts." };
}

export type Sighting = { id: string; at: string; how: "seen" | "not_seen" | "not_checked"; severity: string | null; first?: number };
export const sightedText = (s: Pick<Sighting, "how" | "first">): string => (s.how === "not_checked" && s.first ? `Not among the first ${num(s.first)} sent` : SIGHTED[s.how]);
export const SIGHTED: Record<Sighting["how"], string> = { seen: "Seen", not_seen: "Not seen", not_checked: "Not checked to the end" };

/** Every run that tells something about a finding, newest first. */
export function sightings(s: Sightings): Sighting[] {
  const rest = (list: { id: string; at: string; first?: number }[] | undefined, how: Sighting["how"]): Sighting[] => (list ?? []).map((r) => ({ id: r.id, at: r.at, how, severity: null, ...(r.first ? { first: r.first } : {}) }));
  return [...s.runs.map((r): Sighting => ({ id: r.id, at: r.at, how: "seen", severity: r.severity })), ...rest(s.not_seen_in.filter((r) => r.sure !== false), "not_seen"), ...rest(s.not_seen_in.filter((r) => r.sure === false), "not_checked"), ...rest(s.not_checked_in, "not_checked")].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}
