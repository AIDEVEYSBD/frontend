import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Buttons are always solid (COMMON; W-security-ui-C-02, like shell's W-shell-41 check): every raw `<button>` in this
 * team's Security files carries a fill of its own (a `bg-` class that is not only on hover), so none is transparent.
 * Components drawn with the shell's `Button` are solid by their variant and are not raw buttons.
 */

const FILES = [
  "components/guardrails.tsx",
  "components/guardrails-watch.tsx",
  "components/security/alerts.tsx",
  "components/security/detections.tsx",
  "components/security/watch.tsx",
  "components/security/screening-modes.tsx",
  "components/security/in-force.tsx",
  "components/security/catalogue.tsx",
  "components/security/limits.tsx",
  "components/security/registers-export.tsx",
  "components/security/sent-for-approval.tsx",
  "components/security/workload-controls.tsx",
  "components/security/tool-spend.tsx",
];

/** Each raw `<button>` with its class text: the first className after the tag opens, before the button closes. */
function rawButtons(src: string): { line: number; cls: string; opensDialog: boolean; wide: boolean }[] {
  const out: { line: number; cls: string; opensDialog: boolean; wide: boolean }[] = [];
  const re = /<button\b/g;
  for (let m = re.exec(src); m; m = re.exec(src)) {
    const rest = src.slice(m.index, m.index + 1500);
    const end = rest.indexOf("</button>");
    const cls = (end >= 0 ? rest.slice(0, end) : rest).match(/className=(?:"([^"]*)"|\{`([\s\S]*?)`\})/);
    const head = (end >= 0 ? rest.slice(0, end) : rest).slice(0, 600);
    out.push({ line: src.slice(0, m.index).split("\n").length, cls: cls ? (cls[1] ?? cls[2] ?? "") : "", opensDialog: /aria-haspopup="dialog"/.test(head), wide: /\bw-full\b|\bgrow\b|\bp-4\b|\bpx-4\b/.test(cls ? (cls[1] ?? cls[2] ?? "") : "") });
  }
  return out;
}

/** A fill of its own: some `bg-` class not behind a state prefix (hover:, focus:, disabled:). */
const filled = (cls: string) => cls.split(/[\s"'`{}:?]+/).some((t, i, all) => /^bg-(?!transparent)/.test(t) && !/^(hover|focus|active|disabled|group-hover)$/.test(all[i - 1] ?? ""));

describe("solid buttons in the Security files", () => {
  it.each(FILES)("every raw <button> in %s carries a fill of its own", (file) => {
    const src = readFileSync(join(process.cwd(), file), "utf8");
    // Justified pattern (drill-down rule): a record's name inside a row or cell that opens its DrillModal
    // (aria-haspopup="dialog", not row-wide) reads as the record's link, not as a button. Row-wide openers and cards are filled.
    const bare = rawButtons(src).filter((b) => !filled(b.cls.replace(/(?:hover|focus|active|disabled|group-hover):bg-\S+/g, "")) && !(b.opensDialog && !b.wide));
    expect(bare.map((b) => `${file}:${b.line} ${b.cls.slice(0, 80)}`)).toEqual([]);
  });
});
