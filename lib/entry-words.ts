/** A journal entry's kind as a person reads it, for a row whose own words are hidden from the reader or were never given. */
const WORDS: Record<string, string> = {
  "run.start": "Run started", "run.end": "Run ended", "model.call": "Asked a model", "tool.call": "Used a tool", "tool.result": "The tool answered", denied: "Call refused",
  "contract.breach": "Call refused", error: "Something failed", note: "Step reported", "gate.open": "Waiting for a person", "gate.answer": "A person answered", taint: "Untrusted content came in", suspend: "Waiting for a person", resume: "Run went on",
  "node.enter": "Step started", "node.exit": "Step ended", "deliverable.written": "File delivered",
};
export const entryWords = (kind: string): string => WORDS[kind] ?? kind.replace(/[._]/g, " ").replace(/^./, (c) => c.toUpperCase());

/** Whether an entry came without its words: the service then gives its kind as the title, and no data (`withheld_entry`). */
export const isWordless = (e: { kind: string; title?: string; detail?: string | null; data?: object | null }): boolean => (e.title ?? "") === e.kind && !e.detail && !Object.keys(e.data ?? {}).length;
