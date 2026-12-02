/**
 * The console assistant's answer blocks: chosen by the model, filled by the
 * platform from the reads made in the same turn.
 *
 * Every read the model makes gets a short id ("r1", "r2", in the order made;
 * the deployment overview handed over with the page is "r0"), and the board
 * keeps that read's whole result and the time it was made. The model is
 * shown a shortened copy (`Board.shown`). To show a block, the model calls
 * one of the block tools below and names the read and where in its answer
 * the figures are. The board takes every value from the read's whole result
 * (never from the model, never from the shortened copy), builds each row's
 * link from the kind of record the list holds (`recordHref`), and checks the
 * block (`checkBlock`) before it is drawn.
 *
 *   show_tiles         figures: a value at a path of a read, or how many entries a list or object holds
 *   show_table         a list of a read as rows, one column per field named
 *   show_bars          an object of amounts, a list's rows counted by one field, or a list's label and amount fields
 *   show_chart         a list counted (or one field summed) per hour, day or week of a time field
 *   show_steps         a list of a read as ordered steps
 *   show_links         buttons to pages of the console (lib/assistant.ts PAGES)
 *   show_choices       questions the person can send next
 *   suggest_followups  the questions offered at the end of the answer
 *
 * A path is dotted keys inside a read's answer ("runs", "controlPane.allTime.runsByState");
 * a field is dotted keys inside one row. A list the read cut says how many there are in all and
 * is counted by that number; bars and charts over a cut list are refused, because they would be
 * partial, and so is counting a list that stops at the API's limit without saying how many
 * there are. A row missing a field the other rows hold shows it as unknown (null), never 0.
 *
 * A block tool that fails answers the model the reason, and the model may correct it once: that
 * is the answer's one retry. A final answer that shows no block of what it read, or offers no
 * follow-up questions, goes back to the model once (`Board.unshown`).
 *
 * Pure: no request, no fetch, no environment. Ported from the service's
 * agentfactory/answers/bound.py and blocks.py.
 */

import { consolePath } from "../safe-link";
import { PAGES } from "../assistant";
import type { Block, BlockFormat, BlockSource } from "../answer-blocks";

export const FORMATS: BlockFormat[] = ["text", "number", "usd", "time", "id"];
export const MOST_BLOCKS = 6;
export const MOST_FOLLOWUPS = 4;
export const MOST = { tiles: 8, columns: 8, rows: 50, bars: 20, points: 60, series: 2, steps: 20, links: 6, options: 6 };
const TITLE_MOST = 160;
const LABEL_MOST = 120;
const CELL_MOST = 1000;
const DETAIL_MOST = 600;
const STATE_MOST = 40;
const OPTION_MOST = 160;
const PERIODS = ["hour", "day", "week"] as const;
type Period = (typeof PERIODS)[number];

/** What a final answer can lack that every answer shows (Board.unshown). */
export const NO_BLOCK = "it shows no block of what you read";
export const NO_FOLLOWUPS = "it offers no follow-up questions";
/** The overview handed over with the page: always made, so it never by itself asks for a block. */
export const OVERVIEW_ID = "r0";

export class BlockRefused extends Error {}

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => !!v && typeof v === "object" && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const given = (v: unknown) => v !== undefined && v !== null && v !== "";
const repr = (v: unknown) => {
  try {
    return JSON.stringify(v) ?? String(v);
  } catch {
    return String(v);
  }
};

/* ═══════════════════ links ═══════════════════ */

/** The kind of record a list's rows are; null when its rows link nothing. */
export type RecordKind = "run" | "workflow" | "control" | "document" | "eval_set" | "page" | "source" | "configuration";

/** An id inside a link: encodeURIComponent, with the few characters it leaves that a URL parser would rewrite. */
const enc = (id: string) => encodeURIComponent(id).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

const RECORD_PAGES: Record<RecordKind, (id: string) => string | null> = {
  run: (id) => `/runs?id=${enc(id)}`,
  workflow: (id) => `/runs?agent=${enc(id)}`,
  control: (id) => `/guardrails#${enc(id)}`,
  document: (id) => `/knowledge#doc=${enc(id)}`,
  eval_set: (id) => `/evals?set=${enc(id)}`,
  page: (id) => (has(PAGES, id) ? id : null),
  source: () => "/knowledge",
  configuration: () => "/configuration",
};
/** Kinds whose rows all open one page, whatever their id. */
const FIXED_PAGE: RecordKind[] = ["source", "configuration"];
const RECORD_HREF = /^\/(?:runs\?(?:id|agent)=|guardrails#|knowledge#doc=|evals\?set=)[A-Za-z0-9%._~-]+$/;

/** The console page that shows a record of this kind (the page that lists it, for kinds no page opens one by one). */
export function recordHref(kind: RecordKind, id: unknown): string | null {
  const byId = !FIXED_PAGE.includes(kind);
  if (byId && (id === null || id === undefined || id === "")) return null;
  const href = RECORD_PAGES[kind](byId ? String(id) : "");
  return href !== null && isConsoleHref(href) ? href : null;
}

/** A link a block may carry: a page of the console or a record's page, exactly as the client's `consolePath` resolves it. */
export function isConsoleHref(v: unknown): v is string {
  if (typeof v !== "string" || consolePath(v) !== v) return false;
  return has(PAGES, v) || RECORD_HREF.test(v);
}

/* ═══════════════════ checking one block (blocks.py) ═══════════════════ */

function text(v: unknown, where: string, most: number, empty = false): string {
  if (typeof v !== "string") throw new BlockRefused(`${where} must be text`);
  if (!empty && !v.trim()) throw new BlockRefused(`${where} is empty`);
  if (v.length > most) throw new BlockRefused(`${where} is ${v.length.toLocaleString("en-GB")} characters; at most ${most.toLocaleString("en-GB")} are shown`);
  return v;
}
const maybeText = (v: unknown, where: string, most: number) => (v === null || v === undefined ? null : text(v, where, most));

function list(v: unknown, where: string, least: number, most: number): unknown[] {
  if (!Array.isArray(v)) throw new BlockRefused(`${where} must be a list`);
  if (v.length < least || v.length > most) {
    const holds = least === most ? `exactly ${most}` : least ? `${least} to ${most}` : `at most ${most}`;
    throw new BlockRefused(`${where} holds ${v.length}; it holds ${holds}`);
  }
  return v;
}

function object(v: unknown, where: string, allowed: string[]): Rec {
  if (!isRec(v)) throw new BlockRefused(`${where} must be an object`);
  const unknown = Object.keys(v).filter((k) => !allowed.includes(k)).sort();
  if (unknown.length) throw new BlockRefused(`${where} holds ${unknown.join(", ")}, which is not part of it (it holds ${allowed.join(", ")})`);
  return v;
}

function value(v: unknown, where: string): string | number | boolean | null {
  if (v === null || typeof v === "boolean" || isNum(v)) return v;
  if (typeof v === "string") return text(v, where, CELL_MOST, true);
  throw new BlockRefused(`${where} must be one value (text, a number, true or false, or null), not ${Array.isArray(v) ? "a list" : typeof v}`);
}

function format(v: unknown, where: string): BlockFormat | null {
  if (v === null || v === undefined) return null;
  if (!FORMATS.includes(v as BlockFormat)) throw new BlockRefused(`${where} is one of ${FORMATS.join(", ")}, or null`);
  return v as BlockFormat;
}

const ISO = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

/** Refuse a value its format cannot show: a usd or number value is a number or null, a time an ISO 8601 time or null. */
function fits(v: unknown, fmt: BlockFormat | null, where: string): void {
  if (v === null || fmt === null || fmt === "text" || fmt === "id") return;
  if ((fmt === "usd" || fmt === "number") && !isNum(v)) throw new BlockRefused(`${where} is shown as ${fmt} but holds ${repr(v)}, which is not a number`);
  if (fmt === "time" && !(typeof v === "string" && ISO.test(v.trim()))) throw new BlockRefused(`${where} is shown as a time but holds ${repr(v)}, which is not an ISO 8601 time`);
}

function href(v: unknown, where: string): string | null {
  if (v === null || v === undefined) return null;
  if (!isConsoleHref(v)) throw new BlockRefused(`${where} is not a page of the console`);
  return v;
}

function source(v: unknown, where: string): BlockSource {
  if (v === null || v === undefined) throw new BlockRefused(`${where} names no read: every figure the assistant shows comes from a read made in the same turn`);
  const src = object(v, `${where}.source`, ["reads", "note"]);
  const reads = list(src.reads, `${where}.source.reads`, 1, 8).map((r, i) => {
    const x = object(r, `${where}.source.reads[${i}]`, ["id", "read", "arguments", "at"]);
    return { id: text(x.id, `${where}.source.reads[${i}].id`, 40), read: text(x.read, `${where}.source.reads[${i}].read`, 80), arguments: isRec(x.arguments) ? x.arguments : {}, at: text(x.at, `${where}.source.reads[${i}].at`, 40) };
  });
  return { reads, note: maybeText(src.note, `${where}.source.note`, DETAIL_MOST) };
}

const COMMON = ["type", "title", "source"];
const FIELDS: Record<Block["type"], string[]> = {
  tiles: [...COMMON, "items"],
  table: [...COMMON, "columns", "rows", "total"],
  bars: [...COMMON, "items", "format"],
  chart: [...COMMON, "x", "series", "format"],
  steps: [...COMMON, "steps"],
  links: [...COMMON, "links"],
  choices: [...COMMON, "options"],
};

/** One block checked, every key present (null when not given). Throws `BlockRefused` with the reason. */
export function checkBlock(raw: unknown, at = "block"): Block {
  if (!isRec(raw)) throw new BlockRefused(`${at} must be an object`);
  const kind = raw.type as Block["type"];
  if (!has(FIELDS, String(kind))) throw new BlockRefused(`${at} has type ${repr(kind)}; a block is one of ${Object.keys(FIELDS).join(", ")}`);
  const where = `${at} (${kind})`;
  object(raw, where, FIELDS[kind]);
  const title = maybeText(raw.title, `${where}.title`, TITLE_MOST);
  if (kind === "links" || kind === "choices") {
    if (raw.source !== null && raw.source !== undefined) throw new BlockRefused(`${where} carries no source: it holds no figures`);
  }
  switch (kind) {
    case "tiles": {
      const items = list(raw.items, `${where}.items`, 1, MOST.tiles).map((item, i) => {
        const w = `${where}.items[${i}]`;
        const x = object(item, w, ["label", "value", "format", "href"]);
        const fmt = format(x.format, `${w}.format`);
        const v = value(x.value, `${w}.value`);
        fits(v, fmt, `${w}.value`);
        return { label: text(x.label, `${w}.label`, LABEL_MOST), value: v, format: fmt, href: href(x.href, `${w}.href`) };
      });
      return { type: "tiles", title, source: source(raw.source, where), items };
    }
    case "table": {
      const columns = list(raw.columns, `${where}.columns`, 1, MOST.columns).map((col, i) => {
        const x = object(col, `${where}.columns[${i}]`, ["label", "format"]);
        return { label: text(x.label, `${where}.columns[${i}].label`, LABEL_MOST), format: format(x.format, `${where}.columns[${i}].format`) };
      });
      const rows = list(raw.rows, `${where}.rows`, 0, MOST.rows).map((row, r) => {
        const w = `${where}.rows[${r}]`;
        const x = object(row, w, ["cells", "href"]);
        const cells = list(x.cells, `${w}.cells`, columns.length, columns.length).map((cell, c) => {
          const v = value(cell, `${w}.cells[${c}]`);
          fits(v, columns[c].format, `${w}.cells[${c}] (${columns[c].label})`);
          return v;
        });
        return { cells, href: href(x.href, `${w}.href`) };
      });
      const total = raw.total ?? null;
      if (total !== null && (!Number.isInteger(total) || (total as number) < rows.length)) throw new BlockRefused(`${where}.total is the number of rows in all, at least the ${rows.length} shown, or null`);
      return { type: "table", title, source: source(raw.source, where), columns, rows, total: total as number | null };
    }
    case "bars": {
      const fmt = format(raw.format, `${where}.format`);
      if (fmt === "time" || fmt === "id") throw new BlockRefused(`${where}.format: bars show amounts (number or usd), not ${fmt}`);
      const items = list(raw.items, `${where}.items`, 1, MOST.bars).map((item, i) => {
        const w = `${where}.items[${i}]`;
        const x = object(item, w, ["label", "value", "href"]);
        const v = x.value ?? null;
        if (v !== null && !isNum(v)) throw new BlockRefused(`${w}.value is a number, or null when it is unknown`);
        if (v !== null && v < 0) throw new BlockRefused(`${w}.value is ${v}; a bar shows an amount of 0 or more`);
        return { label: text(x.label, `${w}.label`, LABEL_MOST), value: v, href: href(x.href, `${w}.href`) };
      });
      return { type: "bars", title, source: source(raw.source, where), items, format: fmt };
    }
    case "chart": {
      const fmt = format(raw.format, `${where}.format`);
      if (fmt === "time" || fmt === "id") throw new BlockRefused(`${where}.format: a chart shows amounts (number or usd), not ${fmt}`);
      const x = list(raw.x, `${where}.x`, 2, MOST.points).map((v, i) => text(v, `${where}.x[${i}]`, LABEL_MOST));
      const series = list(raw.series, `${where}.series`, 1, MOST.series).map((s, i) => {
        const w = `${where}.series[${i}]`;
        const o = object(s, w, ["label", "values"]);
        const values = list(o.values, `${w}.values`, x.length, x.length).map((v, j) => {
          if (v !== null && !isNum(v)) throw new BlockRefused(`${w}.values[${j}] is a number, or null when it is unknown`);
          return v as number | null;
        });
        return { label: text(o.label, `${w}.label`, LABEL_MOST), values };
      });
      return { type: "chart", title, source: source(raw.source, where), x, series, format: fmt };
    }
    case "steps": {
      const steps = list(raw.steps, `${where}.steps`, 1, MOST.steps).map((step, i) => {
        const w = `${where}.steps[${i}]`;
        const o = object(step, w, ["label", "detail", "state", "at"]);
        const when = maybeText(o.at, `${w}.at`, 40);
        if (when !== null) fits(when, "time", `${w}.at`);
        return { label: text(o.label, `${w}.label`, LABEL_MOST * 2), detail: maybeText(o.detail, `${w}.detail`, DETAIL_MOST), state: maybeText(o.state, `${w}.state`, STATE_MOST), at: when };
      });
      return { type: "steps", title, source: source(raw.source, where), steps };
    }
    case "links": {
      const links = list(raw.links, `${where}.links`, 1, MOST.links).map((link, i) => {
        const w = `${where}.links[${i}]`;
        const o = object(link, w, ["label", "href"]);
        if (typeof o.href !== "string" || !has(PAGES, o.href)) throw new BlockRefused(`${w}.href ${repr(o.href)} is not a page of the console; a link opens one of ${Object.keys(PAGES).join(", ")}`);
        return { label: text(o.label, `${w}.label`, LABEL_MOST), href: o.href };
      });
      return { type: "links", title, source: null, links };
    }
    case "choices": {
      const options = list(raw.options, `${where}.options`, 1, MOST.options).map((o, i) => text(o, `${where}.options[${i}]`, OPTION_MOST));
      if (new Set(options).size !== options.length) throw new BlockRefused(`${where}.options names the same choice twice`);
      return { type: "choices", title, source: null, options };
    }
  }
}

/** The follow-up questions offered, checked. */
export function checkFollowups(raw: unknown, where = "questions"): string[] {
  const asked = list(raw, where, 0, MOST_FOLLOWUPS).map((q, i) => text(q, `${where}[${i}]`, OPTION_MOST));
  if (new Set(asked).size !== asked.length) throw new BlockRefused(`${where} names the same question twice`);
  return asked;
}

/** A time as blocks carry it: UTC to the second, ending in Z. */
export function iso(at: Date): string {
  return at.toISOString().replace(/\.\d{3}Z$/, "Z");
}

/* ═══════════════════ reading inside a read's answer (bound.py) ═══════════════════ */

/** A list inside a read's answer whose rows are records: where it is, the kind of record (null: rows link nothing), the field holding the
 * record's id, where the read says how many rows there are in all, the most rows the API gives when it says no total (a list that long may
 * have been stopped there), and how many rows the model's shortened copy shows, from the first or the last. */
export interface RowList {
  path: string;
  kind: RecordKind | null;
  idField: string;
  total?: string;
  most?: number;
  keep?: number;
  from?: "first" | "last";
}

/** One read made in this turn, as the board keeps it. `page` is the console page its figures are shown on: a tile filled from it opens it. */
export interface Made {
  id: string;
  read: string;
  arguments: Record<string, unknown>;
  at: string;
  result: unknown;
  error: string;
  lists: RowList[];
  page: string | null;
}

interface Rows {
  rows: unknown[];
  kind: RecordKind | null;
  idField: string;
  total: number | null;
  stopped: boolean;
}
const isCut = (f: Rows) => f.total !== null && f.total > f.rows.length;
function rowsNote(f: Rows, shown = f.rows.length): string | null {
  if (isCut(f) || shown < f.rows.length) return `${shown} of ${f.total ?? f.rows.length} shown`;
  if (f.stopped) return `the read stops at ${f.rows.length}; there may be more`;
  return null;
}

function describe(node: unknown): string {
  if (isRec(node)) return `an object with ${Object.keys(node).slice(0, 24).join(", ") || "no keys"}`;
  if (Array.isArray(node)) return `a list of ${node.length}`;
  return `one value (${repr(node)})`.slice(0, 120);
}

/** The value at a dotted path inside `node`. Throws `BlockRefused` naming where the path stops and what is there. */
function walk(node: unknown, path: unknown, where: string, top = "the top of its answer"): unknown {
  if (typeof path !== "string" || !path.trim()) throw new BlockRefused(`${where}: give the path as dotted keys, such as 'runs'`);
  const walked: string[] = [];
  for (const key of path.trim().split(".")) {
    if (isRec(node) && has(node, key)) node = node[key];
    else if (Array.isArray(node) && /^\d+$/.test(key) && Number(key) < node.length) node = node[Number(key)];
    else throw new BlockRefused(`${where}: there is no '${path}'; at ${walked.join(".") || top} there is ${describe(node)}`);
    walked.push(key);
  }
  return node;
}

/** The model is handed each read as {"read": "r1", "answer": {...}}, so a path that starts with "answer." names the same place. */
function inside(path: unknown): unknown {
  return typeof path === "string" && path.trim().startsWith("answer.") ? path.trim().slice("answer.".length) : path;
}

/** One value to show. A list of single values is shown joined; an object is refused. Long text is cut to what a cell shows. */
function scalar(v: unknown, where: string, most = CELL_MOST): string | number | boolean | null {
  if (v === undefined) return null;
  if (Array.isArray(v) && v.every((x) => x === null || ["string", "number", "boolean"].includes(typeof x))) {
    return fit(v.length ? v.map((x) => (x === null ? "null" : String(x))).join(", ") : "none", most);
  }
  if (isRec(v) || Array.isArray(v)) throw new BlockRefused(`${where} holds ${describe(v)}, not one value; name a field that holds one value`);
  if (typeof v === "string") return fit(v, most);
  if (typeof v === "number" && !Number.isFinite(v)) return null;
  return v as number | boolean | null;
}
const fit = (s: string, most: number) => (s.length <= most ? s : `${s.slice(0, most - 1)}…`);

/**
 * One field of every row. A row missing a field the other rows hold shows it as unknown (null); a field no row
 * holds is refused, naming what the first row holds.
 */
function column(rows: unknown[], name: unknown, where: (i: number) => string, most = CELL_MOST): (string | number | boolean | null)[] {
  let found = false;
  let first: BlockRefused | null = null;
  const out = rows.map((row, i) => {
    if (!isRec(row)) throw new BlockRefused(`${where(i)}: the rows are not objects with fields (${describe(row)})`);
    let v: unknown;
    try {
      v = walk(row, name, where(i), "the row");
    } catch (e) {
      if (!(e instanceof BlockRefused)) throw e;
      first = first ?? e;
      return null;
    }
    found = true;
    return scalar(v, where(i), most);
  });
  if (!found && rows.length && first) throw first;
  return out;
}

/* ═══════════════════ the board one answer is composed on ═══════════════════ */

const BLOCK_OF_TOOL: Record<string, string> = {
  show_tiles: "tiles", show_table: "table", show_bars: "bars", show_chart: "chart", show_steps: "steps", show_links: "links", show_choices: "choices", suggest_followups: "followups",
};

interface Refusal {
  tool: string;
  block: string;
  reason: string;
  arguments: Record<string, unknown>;
  mayRetry: boolean;
  corrected: boolean;
}

/** A markdown table in text: a row of cells, then its separator row. */
const MARKDOWN_TABLE = /^\s*\|.*\|\s*$\n^\s*\|?\s*:?-{3,}/m;

export class Board {
  made = new Map<string, Made>();
  blocks: Block[] = [];
  followups: string[] = [];
  refusals: Refusal[] = [];
  retried = false;
  private next = 1;

  /** Keep a read's result (`{answer}` or `{error}`) and answer the id the model names it by. `id` is given only for the overview (r0). */
  note(read: string, args: Record<string, unknown>, result: { answer: unknown } | { error: string }, lists: RowList[], page: string | null, id?: string): string {
    const rid = id ?? `r${this.next++}`;
    const answered = "answer" in result;
    this.made.set(rid, {
      id: rid,
      read,
      arguments: { ...args },
      at: iso(new Date()),
      result: answered ? JSON.parse(JSON.stringify(result.answer ?? null)) : null,
      error: answered ? "" : String(result.error || "the read failed"),
      lists,
      page,
    });
    return rid;
  }

  /**
   * A read as the model is shown it: `{"read": id, "answer": …}` or `{"read": id, "error": …}`. Each list longer than the rows the copy
   * keeps is shortened, and `shortened` says so (blocks naming that path still draw from the whole list); then the text is cut at `most`.
   */
  shown(rid: string, most = 9000): string {
    const m = this.made.get(rid);
    if (!m) return JSON.stringify({ read: rid, error: "no such read" });
    if (m.result === null) return JSON.stringify({ read: rid, error: m.error });
    const shortened: Record<string, string> = {};
    const copy = (node: unknown, path: string): unknown => {
      if (Array.isArray(node)) {
        const declared = m.lists.find((d) => d.path === path);
        const keep = declared?.keep ?? 15;
        if (node.length <= keep) return node;
        const kept = declared?.from === "last" ? node.slice(-keep) : node.slice(0, keep);
        const total = declared?.total ? walkOr(m.result, declared.total) : null;
        shortened[path] = `${declared?.from === "last" ? "the last" : "the first"} ${keep} of ${node.length} rows held${isNum(total) && total > node.length ? ` (${total} in all)` : ""}; a block naming '${path}' draws from all ${node.length}`;
        return kept;
      }
      if (isRec(node)) return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, copy(v, path ? `${path}.${k}` : k)]));
      return node;
    };
    const answer = copy(m.result, "");
    const out = Object.keys(shortened).length ? { read: rid, shortened, answer } : { read: rid, answer };
    const textOut = JSON.stringify(out);
    if (textOut.length <= most) return textOut;
    return `${textOut.slice(0, most)}… [the copy you are shown was cut at ${most} characters; paths after the cut still exist in the read]`;
  }

  /** Carry out one block tool. Answers what the model is told: what was shown, or the refusal and whether it may retry. */
  compose(tool: string, args: Record<string, unknown>): Rec {
    let shown: Rec;
    try {
      if (tool === "suggest_followups") {
        keys(args, ["questions"], tool);
        this.followups = checkFollowups(args.questions, "questions");
        shown = { followups: this.followups.length };
      } else {
        const make = TOOLS_IMPL[tool];
        if (!make) throw new BlockRefused(`there is no block tool called '${tool}'`);
        if (this.blocks.length >= MOST_BLOCKS) throw new BlockRefused(`an answer shows at most ${MOST_BLOCKS} blocks, and this one has them`);
        const made = checkBlock(make(this, args), BLOCK_OF_TOOL[tool]);
        this.blocks.push(made);
        shown = { drawn: made.type, title: made.title, where: "below your text; refer to it by its title, never by a number" };
      }
    } catch (e) {
      if (!(e instanceof BlockRefused)) throw e;
      return this.refuse(tool, args, e.message);
    }
    const pending = this.refusals.find((r) => r.tool === tool && r.mayRetry && !r.corrected);
    if (pending) pending.corrected = true;
    return shown;
  }

  private refuse(tool: string, args: Record<string, unknown>, reason: string): Rec {
    const mayRetry = !this.retried;
    this.retried = true;
    this.refusals.push({ tool, block: BLOCK_OF_TOOL[tool] ?? tool, reason, arguments: args, mayRetry, corrected: false });
    return mayRetry
      ? { refused: reason, retry: "Correct it and call the tool again. This is the one retry this answer has." }
      : { refused: reason, final: "This block is not drawn; your text still answers. Do not try it again." };
  }

  /** Whether a final answer goes back to the model because its text holds a table (its figures belong in blocks). Uses the one retry. */
  textTable(answerText: string): boolean {
    const pending = this.refusals.find((r) => r.tool === "text" && !r.corrected);
    const holds = MARKDOWN_TABLE.test(answerText);
    if (pending) {
      pending.corrected = !holds;
      return false;
    }
    if (!holds || this.retried) return false;
    this.retried = true;
    this.refusals.push({ tool: "text", block: "table", reason: "the answer's text held a table; its figures belong in blocks", arguments: {}, mayRetry: true, corrected: false });
    return true;
  }

  /**
   * What a final answer lacks that every answer shows: a block when a read the model made this turn answered, or when the text quotes
   * two or more figures (the overview, r0, is always made, so it asks for a block only then: an answer about a concept quotes none),
   * and follow-up questions. Said once; the next final answer is the model's own.
   */
  unshown(answerText = ""): string[] {
    const overview = this.made.get(OVERVIEW_ID)?.result;
    const readSomething = [...this.made.values()].some((m) => m.id !== OVERVIEW_ID && m.result !== null) || (overview != null && quotes(answerText, overview) >= 2);
    const missing = [
      [NO_BLOCK, !this.blocks.length && readSomething],
      [NO_FOLLOWUPS, !this.followups.length],
    ].filter(([, lacks]) => lacks).map(([why]) => why as string);
    const pending = this.refusals.find((r) => r.tool === "answer");
    if (pending) {
      pending.corrected = !missing.length;
      return [];
    }
    if (missing.length) this.refusals.push({ tool: "answer", block: "blocks and follow-ups", reason: missing.join("; "), arguments: {}, mayRetry: true, corrected: false });
    return missing;
  }

  /** The blocks and follow-ups the person is shown, and the blocks refused and never corrected (for the record; not drawn). */
  answer(): { blocks: Block[]; followups: string[]; refused: { block: string; reason: string }[] } {
    const refused: { block: string; reason: string }[] = [];
    for (const r of this.refusals) {
      if (r.corrected || r.tool === "text" || r.tool === "answer") continue;
      if (!refused.some((x) => x.block === r.block && x.reason === r.reason)) refused.push({ block: r.block, reason: r.reason });
    }
    return { blocks: this.blocks, followups: this.followups, refused };
  }

  /* ── what the tools share ── */

  read(rid: unknown): Made {
    const made = typeof rid === "string" ? this.made.get(rid.trim()) : undefined;
    if (!made) {
      const listed = [...this.made.values()].map((m) => `${m.id} (${m.read})`).join(", ") || "none yet";
      throw new BlockRefused(`there is no read ${repr(rid)} in this turn (the reads made: ${listed}); call a block tool after the read it names has answered`);
    }
    if (made.result === null) throw new BlockRefused(`the read ${made.id} (${made.read}) failed (${made.error}), so nothing can be shown from it`);
    return made;
  }

  rows(made: Made, rawPath: unknown, where: string): Rows {
    const path = inside(rawPath);
    const found = walk(made.result, path, where);
    if (!Array.isArray(found)) throw new BlockRefused(`${where}: '${String(path)}' of ${made.id} (${made.read}) holds ${describe(found)}, not a list`);
    const p = String(path).trim();
    const declared = made.lists.find((d) => d.path === p);
    let total: unknown = null;
    if (declared?.total) total = walkOr(made.result, declared.total);
    else if (!declared) {
      const parent = p.includes(".") ? walkOr(made.result, p.slice(0, p.lastIndexOf("."))) : made.result;
      if (isRec(parent)) total = parent.total ?? parent.count ?? null;
    }
    const t = Number.isInteger(total) ? (total as number) : null;
    const stopped = Boolean(declared?.most && t === null && found.length >= declared.most);
    return { rows: found, kind: declared ? declared.kind : null, idField: declared ? declared.idField : "id", total: t, stopped };
  }

  whole(found: Rows, made: Made, what: string, where: string): void {
    if (isCut(found)) throw new BlockRefused(`${where}: ${made.id} (${made.read}) holds ${found.rows.length} of ${found.total} rows, so ${what} over them would be partial`);
    if (found.stopped) throw new BlockRefused(`${where}: ${made.id} (${made.read}) stops at ${found.rows.length} rows and does not say how many there are, so ${what} could be partial`);
  }

  href(found: Rows, row: unknown): string | null {
    if (found.kind === null || !isRec(row)) return null;
    return recordHref(found.kind, walkOr(row, found.idField));
  }

  source(reads: Made[], note: string | null): BlockSource {
    const unique = [...new Map(reads.map((m) => [m.id, m])).values()];
    return { reads: unique.map((m) => ({ id: m.id, read: m.read, arguments: m.arguments, at: m.at })), note };
  }
}

/**
 * How many figures of a read a text quotes: the numbers written in it that the read holds, as written or rounded to the decimals the text
 * gives ("$4.74" for 4.7415). Line markers ("1."), control ids (AF-DP-01), references (ASI01, NIST 800-53), model names (gpt-4o) and
 * dates are not figures: only a word that is a number on its own counts.
 */
export function quotes(answerText: string, read: unknown): number {
  const held: number[] = [];
  const gather = (node: unknown) => {
    if (isNum(node)) held.push(node);
    else if (Array.isArray(node)) node.forEach(gather);
    else if (isRec(node)) Object.values(node).forEach(gather);
  };
  gather(read);
  let n = 0;
  for (const raw of answerText.replace(/^\s*(?:[-*\u2022]|\d+[.)])\s+/gm, " ").split(/\s+/)) {
    const word = raw.replace(/^[($\u00a3\u20ac~]+/, "").replace(/[).,;:!?%]+$/, "");
    if (!/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$|^\d+(?:\.\d+)?$/.test(word)) continue;
    const value = Number(word.replace(/,/g, ""));
    const decimals = word.includes(".") ? word.split(".")[1].length : 0;
    const matches = held.some((v) => (decimals ? Math.abs(Math.round(v * 10 ** decimals) / 10 ** decimals - value) < 1e-9 : v === value));
    if (matches) n += 1;
  }
  return n;
}

function walkOr(node: unknown, path: string): unknown {
  try {
    return walk(node, path, "");
  } catch {
    return null;
  }
}

function keys(args: Rec, allowed: string[], tool: string): void {
  const unknown = Object.keys(args).filter((k) => !allowed.includes(k)).sort();
  if (unknown.length) throw new BlockRefused(`${tool} takes ${allowed.join(", ")}; ${unknown.join(", ")} is not one of them`);
}
const title = (args: Rec) => (typeof args.title === "string" && args.title.trim() ? args.title.trim() : null);
const fmtArg = (v: unknown) => (given(v) ? v : null);

/**
 * The format a column or tile is shown in: the one the model asked for when every value fits it, else the one the
 * values themselves hold (numbers as number, ISO times as time, anything else as text). The values are the read's
 * own either way; a mislabelled format (a duration in milliseconds asked for as a time) must not cost the block.
 */
function fitted(asked: unknown, values: unknown[]): unknown {
  const held = values.filter((v) => v !== null && v !== undefined);
  const fmt = fmtArg(asked);
  const fitsAll = (f: BlockFormat | null) => held.every((v) => { try { fits(v, f, ""); return true; } catch { return false; } });
  if (fmt === null || (FORMATS.includes(fmt as BlockFormat) && fitsAll(fmt as BlockFormat))) return fmt;
  if (!FORMATS.includes(fmt as BlockFormat)) return fmt; // an unknown format is refused by the check, as before
  if (held.length && held.every(isNum)) return fmt === "usd" ? "usd" : "number";
  if (held.length && held.every((v) => typeof v === "string" && ISO.test(v.trim()))) return "time";
  return "text";
}

/* ═══════════════════ the tools ═══════════════════ */

function tiles(board: Board, args: Rec): Rec {
  keys(args, ["title", "items"], "show_tiles");
  const raw = args.items;
  if (!Array.isArray(raw) || !raw.length) throw new BlockRefused("show_tiles takes items: a list of tiles, each {label, read, and field or count}");
  const items: Rec[] = [];
  const used: Made[] = [];
  const notes: string[] = [];
  raw.forEach((tile, i) => {
    const where = `tile ${i + 1}`;
    if (!isRec(tile)) throw new BlockRefused(`${where} must be an object`);
    keys(tile, ["label", "read", "field", "count", "format"], where);
    const made = board.read(tile.read);
    if (given(tile.field) === given(tile.count)) throw new BlockRefused(`${where} names either field (a value) or count (a list or object to count), not both or neither`);
    let v: unknown;
    if (given(tile.field)) v = scalar(walk(made.result, inside(tile.field), where), where);
    else {
      const counted = walk(made.result, inside(tile.count), where);
      if (isRec(counted)) v = Object.keys(counted).length;
      else if (Array.isArray(counted)) {
        const found = board.rows(made, tile.count, where);
        if (found.stopped) throw new BlockRefused(`${where}: ${made.id} (${made.read}) stops at ${found.rows.length} rows and does not say how many there are, so it cannot be counted`);
        v = found.total ?? found.rows.length;
        if (isCut(found)) notes.push(`${String(tile.label)}: the read's total, of which ${found.rows.length} rows are held`);
      } else throw new BlockRefused(`${where}: count names a list or an object; '${String(tile.count)}' holds ${describe(counted)}`);
    }
    used.push(made);
    items.push({ label: tile.label, value: v, format: fitted(tile.format, [v]), href: made.page });
  });
  return { type: "tiles", title: title(args), items, source: board.source(used, notes.join("; ") || null) };
}

function columnsOf(raw: unknown): Rec[] {
  if (!Array.isArray(raw) || !raw.length) throw new BlockRefused("columns is a list of {label, field, format}");
  return raw.map((c, i) => {
    if (!isRec(c)) throw new BlockRefused(`column ${i + 1} must be an object`);
    keys(c, ["label", "field", "format"], `column ${i + 1}`);
    return c;
  });
}

function table(board: Board, args: Rec): Rec {
  keys(args, ["title", "read", "rows", "columns"], "show_table");
  const made = board.read(args.read);
  const found = board.rows(made, args.rows, "show_table");
  const columns = columnsOf(args.columns);
  if (columns.length > MOST.columns) throw new BlockRefused(`show_table names ${columns.length} columns; a table shows at most ${MOST.columns}`);
  // A list longer than a table shows draws its first rows, and says how many there are in all.
  const drawn = found.rows.slice(0, MOST.rows);
  const cells = columns.map((c) => column(drawn, c.field, (r) => `row ${r + 1}, column '${String(c.label)}'`));
  const rows = drawn.map((row, r) => ({ cells: cells.map((col) => col[r]), href: board.href(found, row) }));
  const all = found.total ?? found.rows.length;
  return {
    type: "table",
    title: title(args),
    columns: columns.map((c, i) => ({ label: c.label, format: fitted(c.format, cells[i]) })),
    rows,
    total: all > rows.length ? all : null,
    source: board.source([made], rowsNote(found, rows.length)),
  };
}

function bars(board: Board, args: Rec): Rec {
  keys(args, ["title", "read", "items", "label", "value", "count_by", "format"], "show_bars");
  const made = board.read(args.read);
  const at = walk(made.result, inside(args.items), "show_bars");
  const byFields = given(args.label) || given(args.value);
  let items: { label: string; value: unknown; href: string | null }[];
  if (isRec(at)) {
    if (byFields || given(args.count_by)) throw new BlockRefused("show_bars: an object's entries are its labels and amounts; label, value and count_by name fields of a list's rows");
    items = Object.entries(at).map(([k, v]) => ({ label: k, value: v ?? null, href: null }));
  } else if (Array.isArray(at)) {
    const found = board.rows(made, args.items, "show_bars");
    board.whole(found, made, "bars", "show_bars");
    if (given(args.count_by)) {
      if (byFields) throw new BlockRefused("show_bars either counts the rows by one field (count_by) or names a label and a value field, not both");
      const counts = new Map<string, number>();
      for (const key of column(found.rows, args.count_by, (i) => `row ${i + 1}`)) {
        const k = key === null ? "unknown" : String(key);
        counts.set(k, (counts.get(k) ?? 0) + 1);
      }
      items = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([label, n]) => ({ label, value: n, href: null }));
    } else {
      if (!given(args.label) || !given(args.value)) throw new BlockRefused("show_bars over a list either counts its rows by one field (count_by, such as state) or names its label field and its value field");
      const labels = column(found.rows, args.label, (i) => `bar ${i + 1}`, LABEL_MOST);
      const values = column(found.rows, args.value, (i) => `bar ${i + 1}`);
      items = found.rows.map((row, i) => ({ label: labels[i] === null ? "unknown" : String(labels[i]), value: values[i], href: board.href(found, row) }));
    }
  } else throw new BlockRefused(`show_bars: '${String(args.items)}' holds ${describe(at)}, not an object of amounts or a list`);
  if (!items.length) throw new BlockRefused(`show_bars: '${String(args.items)}' of ${made.id} (${made.read}) is empty: there is nothing to draw; say so in the text`);
  for (const item of items) {
    if (item.value !== null && !isNum(item.value)) throw new BlockRefused(`show_bars: the bar '${item.label}' would show ${repr(item.value)}, which is not an amount; to count rows by a field such as state, use count_by`);
  }
  return { type: "bars", title: title(args), items, format: fmtArg(args.format), source: board.source([made], null) };
}

/** A time a row holds, read as UTC (a time with no zone is UTC; a date alone is its midnight). */
function when(v: unknown, where: string): Date | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== "string" || !ISO.test(v.trim())) throw new BlockRefused(`${where} holds ${repr(v)}, not an ISO 8601 time`);
  let s = v.trim().replace(" ", "T");
  if (s.includes("T") && !/(?:Z|[+-]\d{2}:?\d{2})$/.test(s)) s += "Z";
  s = s.replace(/([+-]\d{2})(\d{2})$/, "$1:$2");
  const at = new Date(s);
  if (Number.isNaN(at.getTime())) throw new BlockRefused(`${where} holds ${repr(v)}, not an ISO 8601 time`);
  return at;
}

const STEP: Record<Period, number> = { hour: 3_600_000, day: 86_400_000, week: 7 * 86_400_000 };
function bucket(at: Date, per: Period): number {
  const d = new Date(at.getTime());
  if (per === "hour") return d.setUTCMinutes(0, 0, 0);
  d.setUTCHours(0, 0, 0, 0);
  return per === "day" ? d.getTime() : d.getTime() - ((d.getUTCDay() + 6) % 7) * STEP.day;
}
function label(t: number, per: Period): string {
  const s = new Date(t).toISOString();
  return per === "hour" ? `${s.slice(0, 10)} ${s.slice(11, 13)}:00` : per === "day" ? s.slice(0, 10) : `week of ${s.slice(0, 10)}`;
}

function chart(board: Board, args: Rec): Rec {
  keys(args, ["title", "read", "rows", "time", "per", "series", "format"], "show_chart");
  const made = board.read(args.read);
  const found = board.rows(made, args.rows, "show_chart");
  board.whole(found, made, "a chart", "show_chart");
  const per = args.per as Period;
  if (!PERIODS.includes(per)) throw new BlockRefused(`show_chart: per is one of ${PERIODS.join(", ")}`);
  const series = args.series;
  if (!Array.isArray(series) || series.length < 1 || series.length > MOST.series) throw new BlockRefused("show_chart: series is one or two of {label, count: true} or {label, sum: field}");
  series.forEach((s, i) => {
    if (!isRec(s)) throw new BlockRefused(`series ${i + 1} must be an object`);
    keys(s, ["label", "count", "sum"], `series ${i + 1}`);
    if ((s.count === true) === given(s.sum)) throw new BlockRefused(`series ${i + 1} either counts the rows (count: true) or sums one field (sum: field), not both or neither`);
  });
  const times = column(found.rows, args.time, (r) => `row ${r + 1}`);
  const timed: { b: number; row: unknown }[] = [];
  let untimed = 0;
  found.rows.forEach((row, r) => {
    const at = when(times[r], `row ${r + 1}, '${String(args.time)}'`);
    if (at === null) untimed += 1;
    else timed.push({ b: bucket(at, per), row });
  });
  if (!timed.length) throw new BlockRefused(`show_chart: no row of '${String(args.rows)}' has a time in '${String(args.time)}', so there is nothing to draw`);
  const first = Math.min(...timed.map((t) => t.b));
  const last = Math.max(...timed.map((t) => t.b));
  const points = Math.round((last - first) / STEP[per]) + 1;
  if (points < 2) throw new BlockRefused(`show_chart: every row falls in one ${per}; a chart needs two or more points (use a shorter period, or tiles)`);
  if (points > MOST.points) throw new BlockRefused(`show_chart: the rows span ${points} ${per}s; a chart shows at most ${MOST.points} points (use a longer period)`);
  const axis = Array.from({ length: points }, (_, i) => first + i * STEP[per]);
  const notes: string[] = [];
  const out = (series as Rec[]).map((s) => {
    if (s.count === true) return { label: s.label, values: axis.map((x) => timed.filter((t) => t.b === x).length) };
    const sums = column(timed.map((t) => t.row), s.sum, () => `'${String(s.sum)}'`);
    let blank = 0;
    const values = axis.map((x) => {
      const known: number[] = [];
      let here = 0;
      timed.forEach((t, i) => {
        if (t.b !== x) return;
        here += 1;
        const v = sums[i];
        if (v === null) blank += 1;
        else if (!isNum(v)) throw new BlockRefused(`show_chart: '${String(s.sum)}' holds ${repr(v)}, which cannot be summed`);
        else known.push(v);
      });
      // A period with no row sums to 0; one whose rows all have no value is unknown, not 0.
      return known.length || !here ? Math.round(known.reduce((a, b) => a + b, 0) * 1e10) / 1e10 : null;
    });
    if (blank) notes.push(`${String(s.label)}: ${blank} row(s) with no value are not in the sums; a point whose rows all have none is unknown`);
    return { label: s.label, values };
  });
  if (untimed) notes.push(`${untimed} row(s) with no time in '${String(args.time)}' are not drawn`);
  return { type: "chart", title: title(args), x: axis.map((x) => label(x, per)), series: out, format: fmtArg(args.format), source: board.source([made], notes.join("; ") || null) };
}

function steps(board: Board, args: Rec): Rec {
  keys(args, ["title", "read", "rows", "label", "detail", "state", "at"], "show_steps");
  const made = board.read(args.read);
  const found = board.rows(made, args.rows, "show_steps");
  if (found.rows.length > MOST.steps) throw new BlockRefused(`show_steps: '${String(args.rows)}' holds ${found.rows.length} rows; steps show at most ${MOST.steps} (show a table instead)`);
  if (!given(args.label)) throw new BlockRefused("show_steps names the field each step is labelled by (label)");
  if (!found.rows.length) throw new BlockRefused(`show_steps: '${String(args.rows)}' of ${made.id} (${made.read}) is empty: there is nothing to list; say so in the text`);
  const maybe = (name: string, most: number) => {
    if (!given(args[name])) return found.rows.map(() => null);
    return column(found.rows, args[name], (i) => `step ${i + 1}`, most).map((v) => (v === null || v === "" ? null : String(v)));
  };
  const labels = column(found.rows, args.label, (i) => `step ${i + 1}`, LABEL_MOST * 2);
  const detail = maybe("detail", DETAIL_MOST);
  const state = maybe("state", STATE_MOST);
  const at = maybe("at", 40);
  const out = found.rows.map((_, i) => ({ label: labels[i] === null || labels[i] === "" ? "unknown" : String(labels[i]), detail: detail[i], state: state[i], at: at[i] }));
  return { type: "steps", title: title(args), steps: out, source: board.source([made], rowsNote(found)) };
}

function links(_board: Board, args: Rec): Rec {
  keys(args, ["links"], "show_links");
  if (!Array.isArray(args.links)) throw new BlockRefused("show_links takes links: a list of {label, page}");
  const out = args.links.map((link, i) => {
    if (!isRec(link)) throw new BlockRefused(`link ${i + 1} must be an object`);
    keys(link, ["label", "page"], `link ${i + 1}`);
    return { label: link.label, href: link.page };
  });
  return { type: "links", title: null, links: out, source: null };
}

function choices(_board: Board, args: Rec): Rec {
  keys(args, ["title", "options"], "show_choices");
  return { type: "choices", title: title(args), options: args.options, source: null };
}

const TOOLS_IMPL: Record<string, (board: Board, args: Rec) => Rec> = {
  show_tiles: tiles, show_table: table, show_bars: bars, show_chart: chart, show_steps: steps, show_links: links, show_choices: choices,
};
export const BLOCK_TOOL_NAMES = [...Object.keys(TOOLS_IMPL), "suggest_followups"];

/* ═══════════════════ the tools as the model is offered them ═══════════════════ */

const S = { type: "string" };
const READ = { type: "string", description: "The id of a read made in this turn, as its answer gives it: r0, r1, r2, ..." };
const PATH = { type: "string", description: "Dotted keys inside the read's answer, such as runs or controlPane.allTime.runsByState." };
const FIELD = { type: "string", description: "Dotted keys inside one row, such as state or tokens.in." };
const FORMAT = { type: "string", enum: FORMATS, description: "How the value is shown: text, number, usd, time or id." };
const AMOUNT = { type: "string", enum: ["number", "usd"] };

const tool = (name: string, description: string, properties: Rec, required: string[]) => ({
  type: "function" as const,
  function: { name, description, parameters: { type: "object", additionalProperties: false, properties, required } },
});

export const BLOCK_TOOLS = [
  tool("show_tiles", "Show a few headline figures side by side. Each tile takes its value from a read made in this turn: field names one value, count counts a list or an object (a list the read cut is counted by the read's own total). The platform fills the values; you never type them.",
    { title: S, items: { type: "array", items: { type: "object", additionalProperties: false, required: ["label", "read"], properties: { label: S, read: READ, field: PATH, count: PATH, format: FORMAT } } } },
    ["items"]),
  tool("show_table", `Show a list from a read as a table, one column per field. Each row opens its record (a run, a workflow, a control, a document) when it has one. The platform fills the cells from the read and draws at most ${MOST.rows} rows, saying how many there are in all. Use it whenever you would list records; never write a table in your text.`,
    { title: S, read: READ, rows: PATH, columns: { type: "array", items: { type: "object", additionalProperties: false, required: ["label", "field"], properties: { label: S, field: FIELD, format: FORMAT } } } },
    ["read", "rows", "columns"]),
  tool("show_bars", "Show amounts side by side: the entries of an object of counts (such as controlPane.allTime.runsByState), a list's rows counted by one field (count_by, such as state), or a list with a label field and an amount field (such as byControl with label title and value firings). Refused over a list the read cut.",
    { title: S, read: READ, items: PATH, label: FIELD, value: FIELD, count_by: FIELD, format: AMOUNT },
    ["read", "items"]),
  tool("show_chart", "Show one or two series over time from a list of a read: its rows counted, or one field summed, per hour, day or week of a time field (such as spendByDay with time day and sum cost). Refused over a list the read cut.",
    { title: S, read: READ, rows: PATH, time: FIELD, per: { type: "string", enum: PERIODS }, series: { type: "array", items: { type: "object", additionalProperties: false, required: ["label"], properties: { label: S, count: { type: "boolean" }, sum: FIELD } } }, format: AMOUNT },
    ["read", "rows", "time", "per", "series"]),
  tool("show_steps", `Show a list of a read (at most ${MOST.steps} rows) as ordered steps, such as a run's last journal entries.`,
    { title: S, read: READ, rows: PATH, label: FIELD, detail: FIELD, state: FIELD, at: { type: "string", description: "A field holding an ISO 8601 time, such as at; leave it out when the rows hold no such time." } },
    ["read", "rows", "label"]),
  tool("show_links", "Show buttons that open pages of this console, such as the page where the person can do what you cannot, or where a concept is shown.",
    { links: { type: "array", items: { type: "object", additionalProperties: false, required: ["label", "page"], properties: { label: S, page: { type: "string", enum: Object.keys(PAGES) } } } } },
    ["links"]),
  tool("show_choices", "Offer choices the person can send as their next message, such as which of several records to look at.",
    { title: S, options: { type: "array", items: S } }, ["options"]),
  tool("suggest_followups", `Offer two to ${MOST_FOLLOWUPS} short questions the person may ask next, shown as buttons at the end of the answer.`,
    { questions: { type: "array", items: S } }, ["questions"]),
];

/* ═══════════════════ the answer's text ═══════════════════ */

/** The start of a line that introduces follow-up questions: "Suggested follow-ups:", "suggest_followups:", "You might ask next:". */
const FOLLOWUPS_HEADING = /^(suggest_followups|[^.?!:]{0,60}\b(follow[- ]?ups?|ask next|might ask|could ask|can ask|also ask)\b[^.?!:]{0,40})\s*:/i;
const plain = (line: string) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim().replace(/^["“”]+|["“”]+$/g, "").trim().toLowerCase();

/** The text without the lines that only repeat its follow-up questions, which are drawn as buttons after it. Text left empty stays whole. */
export function withoutFollowups(answerText: string, followups: string[]): string {
  const asked = [...new Set(followups.map(plain))].sort((a, b) => b.length - a.length);
  const repeats = (line: string) => {
    let p = plain(line);
    const heading = FOLLOWUPS_HEADING.exec(p);
    if (heading) p = p.slice(heading[0].length);
    else if (!asked.includes(p)) return false;
    for (const q of asked) p = p.split(q).join("");
    return !p.replace(/^[\s.?!,;-]+|[\s.?!,;-]+$/g, "");
  };
  const tidied = answerText.split("\n").filter((l) => !repeats(l)).join("\n").trim();
  return tidied || answerText.trim();
}

/** A line made only of bracketed labels, as a model writes a link it was given as a block: "[Controls] [Runs]". */
const BRACKETED = /^(\s*\[[^\]\n]{1,80}\]\s*)+$/;

/** The text without lines that only repeat a block drawn after it: a block's title on a line of its own, or a line of bracketed labels. */
export function withoutEchoes(answerText: string, shown: Block[]): string {
  const titles = new Set(shown.map((b) => plain(String(b.title ?? ""))).filter(Boolean));
  const echo = (line: string) => {
    const p = plain(line).replace(/^[\s.:*#]+|[\s.:*#]+$/g, "");
    return Boolean(p) && (titles.has(p) || BRACKETED.test(line.trim()));
  };
  const tidied = answerText.split("\n").filter((l) => !echo(l)).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return tidied || answerText.trim();
}

/** A line that writes a block tool into the text ("show_links:", "- suggest_followups(...)") instead of calling it. */
const TOOL_LINE = /^\s*(?:[-*]\s*)?`?(?:show_(?:tiles|table|bars|chart|steps|links|choices)|suggest_followups)\b/;
const ARGUMENT_LINE = /^\s*(?:[-*]\s*)?[{}[\]]/;

/** The text without lines that write a block tool out instead of calling it, with the argument lines under them. Text left empty stays whole. */
export function withoutToolText(answerText: string): string {
  const kept: string[] = [];
  let skipping = false;
  for (const line of answerText.split("\n")) {
    if (TOOL_LINE.test(line)) {
      skipping = true;
      continue;
    }
    if (skipping && line.trim() && ARGUMENT_LINE.test(line)) continue;
    skipping = false;
    kept.push(line);
  }
  const tidied = kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return tidied || answerText.trim();
}
