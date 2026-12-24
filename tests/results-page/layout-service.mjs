/**
 * A small copy of what the service answers for the Results page (night contract, parts 3a, 3b, 4), worked out from rows, for the layout's
 * tests and for looking at it. The rules for kinds follow results/shape.py. INVENTED DATA ONLY.
 * `PORT=0 node tests/results-page/layout-service.mjs` serves it and prints its address. Not part of the console.
 */
import { readFileSync } from "node:fs";
import { createServer } from "node:http";

const LADDER = ["critical", "severe", "very high", "high", "major", "medium", "moderate", "minor", "low", "very low", "informational", "info", "none"];
const UPPER = new Set(["cwe", "cve", "cvss", "url", "ip", "id", "owasp", "mitre", "api", "http", "tls", "dns", "sql", "uri", "nat", "https", "ssl", "os", "ttp", "ioc", "acl", "vlan", "sla", "cpe", "mac", "poc"]);
const LABELS = { "saros.status": "Status in Saros", "saros.first_seen": "First seen", "saros.last_seen": "Last seen", "saros.runs": "Seen in runs" };
const PROSE = ["title", "summary", "recommendation"];
const DATE = /^[12]\d{3}-\d\d-\d\d([T ]\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:?\d\d)?)?$/;
const CODE = /^([a-z0-9]{2,10}:)?(?=.*\d)[0-9a-fA-F-]{16,}$/;
const IDENTIFIES = /(^|_)(id|uid|uuid|guid|hash|digest|fingerprint|checksum)$|[a-z](Id|ID)$/;
const NOT_COUNTED = /(^|_)(id|ms|s|secs?|seconds|minutes|time|timing|duration|cap|limit|max|version|port|year|tokens?|retries)$|Id$/i;

const partsOf = (key) => key.split(".").map((p) => p.replace(/%3A/g, ":").replace(/%2E/g, ".").replace(/%25/g, "%"));
export function labelOf(key) {
  if (LABELS[key]) return LABELS[key];
  const parts = partsOf(key);
  const words = (parts[0] === "detail" && parts.length > 1 ? parts.slice(1) : parts).flatMap((p) => p.replace(/([a-z0-9])([A-Z])/g, "$1 $2").split(/[_\-\s]+/)).filter(Boolean).map((w) => (UPPER.has(w.toLowerCase()) ? w.toUpperCase() : w === w.toUpperCase() ? w : w.toLowerCase()));
  const text = words.join(" ") || key;
  return text[0].toUpperCase() + text.slice(1);
}
export const valueOf = (row, k) => (k === "saros.status" ? row.status : k === "saros.runs" ? row.seen.runs : k === "saros.first_seen" ? row.seen.first : k === "saros.last_seen" ? row.seen.last : Object.hasOwn(row.fields, k) ? row.fields[k] : undefined);
const sent = (v) => v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && !v.length);
const items = (v) => (Array.isArray(v) ? v : [v]).map((x) => (typeof x === "object" && x !== null ? JSON.stringify(x) : String(x)));

export function passes(row, wheres, q, but) {
  if (q && !JSON.stringify(row.fields).toLowerCase().includes(q.toLowerCase())) return false;
  const either = new Map();
  for (const text of wheres) {
    const [, key, op, x] = /^([^:]+):([a-z]+):([\s\S]*)$/.exec(text);
    if (key === but) continue;
    const v = valueOf(row, key);
    const has = sent(v);
    const n = typeof v === "number" ? [v, Number(x)] : [Date.parse(v), Date.parse(x)];
    if (op === "is") either.set(key, either.get(key) || (has && items(v).includes(x)));
    else if (op === "not" ? has && items(v).includes(x) : op === "has" ? !has || !items(v).some((i) => i.toLowerCase().includes(x.toLowerCase())) : op === "set" ? !has : op === "unset" ? has : op === "from" ? !(n[0] >= n[1]) : !(n[0] <= n[1])) return false;
  }
  return [...either.values()].every(Boolean);
}

function kindOf(key, vs, distinct) {
  const types = new Set(vs.map((v) => (Array.isArray(v) ? "list" : typeof v)));
  if (types.size > 1) return { kind: "text", mixed: true };
  if (types.has("list")) return { kind: "list", of: vs.flat().some((x) => typeof x === "object") ? "records" : "words" };
  if (types.has("boolean")) return { kind: "yesno" };
  if (types.has("number")) return { kind: "number", min: vs.reduce((a, b) => Math.min(a, b)), max: vs.reduce((a, b) => Math.max(a, b)) };
  if (types.has("object")) return { kind: "data" };
  const long = vs.some((v) => v.length > 200 || v.includes("\n"));
  if (PROSE.includes(key)) return { kind: "text", ...(long ? { long } : {}) };
  if (vs.every((v) => DATE.test(v))) return { kind: "date", min: [...vs].sort()[0], max: [...vs].sort().at(-1) };
  if (vs.every((v) => /^https?:\/\/\S+$/i.test(v))) return { kind: "link" };
  const name = partsOf(key).at(-1).toLowerCase();
  if (!long && ((["file", "path", "filepath", "filename", "location", "source_file"].includes(name) && vs.every((v) => /[./\\]/.test(v) || !v.includes(" "))) || vs.every((v) => /^[^\s:][^\n:]*\.[A-Za-z0-9]{1,8}:\d+(:\d+)?$/.test(v)))) return { kind: "place" };
  if (key === "severity" || key === "saros.status") return { kind: "word" };
  if (long) return { kind: "text", long };
  if (IDENTIFIES.test(partsOf(key).at(-1)) || vs.some((v) => CODE.test(v))) return { kind: "text" };
  return { kind: (distinct * 2 <= vs.length || distinct <= 12) && vs.every((v) => v.length <= 40 && v.split(" ").length <= 4) ? "word" : "text" };
}

export function shapeOf(rows, { where = [], q = "", selection = "run", run = null, tool = { id: "tool", name: "Tool", test_app: false }, most = 400, ...more } = {}) {
  const matching = rows.filter((r) => passes(r, where, q));
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r.fields).filter((k) => sent(r.fields[k]))))];
  if (rows.some((r) => r.status)) keys.push("saros.status");
  if (selection === "all" && rows.length) keys.push("saros.first_seen", "saros.last_seen", "saros.runs");
  const fields = keys.map((key) => {
    const vs = rows.map((r) => valueOf(r, key)).filter(sent);
    const all = new Set(vs.flatMap(items));
    const kind = kindOf(key, vs, all.size);
    let values = null;
    if (all.size <= 200 && [...all].every((v) => v.length <= 100) && !PROSE.includes(key) && kind.kind !== "data" && kind.of !== "records" && !(kind.kind === "text" && kind.long)) {
      const n = new Map([...all].map((v) => [v, 0]));
      for (const r of rows) if (passes(r, where, q, key) && sent(valueOf(r, key))) for (const v of new Set(items(valueOf(r, key)))) n.set(v, n.get(v) + 1);
      values = [...n].map(([value, c]) => ({ value, n: c })).sort((a, b) => b.n - a.n || (a.value < b.value ? -1 : 1));
    }
    const ranked = Boolean(values?.length) && values.every((v) => LADDER.includes(v.value.toLowerCase()));
    if (ranked) values.sort((a, b) => LADDER.indexOf(a.value.toLowerCase()) - LADDER.indexOf(b.value.toLowerCase()));
    if (kind.mixed && values) kind.kind = "word";
    return { key, label: labelOf(key), by: key.startsWith("saros.") ? "saros" : "tool", rows: vs.length, matching: matching.filter((r) => sent(valueOf(r, key))).length, distinct: kind.of === "records" ? null : Math.min(all.size, 1001), values, ...(ranked ? { ranked } : {}), ...kind };
  });
  const numbers = new Set(fields.filter((f) => f.kind === "number").map((f) => f.key));
  for (const f of fields) {
    const above = f.key.slice(0, f.key.lastIndexOf(".") + 1);
    const line = f.kind === "place" && ["line", "line_start", "start_line", "line_number", "lineno", "startline", "linestart"].map((n) => above + n).find((k) => numbers.has(k));
    if (line) f.line = line;
  }
  const at = (f) => (f.key.startsWith("saros.") ? 5 : f.key === "title" ? 0 : f.key === "severity" ? 1 : f.key === "summary" ? 3 : f.key === "recommendation" ? 4 : 2);
  fields.sort((a, b) => at(a) - at(b) || b.rows - a.rows || (a.key < b.key ? -1 : 1));
  return { tool, run, selection, total: rows.length, matching: matching.length, sent: rows.length > 0, sent_ever: true, fields: fields.slice(0, most), fields_more: Math.max(0, fields.length - most), ...more };
}

export function pageOf(rows, { where = [], q = "", sort = "-saros.last_seen", page = 1, limit = 25, ...more } = {}) {
  const fits = rows.filter((r) => passes(r, where, q));
  const key = sort.replace(/^-/, "");
  const down = sort.startsWith("-") ? -1 : 1;
  const by = (r) => { const v = valueOf(r, key); const s = typeof v === "string" ? LADDER.indexOf(v.toLowerCase()) : -1; return s >= 0 ? LADDER.length - s : v; };
  const sorted = [...fits].sort((a, b) => { const [x, y] = [by(a), by(b)]; return !sent(x) ? 1 : !sent(y) ? -1 : x < y ? -down : x > y ? down : 0; });
  const { tool, run, selection, total, matching, sent: any, sent_ever, runs_hidden } = shapeOf(rows, { where, q, ...more });
  return { tool, run, selection, total, matching, sent: any, sent_ever, runs_hidden, page, pages: Math.max(1, Math.ceil(fits.length / limit)), limit, sort, rows: sorted.slice((page - 1) * limit, page * limit) };
}

/** What a run returned, as part 4 lists it. */
export function numbersOf(result) {
  if (!result) return { state: "none" };
  const flat = (o, above = "") => Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" && !Array.isArray(v) ? flat(v, `${above}${k}.`) : sent(v) ? [[above + k, v]] : []));
  return { state: "sent", fields: flat(result).map(([key, value]) => ({ key, label: labelOf(key), value, ...(typeof value === "boolean" ? { kind: "yesno" } : typeof value === "number" ? { kind: "number", ...(key.split(".").some((p) => NOT_COUNTED.test(p)) ? {} : { count: true }) } : Array.isArray(value) ? { kind: "list", of: "words" } : { kind: "text" }) })) };
}

/* ── data ── */

const sample = (name) => JSON.parse(readFileSync(new URL(`./layout-samples/${name}.json`, import.meta.url), "utf8"));
const seen = (at, runs = 1) => ({ runs, filings: runs, first: at, last: at, again: false });
const AT = "2026-12-23T08:00:00.000Z";
export const row = (id, fields, more = {}) => ({ id, run: "run-1", at: AT, fields, cut: [], seen: seen(AT), status: null, ...more });
const made = (id, name, rows, result = null) => ({ tool: { id, name, test_app: false }, runs: [{ run: { id: `${id}-1`, at: AT, started: AT, ended: AT, seconds: 90, state: "finished", waiting: false, started_by: null, findings: rows.length || null, documents: null, findings_sent: { state: rows.length ? "sent" : "none", said: null }, labels: null }, result, rows: rows.map((r) => ({ ...r, run: `${id}-1` })) }] });

/** A kind of result nobody has built a page for: licences of packages. No severity is sent. */
export const licences = () =>
  Array.from({ length: 34 }, (_, i) =>
    row(`lic-${i}`, {
      title: `package-${["alpha", "beta", "gamma", "delta"][i % 4]}-${i}`,
      "detail.licence": ["MIT", "GPL-3.0", "Apache-2.0", "MIT", "unknown"][i % 5],
      "detail.allowed": i % 5 !== 1,
      "detail.verdict": ["keep", "replace", "ask legal"][i % 3],
      "detail.used_by": [["shop", "admin"], ["shop"], ["mobile"]][i % 3],
      "detail.released": `2026-${String(1 + (i % 9)).padStart(2, "0")}-14`,
      "detail.homepage": `https://packages.example.com/p/${i}`,
      "detail.downloads": 1200 * (i + 1),
    }),
  );

/** Everything a careless or hostile tool could send. */
export const nasty = () => [
  row("n-1", { title: "<img src=x onerror=alert(1)>", severity: "catastrophic", "detail.homepage": "https://ok.example.com/a", "detail.payload": "<script>alert('x')</script>\nGET / HTTP/1.1", "detail.port": 22, "detail.__proto__": "x", "detail.toString": "y" }),
  row("n-2", { title: "A".repeat(4000), severity: "HIGH", "detail.homepage": "https://user:pass@evil.example/", "detail.port": "ssh", "detail.steps": [{ step: 1, note: "open" }, { step: 2, note: "<b>send</b>" }], "detail.owner": "Ünïcödé 名前 🔥" }, { cut: ["title"], status: "accepted" }),
  row("n-3", { "detail.homepage": "http://plain.example/", "detail.tree": { a: { b: [1, { c: 2 }] } }, "detail.a%2Eb%3Ac": "dots", "detail.tags": Array.from({ length: 300 }, (_, i) => `tag-${i}`) }, { run: null, seen: { ...seen(AT), runs: 0 } }),
  row("n-4", { title: "Same title", severity: "low", "detail.empty": "", "detail.none": null }),
  row("n-5", { title: "Same title", severity: "low", "detail.note": "x".repeat(900) }),
];
export const wide = () => Array.from({ length: 12 }, (_, i) => row(`w-${i}`, { title: `Wide ${i}`, ...Object.fromEntries(Array.from({ length: 300 }, (_, k) => [`detail.field_${k}`, k % 3 ? `value ${(i + k) % 4}` : i * k])) }));
export const many = (n = 10_000) => Array.from({ length: n }, (_, i) => row(`m-${i}`, { title: `Finding ${i}`, severity: ["critical", "high", "medium", "low"][i % 4], "detail.host": `host-${i % 700}`, "detail.type": ["open port", "old version", "weak cipher"][i % 3], "detail.port": [22, 443, 3389][i % 3] }));

/** A scan with results, then a second run of another kind of the same scan that sent nothing and no count. */
const twoScans = () => {
  const t = made("two-scans", "Scanner that runs twice", many(9));
  const [one] = t.runs;
  one.run.labels = { kind: "sast", ids: { scan_id: "9f86d081" } };
  const at = "2026-12-23T09:00:00.000Z";
  t.runs.push({ run: { ...one.run, id: "two-scans-2", at, started: at, ended: at, findings: null, findings_sent: { state: "none", said: null }, labels: { kind: "dast", ids: { scan_id: "9f86d081" } } }, result: null, rows: [] });
  return t;
};

/** The samples and the invented ones, by tool id, as `{tool, runs: [{run, result, rows}]}`. */
export const tools = () => ({
  ...Object.fromEntries(["sast", "pentest", "firewall", "threat-hunting"].map((n) => { const s = sample(n); return [s.tool.id, s]; })),
  "licence-check": made("licence-check", "Licence check", licences(), { packages: 34, sources: 3 }),
  "two-scans": twoScans(),
  nasty: made("nasty", "Careless tool", nasty()),
  wide: made("wide", "Tool with 300 fields", wide()),
  many: made("many", "Tool with 10,000 findings", many()),
});

/** Each finding of a tool once, newest first. The samples carry `seen`, and their own key is the title and place. */
export function allRows(t) {
  const out = new Map();
  for (const r of [...t.runs].reverse().flatMap((x) => x.rows)) { const k = t.tool.id.startsWith("sample-") ? JSON.stringify([r.fields.title, r.fields["detail.file"], r.fields["detail.hosts"]]) : r.id; if (!out.has(k)) out.set(k, r); }
  return [...out.values()];
}
const runObject = (r) => ({ findings_sent: { state: r.rows.length ? "sent" : "none", said: r.result?.findings ?? null }, labels: { kind: r.input?.kind ?? null, ids: {} }, ...r.run });

/* ── the service ── */

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const T = tools();
  const SESSION = { signedIn: true, sso: true, mode: "sso", via: "oidc", canSignOut: true, sub: "u-1", name: "Ana Example", email: "ana@example.com", initials: "AE", roles: ["platform_admin"], appRoles: [], permissions: ["view", "start", "steer", "approve", "operate", "manage", "identity", "administer", "request", "audit"], reads: ["view", "runs", "content", "findings"], scopedPermissions: {}, disabled: false, expiresAt: null, accent: false, accessHelp: null };
  const ref = (r) => (r ? { id: r.run.id, at: r.run.at, state: r.run.state } : null);
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    const q = url.searchParams;
    const send = (status, body, head = {}) => { res.writeHead(status, { "content-type": "application/json", ...head }); res.end(JSON.stringify(body)); };
    if (url.pathname === "/api/auth/session") return send(200, SESSION);
    if (url.pathname === "/api/results/tools")
      return send(200, { tools: Object.values(T).map((t) => { const runs = [...t.runs].sort((a, b) => b.run.at.localeCompare(a.run.at)); return { ...t.tool, kind: "agent", use_cases: [], retired: null, runs: runs.length, findings: allRows(t).length || null, documents: null, latest_run: ref(runs[0]), latest_finished: ref(runs.find((r) => r.run.state === "finished")), latest_with_results: ref(runs.find((r) => r.rows.length)), last_result: runs[0].run.ended }; }), test_apps: { shown: false, count: 0 } });
    const one = /^\/api\/findings\/(.+)$/.exec(url.pathname);
    if (one) {
      const r = Object.values(T).flatMap((t) => t.runs.flatMap((x) => x.rows)).find((x) => x.id === decodeURIComponent(one[1]));
      if (!r) return send(404, { error: "no such finding" });
      return send(200, { id: r.id, run: r.run ?? "", agent: "sample", workload: "sample", title: r.fields.title ?? r.id, severity: r.fields.severity ?? null, status: r.status ?? "open", summary: r.fields.summary, evidence: [{ run: r.run, entry: `${r.run}#20`, label: "the finding.record call that recorded it", kind: "tool" }], evidence_cited: false, created_at: r.at, history: r.status ? [{ at: r.at, by: "Ana Example", from: "open", to: r.status, note: "Known and accepted until March." }] : [], seen: r.seen, filings: Array.from({ length: r.seen.filings }, (_, i) => ({ id: `${r.id}-${i}`, run: r.run, severity: r.fields.severity, at: i ? r.seen.first : r.seen.last })) });
    }
    const t = T[q.get("tool")];
    if (!url.pathname.startsWith("/api/results/")) return send(200, {});
    if (!t) return send(404, { error: "There is no such tool or run, or it isn't yours to see." });
    const at = q.get("run");
    const run = t.runs.find((r) => r.run.id === at);
    if (at && !run && at !== "all" && at !== "none") return send(404, { error: "There is no such tool or run, or it isn't yours to see." });
    const rows = at === "all" ? allRows(t) : (run?.rows ?? []);
    const ask = { where: q.getAll("where"), q: q.get("q") ?? "", selection: at === "all" || at === "none" ? at : "run", run: run ? runObject(run) : null, tool: t.tool };
    const door = url.pathname.slice("/api/results/".length);
    if (door === "runs") return send(200, { tool: t.tool, runs: t.runs.map(runObject).reverse(), total: t.runs.length, next: null, latest_finished: null, outside_runs: null });
    if (door === "run") return run ? send(200, { tool: t.tool, run: runObject(run), previous: null, next: null, numbers: numbersOf(run.result), error: run.error ? { state: "sent", text: run.error } : { state: "none" }, documents: [], together: [] }) : send(404, { error: "none" });
    if (door === "shape") return send(200, shapeOf(rows, ask));
    if (door === "rows") return send(200, pageOf(rows, { ...ask, sort: q.get("sort") || undefined, page: Number(q.get("page") ?? 1), limit: Number(q.get("limit") ?? 50) }));
    if (door === "finding") return send(200, t.runs.flatMap((r) => r.rows).find((r) => r.id === q.get("id")) ?? null);
    if (door === "export") return send(200, { findings: pageOf(rows, { ...ask, limit: 1e6 }).rows }, { "content-disposition": `attachment; filename="results.${q.get("format")}"` });
    send(404, { error: "no address" });
  });
  server.listen(Number(process.env.PORT ?? 0), "127.0.0.1", () => console.log(`http://127.0.0.1:${server.address().port}`));
}
