/**
 * The Markdown of the Guide, read into blocks (guide.tsx draws them). No HTML: a tag is text.
 *
 * What the assistant's own renderer (components/markdown.tsx) does not do and the Guide needs: headings with an address of
 * their own, steps that keep their number when a note stands between them, and text or lists indented under a step.
 */
export type Block =
  | { kind: "heading"; level: number; id: string; text: string }
  | { kind: "text"; text: string }
  | { kind: "note"; text: string }
  | { kind: "code"; text: string }
  | { kind: "table"; columns: string[]; rows: string[][] }
  | { kind: "list"; ordered: boolean; start: number; items: Block[][] };

const ITEM = /^(\s*)([-*]|\d+[.)])\s+(.*)$/;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*$/;
const ROW = /^\|.*\|$/;
const RULE = /^\|(\s*:?-{2,}:?\s*\|)+$/;

/** A heading's words as an address: "Test my connection" is `test-my-connection`. */
export const headingId = (text: string): string => plain(text).toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "part";

/** Inline Markdown as the words a person reads. */
export const plain = (text: string): string =>
  text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/\*\*([^*]+)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1").replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, "$1$2");

const cells = (line: string) => line.slice(1, -1).split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
const indentOf = (line: string) => line.length - line.trimStart().length;

export function parse(text: string): Block[] {
  const seen = new Map<string, number>();
  const id = (words: string) => {
    const base = headingId(words);
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base}-${n}`;
  };
  return blocksOf(text.replace(/\r/g, "").replace(/\t/g, "    ").split("\n"), id);
}

function blocksOf(lines: string[], id: (words: string) => string): Block[] {
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) { i++; continue; }
    if (line.startsWith("```")) {
      const code: string[] = [];
      const indent = indentOf(lines[i++]);
      while (i < lines.length && !lines[i].trim().startsWith("```")) code.push(lines[i++].slice(indent));
      i++;
      out.push({ kind: "code", text: code.join("\n") });
      continue;
    }
    const h = HEADING.exec(line);
    if (h) { out.push({ kind: "heading", level: h[1].length, id: id(h[2]), text: h[2] }); i++; continue; }
    if (ROW.test(line) && RULE.test(lines[i + 1]?.trim() ?? "")) {
      const columns = cells(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && ROW.test(lines[i].trim())) rows.push(cells(lines[i++].trim()));
      out.push({ kind: "table", columns, rows });
      continue;
    }
    if (line.startsWith(">")) {
      const note: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) note.push(lines[i++].trim().replace(/^>\s?/, ""));
      out.push({ kind: "note", text: note.join(" ").trim() });
      continue;
    }
    if (ITEM.test(lines[i])) {
      const [list, next] = listAt(lines, i, id);
      out.push(list);
      i = next;
      continue;
    }
    const para = [line];
    i++;
    while (i < lines.length && lines[i].trim() && !starts(lines, i)) para.push(lines[i++].trim());
    out.push({ kind: "text", text: para.join(" ") });
  }
  return out;
}

/** Whether something other than running text starts at this line. */
function starts(lines: string[], i: number): boolean {
  const line = lines[i].trim();
  return ITEM.test(lines[i]) || HEADING.test(line) || line.startsWith(">") || line.startsWith("```") || (ROW.test(line) && RULE.test(lines[i + 1]?.trim() ?? ""));
}

function listAt(lines: string[], from: number, id: (words: string) => string): [Block, number] {
  const first = ITEM.exec(lines[from])!;
  const indent = first[1].length;
  const ordered = /\d/.test(first[2]);
  const items: Block[][] = [];
  let i = from;
  while (i < lines.length) {
    const m = ITEM.exec(lines[i]);
    if (!m || m[1].length !== indent || /\d/.test(m[2]) !== ordered) break;
    const own = [m[3]];
    i++;
    // Everything indented under the item is part of it, also after an empty line; so is running text straight under it.
    while (i < lines.length) {
      if (!lines[i].trim()) {
        let k = i;
        while (k < lines.length && !lines[k].trim()) k++;
        if (k < lines.length && indentOf(lines[k]) > indent) { own.push(""); i = k; continue; }
        break;
      }
      if (indentOf(lines[i]) > indent) own.push(lines[i++].slice(indent));
      else if (own[own.length - 1] !== "" && !starts(lines, i)) own.push(lines[i++]);
      else break;
    }
    items.push(blocksOf(dedent(own), id));
    let k = i;
    while (k < lines.length && !lines[k].trim()) k++;
    if (k < lines.length && ITEM.exec(lines[k])?.[1].length === indent) i = k;
  }
  return [{ kind: "list", ordered, start: ordered ? parseInt(first[2], 10) : 1, items }, i];
}

/** The lines under an item, moved left by what the least indented of them has. */
function dedent(lines: string[]): string[] {
  const rest = lines.slice(1).filter((l) => l.trim());
  const by = rest.length ? Math.min(...rest.map(indentOf)) : 0;
  return [lines[0], ...lines.slice(1).map((l) => l.slice(by))];
}
