import { readFileSync, readdirSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { NO_FILTERS, placeOf, searchOf, type Filters, type ResultRow, type RowPage, type RunRecord, type Shape } from "@/lib/api/results-view";
import { chartsOf, choosable, columnsOf, filtersOf, inTitle, leadOf, nothingText, runTiles } from "@/components/outcomes/layout/rules";
import { choose, chosenOf, filterCount, momentOf, rangeOf, setRange, toggle, without } from "@/components/outcomes/layout/selection";
import { filterText } from "@/components/outcomes/layout/filters";
import { stamp } from "@/lib/when";
import { ProvenOn } from "@/components/outcomes/layout/proven";
import { FindingFields } from "@/components/outcomes/layout/fields";
import { citedEvidence, rowOf } from "@/components/outcomes/layout/finding";
import { LayoutView } from "@/components/outcomes/layout";
import { nextSort } from "@/components/outcomes/layout/table";
import { numberText, toneOf, valueText, wordText } from "@/components/outcomes/layout/words";
import { allRows, labelOf, licences, many, nasty, numbersOf, pageOf, row, shapeOf, tools, wide } from "./layout-service.mjs";

vi.mock("next/navigation", () => ({ usePathname: () => "/outcomes", useSearchParams: () => new URLSearchParams(""), useRouter: () => ({ prefetch() {}, push() {}, replace() {} }) }));

type Tool = { tool: { id: string }; runs: { run: RunRecord["run"]; result: Record<string, unknown> | null; rows: ResultRow[] }[] };
const T = tools() as unknown as Record<string, Tool>;
const latest = (id: string) => T[id].runs.filter((r) => r.rows.length).at(-1)!;
const shape = (rows: unknown[], more: Record<string, unknown> = {}) => shapeOf(rows as never, more as never) as unknown as Shape;
const record = (result: unknown, run: Record<string, unknown> = {}): RunRecord => ({ tool: { id: "t", name: "T", test_app: false }, run: { id: "r", at: "", state: "finished", findings: null, ...run } as never, previous: null, next: null, numbers: numbersOf(result) as never, error: { state: "none" }, documents: [] });

const draw = (rows: unknown[], more: Record<string, unknown> = {}, props: { filters?: Filters; record?: RunRecord | null; error?: string } = {}) =>
  renderToStaticMarkup(
    createElement(LayoutView, { shape: shape(rows, more), page: pageOf(rows as never, more as never) as unknown as RowPage, record: props.record ?? null, filters: props.filters ?? NO_FILTERS, onFilters() {}, busy: false, error: props.error ?? "", onRetry() {}, sort: "", onSort() {}, onPage() {}, open: null, onOpen() {}, onRun() {} }),
  );
const labels = (s: Shape) => columnsOf(s).map((f) => f.label);
const row1 = (s: Shape) => filtersOf(s).row.map((p) => p.field.label);

describe("each tool gets the layout its own data calls for", () => {
  it("a code scan: weakness and file with its line; the stages as the one chart", () => {
    const s = shape(latest("sample-sast").rows);
    expect(labels(s)).toEqual(["Title", "Severity", "File", "Weakness", "CWE", "OWASP"]);
    expect(chartsOf(s, leadOf(s)).map((c) => c.field.label)).toEqual(["Stage"]);
    // The line stands with its file, and is no column, filter or choice of its own.
    expect(choosable(s).map((f) => f.key)).not.toContain("detail.line_start");
    expect(draw(latest("sample-sast").rows)).toMatch(/[\w/]+\.(py|go):\d+/);
  });
  it("a penetration test: proof status; four findings make no chart", () => {
    const s = shape(latest("sample-pentest").rows);
    expect(labels(s)).toEqual(["Title", "Severity", "Proof status", "CWE", "Confidence"]);
    expect(row1(s)).toEqual(["Severity", "Proof status"]);
    expect(chartsOf(s, leadOf(s))).toEqual([]);
    expect(leadOf(s)?.whole).toBe(false);
  });
  it("a firewall review: source, destination, service and check, with 40 fields more behind", () => {
    const s = shape(latest("sample-firewall").rows);
    // Which rule, and on which device, stand beside the six.
    expect(labels(s)).toEqual(["Title", "Severity", "Rule number", "Layer", "Sources", "Destinations", "Services", "Check"]);
    const one = shape(latest("sample-firewall").rows.map((r) => ({ ...r, fields: { ...r.fields, "detail.layer": "FW-1", "detail.firewall": "fw-one" } })));
    expect(labels(one).slice(2, 4)).toEqual(["Rule number", "Firewall"]);
    expect(chartsOf(s, leadOf(s)).map((c) => c.field.label)).toEqual(["Check", "Sources"]);
    // The copy of the severity and its score take no place by themselves.
    expect([...labels(s), ...filtersOf(s).row.map((p) => p.field.label), ...filtersOf(s).more.map((p) => p.field.label)].join()).not.toMatch(/Severity (band|score)/);
  });
  it("a threat hunt: hosts, technique, hypothesis", () => {
    expect(labels(shape(latest("sample-hunt").rows))).toEqual(["Title", "Severity", "Hosts", "Technique", "Hypothesis", "Telemetry"]);
  });
  it("a kind nobody has built for: its own verdict leads, and severity is nowhere", () => {
    const s = shape(licences());
    expect(labels(s)).toEqual(["Title", "Verdict", "Allowed", "Licence", "Used by", "Downloads"]);
    expect(leadOf(s)?.field.label).toBe("Verdict");
    expect(draw(licences())).not.toMatch(/severity|critical|unrated/i);
  });
  it("all runs: four of the tool's own, then in how many runs and when last", () => {
    const s = shape(allRows(T["sample-firewall"] as never), { selection: "all" });
    expect(columnsOf(s).slice(-2).map((f) => f.key)).toEqual(["saros.runs", "saros.last_seen"]);
    // Six, and the rule with its device.
    expect(columnsOf(s)).toHaveLength(8);
  });
  it("no tool and no use case is named in the code", () => {
    const dir = new URL("../../components/outcomes/layout/", import.meta.url);
    for (const f of readdirSync(dir)) expect(readFileSync(new URL(f, dir), "utf8"), f).not.toMatch(/\b(sast|dast|pentest|firewall|threat.?hunt)/i);
  });
});

describe("only what was sent", () => {
  it("no severity: no column, tile, filter or colour, and nothing is guessed", () => {
    const html = draw([row("a", { title: "One", "detail.owner": "x" }), row("b", { title: "Two", "detail.owner": "y" }), row("c", { title: "Three" })]);
    expect(html).not.toMatch(/severity|unrated|critical|Open\b/i);
    expect(html).toContain("not sent");
  });
  it("one value: no bar, no chart, no filter", () => {
    const s = shape(Array.from({ length: 20 }, (_, i) => row(`x${i}`, { title: `T${i}`, severity: "high", "detail.type": "same" })));
    expect(leadOf(s)).toMatchObject({ marks: [{ value: "high", n: 20 }], whole: false });
    expect(chartsOf(s, leadOf(s))).toEqual([]);
    expect(filtersOf(s)).toEqual({ row: [], more: [] });
    expect(labels(s)).toEqual(["Title", "Severity"]);
  });
  it("all different, or sent for few: no chart", () => {
    const s = shape(Array.from({ length: 20 }, (_, i) => row(`x${i}`, { title: `T${i}`, "detail.type": `kind ${i}`, ...(i < 6 ? { "detail.category": i % 2 ? "a" : "b" } : {}) })));
    expect(chartsOf(s, null)).toEqual([]);
  });
  it("a value nobody has under the filters stays a filter choice, and is no tile and no bar", () => {
    const s = shape(many(400), { where: ["detail.type:is:open port", "detail.port:is:443"] });
    expect(s.matching).toBe(0);
    expect(leadOf(s)).toBeNull();
    expect(filtersOf(s).row.map((p) => p.field.key)).toContain("severity");
    expect(chartsOf(s, null)).toEqual([]);
  });
  it("the layout stands still while filters change", () => {
    const rows = latest("sample-firewall").rows;
    const [a, b] = [shape(rows), shape(rows, { where: ["severity:is:critical"] })];
    expect(labels(b)).toEqual(labels(a));
    expect(row1(b)).toEqual(row1(a));
  });
  it("severity sent for some only: says for how many, draws no bar of the whole", () => {
    const rows = many(20).map((r, i) => (i < 5 ? { ...r, fields: Object.fromEntries(Object.entries(r.fields).filter(([k]) => k !== "severity")) } : r));
    expect(draw(rows)).toContain("Severity was sent for 15 of 20.");
    expect(leadOf(shape(rows))?.whole).toBe(false);
  });
  it("the word fixed is never on the page unless the tool sent it", () => {
    for (const t of Object.values(T)) for (const r of t.runs) expect(draw(r.rows.slice(0, 60), {}, { record: record(r.result) })).not.toMatch(/\bfixed\b/i);
    expect(draw([row("a", { title: "T", "detail.status": "fixed" }), row("b", { title: "U", "detail.status": "new" })])).toMatch(/>Fixed<|>fixed</);
  });
});

describe("a run without results", () => {
  const none = shape([]);
  const said = (state: string, n: number | null = null) => nothingText(none, record(null, { findings_sent: { state, said: n } }));
  it("never looks clean: 0 is only said when the tool counted 0", () => {
    expect(said("none")).toBe("This run sent no results");
    expect(nothingText(none, record({ kind: "dast", scan_id: "9f86" }))).toBe("This run sent no results");
    expect(said("zero")).toBe("0 findings, as the tool counted them");
    expect(said("said_only", 7)).toBe("The tool reported 7 findings and sent none of them");
    expect(said("hidden")).toMatch(/can't see whether it gave a count/);
    const html = draw([], {}, { record: record({ kind: "dast" }) });
    expect(html).toContain("This run sent no results");
    expect(html).not.toMatch(/\b0 findings|--ar-ok|data-chart/);
  });
  it("hidden, going and filtered out are three different things", () => {
    expect(nothingText({ ...none, runs_hidden: true }, null)).toMatch(/hidden from you/);
    expect(nothingText({ ...none, run: { state: "going" } as never }, null)).toBe("Nothing sent yet");
    expect(nothingText(shape(many(3), { q: "zzz" }), null)).toBe("No finding fits the filters");
  });
  it("a list that came only with the end of the run is shown as it came", () => {
    const r = record(null, { findings_sent: { state: "in_finish", said: 1 } });
    r.numbers = { state: "sent", fields: [{ key: "issues", label: "Issues", kind: "list", like_findings: true, value: [{ name: "Old <b>TLS</b>", ok: false }] }] };
    const html = draw([], {}, { record: r });
    expect(html).toContain("1 finding came only with the end of the run");
    expect(html).toContain("Old &lt;b&gt;TLS&lt;/b&gt;");
  });
  it("what the run returned may be hidden, and is then not 'none'", () => {
    const r = record(null);
    r.numbers = { state: "hidden" };
    expect(draw(licences(), {}, { record: r })).toContain("You can’t see the figures the tool reported.");
  });
  it("the tool's own numbers: what it counted first, ids and times left to the list", () => {
    const own = runTiles(record(T["sample-firewall"].runs[0].result)).map((f) => f.key);
    expect(own.slice(0, 2)).toEqual(["rules", "rules_with_findings"]);
    expect(own).not.toContain("export_id");
    // What it says it filed isn't what arrived: it stays in the list of all it reported.
    expect(own).not.toContain("findings_filed");
    expect(numbersOf(T["sample-firewall"].runs[0].result).fields?.map((f: { key: string }) => f.key)).toContain("findings_filed");
  });
});

describe("what real scans showed", () => {
  const scan = (more: (i: number) => Record<string, unknown> = () => ({}), n = 8) =>
    Array.from({ length: n }, (_, i) => ({ id: `s-${i}`, run: "r", at: "2026-12-24T08:00:00Z", cut: [], status: null, seen: { runs: 1, filings: 1, first: "2026-12-24T08:00:00Z", last: "2026-12-24T08:00:00Z", again: false },
      fields: { title: `Weak spot in app/part${i % 3}.py:${i + 1}`, severity: i % 2 ? "high" : "medium", summary: `Summary number ${i}`, "detail.file": `app/part${i % 3}.py`, "detail.line_start": i + 1, "detail.weakness": i % 4 ? "Weak spot" : "weak spot", "detail.cwe": `CWE-${20 + (i % 3)}`, ...more(i) } }));
  it("a field the title repeats has no column, and the summary stands under a title many share", () => {
    const s = shape(scan());
    const said = inTitle(scan() as never, s.fields);
    expect([...said.keys].sort()).toEqual(["detail.file", "detail.weakness"]);
    expect(columnsOf(s, said.keys).map((f) => f.key)).toEqual(["title", "severity", "detail.cwe"]);
    expect(choosable(s).map((f) => f.key)).toContain("detail.file");
    expect(draw(scan())).toContain("Summary number 3");
    // A title of its own words keeps its columns and stands alone.
    expect(inTitle(latest("sample-firewall").rows, shape(latest("sample-firewall").rows).fields)).toMatchObject({ plain: false });
  });
  it("whether a weakness was proven at runtime is a column, a filter and a count", () => {
    const results = ["proven", "not proven", "not tried"];
    const rows = scan((i) => ({ "detail.runtime_result": results[i % 3], "detail.runtime_request": "GET /search?q=<script>alert(1)</script>\n\nx", "detail.runtime_reason": `Because ${i}` }));
    const s = shape(rows);
    expect(columnsOf(s).slice(0, 3).map((f) => f.key)).toEqual(["title", "severity", "detail.runtime_result"]);
    expect(filtersOf(s).row.map((p) => p.field.key).slice(0, 2)).toEqual(["severity", "detail.runtime_result"]);
    expect(chartsOf(s, leadOf(s))[0].marks.map((m) => [m.value, m.n])).toEqual([["proven", 3], ["not proven", 3], ["not tried", 2]]);
    const html = draw(rows);
    for (const word of ["Proven", "Not proven", "Not tried"]) expect(html).toContain(word);
    expect(html).not.toContain("<script");
  });
  it("the first part of a scan in two runs points at the other part", () => {
    const half = { ...record(null, { findings_sent: { state: "none", said: null }, checked: { state: "partial", cap: null } }), together: [{ id: "r2", at: "", state: "finished", kind: "dast", by: "scan_id" }] } as RunRecord;
    const none = { sent: false, matching: 0, selection: "run", run: null } as never;
    expect(nothingText(none, half)).toContain("The rest is in the related run above");
    expect(nothingText(none, { ...half, together: [] })).toBe("This run sent no results");
  });
  it("also with few findings, and when none could be tried", () => {
    const s = shape(scan(() => ({ "detail.runtime_result": "not tried" }), 3));
    expect(columnsOf(s).map((f) => f.key)).toContain("detail.runtime_result");
    expect(filtersOf(s).row.map((p) => p.field.key)).toContain("detail.runtime_result");
    expect(chartsOf(s, leadOf(s)).map((c) => c.marks)).toEqual([[{ value: "not tried", n: 3 }]]);
  });
});

describe("proven in an earlier run", () => {
  const proven = { run: "r-old", at: "2026-12-12T21:00:00Z" };
  const base = { id: "p-1", run: "r", at: "2026-12-24T08:00:00Z", cut: [], status: null, seen: { runs: 2, filings: 2, first: "2026-12-12T08:00:00Z", last: "2026-12-24T08:00:00Z", again: false }, fields: { title: "Weak spot", severity: "high", "detail.runtime_result": "not proven" } };
  const day = stamp(proven.at).replace(/,.*$/, "");
  it("stands beside the newest result in the table, as a button of its own", () => {
    const html = draw([{ ...base, proven_on: proven }]);
    expect(html).toContain(`Proven on ${day}`);
    expect(html).toContain("Not proven");
    // No button inside another.
    expect(html).not.toMatch(/<button[^>]*>((?!<\/button>)[\s\S])*?<button/);
    expect(draw([base])).not.toContain("Proven on");
  });
  it("in the finding's window too, also when the newest run sent no result", () => {
    const say = (fields: Record<string, unknown>) => renderToStaticMarkup(createElement(FindingFields, { row: { ...base, fields, proven_on: proven } as never, fields: shape([base]).fields, onRun() {} }));
    expect(say(base.fields)).toMatch(new RegExp(`Runtime result[^]*Not proven[^]*Proven on ${day}`));
    expect(say({ title: "Weak spot" })).toMatch(new RegExp(`Not sent[^]*Proven on ${day}`));
  });
  it("pressing it names the run that proved it", () => {
    const asked: string[] = [];
    const button = ProvenOn({ row: { proven_on: proven }, onRun: (r) => asked.push(r) }) as { props: { onClick: () => void } };
    button.props.onClick();
    expect(asked).toEqual(["r-old"]);
  });
});

describe("the same capitals everywhere, and one count of the findings", () => {
  it("plain words are written like labels; what may be code stays as it was sent", () => {
    expect(["unused", "admin_port_exposed", "broad source", "Shadowed"].map((v) => wordText(v, { label: "Check" }))).toEqual(["Unused", "Admin port exposed", "Broad source", "Shadowed"]);
    for (const v of ["group-partners", "tcp", "dast", "web-1", "db_01", "CWE-89", "camelCase"]) expect(wordText(v, { label: "Check" })).toBe(v);
    expect(wordText("any", { label: "Sources" })).toBe("any");
    expect(wordText("srv_files", { label: "Host" })).toBe("srv_files");
    expect(valueText({ key: "detail.layers", label: "Layers", kind: "list" }, "any")).toBe("any");
  });
  it("the tool's own count of its findings, all or of one severity, never stands beside ours", () => {
    const f = (key: string, label: string) => ({ key, label, kind: "number", value: 0 });
    const r = record(null);
    r.numbers = { state: "sent", fields: [f("filed", "Findings filed"), f("total_findings", "Total findings"), f("critical", "Critical"), f("high_findings", "High findings"), f("rules", "Rules"), f("rules_with_findings", "Rules with findings")] } as never;
    expect(runTiles(r).map((x) => x.key)).toEqual(["rules", "rules_with_findings"]);
    expect(draw(licences(), {}, { record: r })).toContain("All it reported (6)");
  });
});

describe("careless and hostile data", () => {
  it("markup is text, in the table and in the finding", () => {
    const html = draw(nasty()) + nasty().map((r) => renderToStaticMarkup(createElement(FindingFields, { row: r as never, fields: shape(nasty()).fields }))).join("");
    expect(html).not.toMatch(/<script|<img|<b>send/);
    expect(html).toContain("&lt;script&gt;");
  });
  it("only a plain https address is a link, and it carries nothing along", () => {
    const html = nasty().map((r) => renderToStaticMarkup(createElement(FindingFields, { row: r as never, fields: shape(nasty()).fields }))).join("");
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(html).toMatch(/href="https:\/\/ok\.example\.com\/a"[^>]*rel="noopener noreferrer"/);
    expect(html).toContain("not opened");
  });
  it("long text is cut in the table and whole in the finding", () => {
    const s = shape(nasty());
    expect(draw(nasty())).not.toContain("A".repeat(700));
    expect(renderToStaticMarkup(createElement(FindingFields, { row: nasty()[4] as never, fields: s.fields }))).toContain("x".repeat(900));
    expect(columnsOf(s).map((f) => f.key)).not.toContain("detail.note");
  });
  it("a number in one finding and text in another stay as they were sent", () => {
    const f = shape(nasty()).fields.find((x) => x.key === "detail.port")!;
    expect(f.mixed).toBe(true);
    expect(valueText(f, "22")).toBe("22");
  });
  it("names such as toString and __proto__ are plain names; a missing title is the id", () => {
    const html = draw(nasty());
    expect(html).toContain("n-3");
    expect(renderToStaticMarkup(createElement(FindingFields, { row: nasty()[0] as never, fields: [] }))).toContain("ToString");
    expect(toneOf("constructor")).toBe("neutral");
  });
  it("300 fields: six columns, five filters, all of them in the lists", () => {
    const s = shape(wide());
    expect(columnsOf(s)).toHaveLength(6);
    expect(filtersOf(s).row).toHaveLength(5);
    expect(choosable(s)).toHaveLength(300);
    expect(draw(wide()).length).toBeLessThan(120_000);
    expect(draw(wide(), { most: 200 })).toContain("Columns");
  });
  it("0, 1 and 10,000 findings: one page is drawn, the counts are the service's", () => {
    expect(draw([])).toContain("This run sent no results");
    expect(draw([row("a", { title: "Only one", severity: "low", "detail.type": "x" })])).toMatch(/Only one/);
    const html = draw(many());
    expect(html).toContain("1–25 of 10000 findings");
    expect(html).toContain("2,500");
    expect(html).toContain("10,000");
    expect(html.match(/>Finding \d+</g)).toHaveLength(25);
  });
  it("a failed read again keeps the picture and says so", () => {
    const html = draw(licences(), {}, { error: "The service did not answer." });
    expect(html).toContain("could not be read again");
    expect(html).toContain("package-alpha-0");
  });
});

describe("words, filters, sorting", () => {
  it("ports, ids and rule numbers are not grouped; counts are", () => {
    const f = (label: string) => ({ key: "k", label });
    expect(numberText(3389, f("Port"))).toBe("3389");
    expect(numberText(1040, f("Rule number"))).toBe("1040");
    expect(numberText(1204, f("Hit count"))).toBe("1,204");
    expect(numberText(0.7, { key: "confidence", label: "Confidence" })).toBe("70%");
  });
  it("a yes or no on top stands with the name of its field", () => {
    const html = draw(Array.from({ length: 8 }, (_, i) => row(`x${i}`, { title: `T${i}`, "detail.allowed": i > 2 })));
    expect(html).toContain("Allowed: yes");
    expect(html).toContain("Allowed: no");
  });
  it("known words keep the console's colours, others are neutral", () => {
    expect([toneOf("confirmed"), toneOf("unconfirmed"), toneOf("replace")]).toEqual(["err", "neutral", "neutral"]);
    expect(labelOf("detail.asset.host")).toBe("Asset host");
  });
  it("either within one field, and nothing else is touched", () => {
    const f: Filters = { ...NO_FILTERS, where: ["a:is:1:2", "b:not:x"], q: "word" };
    const both = toggle(f, "a", "3");
    expect(chosenOf(both, "a")).toEqual(["1:2", "3"]);
    expect(chosenOf(toggle(both, "a", "1:2"), "a")).toEqual(["3"]);
    expect(choose(both, "a", []).where).toEqual(["b:not:x"]);
    expect(filterCount(both)).toBe(3);
    expect(without(both, "b").where).not.toContain("b:not:x");
    expect(f.where).toHaveLength(2);
  });
  it("from and to, and a day is the reader's whole day", () => {
    const f = setRange(NO_FILTERS, "n", { from: "5", to: "9" });
    expect(f.where).toEqual(["n:from:5", "n:to:9"]);
    expect(rangeOf(setRange(f, "n", { from: "", to: "9" }), "n")).toEqual({ from: "", to: "9" });
    expect([momentOf("2026-12-24", false), momentOf("2026-12-24", true)]).toEqual(["2026-12-24T00:00:00.000Z", "2026-12-24T23:59:59.999Z"]);
    expect(momentOf("", true)).toBe("");
  });
  it("every filter the layout can make comes back from the address as it was", () => {
    let f = choose(NO_FILTERS, "detail.a%2Eb%3Ac", ["x:y z", "50% & more=1", "名前"]);
    f = setRange(f, "detail.released", { from: momentOf("2026-12-01", false), to: momentOf("2026-12-24", true) });
    f = { ...setRange(f, "detail.cvss", { from: "7.5", to: "" }), q: "a+b #1 & c" };
    const place = { ...placeOf("tool=t&run=r"), filters: f };
    expect(placeOf(searchOf(place)).filters).toEqual(f);
  });
  it("a severity in a tool's own words stands after the known ones", () => {
    expect(leadOf(shape(nasty()))?.marks.map((m) => m.value)).toEqual(["HIGH", "low", "catastrophic"]);
  });
  it("a filter without a button still shows and can be taken off", () => {
    const s = shape(licences());
    expect(filterText(s, [{ key: "detail.verdict", op: "not", value: "keep" }])).toBe("Verdict is not Keep");
    expect(draw(licences(), { where: ["detail.gone:is:a b"] }, { filters: { ...NO_FILTERS, where: ["detail.gone:is:a b"] } })).toContain("Gone is a b");
  });
  it("a heading sorts worst and biggest first, words from A, then the other way", () => {
    const s = shape(many(20));
    const f = (k: string) => s.fields.find((x) => x.key === k)!;
    expect(nextSort("", f("severity"))).toBe("-severity");
    expect(nextSort("-severity", f("severity"))).toBe("severity");
    expect(nextSort("-severity", f("detail.host"))).toBe("detail.host");
    expect(nextSort("detail.host", f("detail.host"))).toBe("-detail.host");
  });
  it("Saros's own link to the filing call is not evidence; one finding is read in either wrapping", () => {
    const e = [{ run: "r", entry: "r#1", label: "x" }];
    expect(citedEvidence({ evidence: e, evidence_cited: false })).toEqual([]);
    expect(citedEvidence({ evidence: e, evidence_cited: true })).toEqual(e);
    expect(rowOf(row("a", { title: "x" }))?.id).toBe("a");
    expect(rowOf({ finding: row("a", { title: "x" }) })?.id).toBe("a");
    expect(rowOf(null)).toBeNull();
  });
});
