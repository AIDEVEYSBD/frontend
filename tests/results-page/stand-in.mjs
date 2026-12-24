/**
 * A stand-in for the service, for looking at the Results page before (and without) the real one: MADE-UP DATA ONLY, shaped
 * by night/pm/RESULTS-CONTRACT.md. `PORT=0 node tests/results-page/stand-in.mjs` prints its address. Not part of the console.
 *
 * `SAMPLES=<folder>` takes the findings and numbers of the first four tools from sast, pentest, firewall and
 * threat-hunting.json there (night/pm/samples, invented too, with the fields the real tools send).
 *
 * Run ids to try: scan-going (goes on, sends one more finding every 5 s, ends after two minutes), scan-empty (sent nothing),
 * scan-failed, and any other word for one that is not there.
 */
import { readFileSync } from "node:fs";
import { createServer } from "node:http";

const BORN = Date.now();
const H = 3_600_000;
const iso = (t) => new Date(t).toISOString();
let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = (a) => a[Math.floor(rnd() * a.length)];

const PERSON = (name) => ({ kind: "person", name, email: "", basis: "verified", note: "" });
const STARTERS = [PERSON("Ana Example"), PERSON("Ravi Sample"), { kind: "person", name: "Mia Mustermann", email: "", basis: "reported", note: "" }, { kind: "schedule", name: "Nightly", email: "", basis: "platform", note: "" }, { kind: null, name: "", email: "", basis: "not_reported", note: "" }];

const tool = (id, name, use, more = {}) => ({ id, name, kind: "agent", use_cases: use ? [{ id: `${id}-use`, name: use }] : [], test_app: false, retired: null, ...more });
const TOOLS = [tool("code-scanner", "Code scanner", "Code review"), tool("web-tester", "Web tester", "Penetration test"), tool("rule-reviewer", "Firewall rule reviewer", "Firewall review"), tool("log-hunter", "Log hunter", "Threat hunting"), tool("licence-check", "Licence check", "")];
const TEST = tool("demo-scanner", "Demo scanner", "", { test_app: true });

/* What each tool says of a finding: none is alike, and the last one is a kind nobody built a page for. */
const FILES = ["app/search.py", "app/login.py", "api/orders.ts", "lib/crypto/keys.go", "web/profile.tsx", "infra/bucket.tf", "app/reports/export_monthly_statement_builder.py"];
const MAKE = {
  "code-scanner": (i) => {
    const [title, cwe] = [["SQL injection in search", "CWE-89"], ["Password kept in the code", "CWE-798"], ["Output not escaped", "CWE-79"], ["Weak hash for tokens", "CWE-327"], ["Path taken from the request", "CWE-22"], ["Missing check on the owner", "CWE-862"]][i % 6];
    return { title, severity: ["critical", "high", "high", "medium", "medium", "low"][(i * 7) % 6], confidence: Math.round((0.55 + (i % 9) / 20) * 100) / 100, summary: "User text reaches the statement without being checked first.", recommendation: "Use a prepared statement.", "detail.file": FILES[i % FILES.length], "detail.line_start": 12 + i * 13, "detail.cwe": cwe, ...(i % 3 ? { "detail.language": ["python", "typescript", "go"][i % 3] } : {}), ...(i % 4 ? {} : { "detail.tags": ["auth", "db"].slice(0, 1 + (i % 2)) }) };
  },
  "web-tester": (i) => ({ title: ["Session stays valid after sign-out", "Order of another customer can be read", "Old TLS version accepted", "Error page shows a stack trace"][i % 4], severity: ["high", "critical", "medium", "low"][i % 4], "detail.asset.host": ["shop.example.test", "api.example.test"][i % 2], "detail.url": `https://${["shop", "api"][i % 2]}.example.test/v1/${["session", "orders/81", "", "debug"][i % 4]}`, "detail.cvss": [7.5, 9.1, 5.3, 3.1][i % 4], "detail.proven": i % 3 !== 0, "detail.method": ["GET", "POST"][i % 2], summary: "Seen twice in a row with two different accounts." }),
  "rule-reviewer": (i) => ({ title: `Rule ${1040 + i} is wider than needed`, "detail.rule_id": 1040 + i, "detail.source_zone": ["office", "partner", "guest"][i % 3], "detail.destination_zone": ["core", "dmz"][i % 2], "detail.port": [22, 443, 3389, 1521][i % 4], "detail.verdict": ["remove", "narrow", "keep"][i % 3], "detail.last_hit": iso(BORN - (i + 2) * 40 * H), recommendation: "Limit the source to the two jump hosts." }),
  "log-hunter": (i) => ({ title: ["Sign-ins from two countries within an hour", "New admin made at night", "Large upload to an unknown address"][i % 3], severity: ["high", "medium", "high"][i % 3], "detail.tactic": ["Initial access", "Persistence", "Exfiltration"][i % 3], "detail.events": 14 + i * 91, "detail.first_event": iso(BORN - i * 9 * H), "detail.accounts": [`user-${i % 5}`, "svc-backup"].slice(0, 1 + (i % 2)) }),
  "licence-check": (i) => ({ title: `package-${["alpha", "beta", "gamma", "delta"][i % 4]}`, "detail.licence": ["MIT", "GPL-3.0", "Apache-2.0"][i % 3], "detail.allowed": i % 3 !== 1, "detail.version": `${1 + (i % 4)}.${i % 7}.0` }),
};
MAKE["demo-scanner"] = MAKE["code-scanner"];
const LABEL = { "detail.cwe": "CWE", "detail.cvss": "CVSS", "detail.url": "Address" };
const label = (k) => LABEL[k] ?? k.replace(/^detail\./, "").replace(/[._]/g, " ").replace(/^./, (c) => c.toUpperCase());
const RANK = ["critical", "high", "medium", "low", "info"];

const NUMBERS = {}; // tool → what a finished run returned
if (process.env.SAMPLES) {
  const NAMES = { "code-scanner": ["sast", "SAST/DAST"], "web-tester": ["pentest", "Penetration testing"], "rule-reviewer": ["firewall", "Firewall rule review"], "log-hunter": ["threat-hunting", "Threat hunting"] };
  for (const t of TOOLS) {
    if (!NAMES[t.id]) continue;
    const [file, name] = NAMES[t.id];
    const { runs } = JSON.parse(readFileSync(`${process.env.SAMPLES}/${file}.json`, "utf8"));
    const rows = [...new Map(runs.flatMap((r) => r.rows).map((r) => [r.fields["detail.fingerprint"] ?? JSON.stringify([r.fields.title, r.fields["detail.rule_uid"]]), r.fields])).values()].slice(0, 50);
    Object.assign(t, { name, use_cases: [] });
    MAKE[t.id] = Object.assign((i) => rows[i % rows.length], { size: rows.length });
    NUMBERS[t.id] = runs[0].result;
  }
}

const RUNS = {};
const SENT = {}; // run → [finding number]
const many = { "code-scanner": 503, "web-tester": 9, "rule-reviewer": 4, "log-hunter": 21, "licence-check": 2, "demo-scanner": 3 };
for (const [t, n] of Object.entries(many)) {
  RUNS[t] = Array.from({ length: n }, (_, i) => {
    const at = BORN - 3 * H - i * (t === "code-scanner" ? 7 : 31) * H - Math.floor(rnd() * 50) * 60_000;
    const state = i === 0 ? "finished" : rnd() < 0.07 ? "failed" : rnd() < 0.03 ? "stopped" : "finished";
    const seconds = 40 + Math.floor(rnd() * 4000);
    const id = `run-${t.slice(0, 4)}-${String(n - i).padStart(4, "0")}`;
    const found = state !== "finished" ? [] : Array.from({ length: t === "rule-reviewer" ? 60 : 8 + Math.floor(rnd() * 9) }, (_, k) => k + Math.floor((n - i) / 6)).map((k) => k % (MAKE[t].size ?? 1e9)).filter((k, at, all) => all.indexOf(k) === at);
    SENT[id] = found;
    return { id, at: iso(at), started: iso(at + 2000), ended: iso(at + 2000 + seconds * 1000), seconds, state, waiting: false, saros_state: state, started_by: pick(STARTERS), findings: found.length || null, documents: state === "finished" && i % 2 === 0 ? 1 : null };
  });
}
const special = (id, back, more, found = []) => {
  const at = BORN - back;
  SENT[id] = found;
  return { id, at: iso(at), started: iso(at + 2000), ended: null, seconds: null, state: "going", waiting: false, saros_state: "running", started_by: STARTERS[0], findings: found.length || null, documents: null, ...more };
};
const GOING = special("scan-going", 9 * 60_000, {});
RUNS["code-scanner"].unshift(GOING);
RUNS["code-scanner"].splice(3, 0, special("scan-failed", 20 * H, { state: "failed", ended: iso(BORN - 20 * H + 95_000), seconds: 95 }));
RUNS["code-scanner"].splice(5, 0, special("scan-empty", 30 * H, { state: "finished", ended: iso(BORN - 30 * H + 300_000), seconds: 300 }));
for (const r of Object.values(RUNS)) r.sort((a, b) => b.at.localeCompare(a.at));
const live = () => {
  const n = Math.floor((Date.now() - BORN) / 5000);
  SENT["scan-going"] = Array.from({ length: Math.min(n, 24) }, (_, i) => (80 + i) % (MAKE["code-scanner"].size ?? 1e9)).filter((k, at, all) => all.indexOf(k) === at);
  GOING.findings = SENT["scan-going"].length || null;
  said(GOING);
  if (n >= 24 && GOING.state === "going") Object.assign(GOING, { state: "finished", saros_state: "done", ended: iso(BORN + 120_000), seconds: 660 });
};

/* scan-empty is the live test of a scan: it ended with no findings and no count, as its own kind. */
const said = (r) => {
  r.findings = r.findings || null;
  r.findings_sent = r.findings ? { state: "sent", said: null } : { state: "none", said: null };
  r.labels ??= r.id.startsWith("scan-") ? { kind: r.id === "scan-empty" ? "dast" : null, ids: r.id === "scan-going" ? {} : { scan_id: "s-1" } } : { kind: null, ids: {} };
  const scan = r.id.includes("code") || r.id.startsWith("scan-");
  const n = Number(r.id.replace(/\D/g, "")) || 1;
  r.about ??= scan ? { key: "repository", label: "Repository", value: `https://git.example.test/demo/${["shop", "portal", "billing"][n % 3]}.git` } : r.id.includes("rule") ? { key: "export_id", label: "Export id", value: `exp-${1000 + (n % 2)}` } : null;
  r.checked ??= r.id.includes("rule") ? { state: "cap", cap: 50 } : { state: scan && r.id.includes("code") && n % 5 === 1 ? "partial" : "not_said", cap: null };
  return r;
};
for (const r of Object.values(RUNS)) r.forEach(said);
const ref = (r) => (r ? { id: r.id, at: r.at, state: r.state } : null);
const refTool = (t) => ({ id: t.id, name: t.name, test_app: t.test_app });
const finished = (t) => RUNS[t].find((r) => r.state === "finished");
const no = (status, error, field) => ({ status, body: { error, ...(field ? { field } : {}) } });
const NOT_THERE = no(404, "There is no such tool or run, or it isn't yours to see.");

function rowsOf(t, run) {
  const runs = run === "all" ? RUNS[t] : RUNS[t].filter((r) => r.id === run);
  const seen = new Map();
  for (const r of RUNS[t]) for (const n of SENT[r.id]) (seen.get(n) ?? seen.set(n, []).get(n)).push(r);
  const out = new Map();
  for (const r of runs) for (const n of SENT[r.id]) if (!out.has(n)) out.set(n, r);
  return [...out].map(([n, r]) => {
    const all = seen.get(n);
    return { id: `fnd-${t.slice(0, 4)}-${n}`, run: r.id, at: r.ended ?? r.at, fields: MAKE[t](n), cut: [], seen: { runs: all.length, filings: all.length, first: all.at(-1).at, last: all[0].at, again: false }, status: n % 17 === 3 ? "accepted" : null };
  });
}
const valueOf = (row, k) => (k === "saros.status" ? row.status : k === "saros.runs" ? row.seen.runs : k === "saros.first_seen" ? row.seen.first : k === "saros.last_seen" ? row.seen.last : row.fields[k]);
const holds = (v, x) => (Array.isArray(v) ? v.map(String).includes(x) : v !== undefined && v !== null && String(v) === x);
function passes(row, wheres, q, but) {
  if (q && !JSON.stringify(row.fields).toLowerCase().includes(q.toLowerCase())) return false;
  const by = new Map();
  for (const w of wheres) {
    const [k, op, ...v] = w.split(":");
    if (k === but) continue;
    const x = v.join(":");
    const have = valueOf(row, k);
    if (op === "is") by.set(k, by.get(k) || holds(have, x));
    else if (op === "not" && holds(have, x)) return false;
    else if (op === "has" && !String(have ?? "").toLowerCase().includes(x.toLowerCase())) return false;
    else if (op === "set" && (have === undefined || have === null)) return false;
    else if (op === "unset" && have !== undefined && have !== null) return false;
    else if ((op === "from" || op === "to") && (have === undefined || have === null)) return false;
    else if (op === "from" && (typeof have === "number" ? have < Number(x) : String(have) < x)) return false;
    else if (op === "to" && (typeof have === "number" ? have > Number(x) : String(have) > x)) return false;
  }
  return [...by.values()].every(Boolean);
}
function kindOf(k, vs) {
  if (vs.every((v) => typeof v === "boolean")) return "yesno";
  if (vs.every((v) => typeof v === "number")) return "number";
  if (vs.every(Array.isArray)) return "list";
  if (vs.every((v) => /^https?:/.test(v))) return "link";
  if (vs.every((v) => /^\d{4}-\d\d-\d\dT/.test(v))) return "date";
  if (k === "detail.file") return "place";
  return k === "title" || k === "summary" || k === "recommendation" || new Set(vs).size > 20 ? "text" : "word";
}
function shapeOf(rows, wheres, q, all) {
  const matching = rows.filter((r) => passes(r, wheres, q));
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r.fields)))];
  if (rows.some((r) => r.status)) keys.push("saros.status");
  if (all) keys.push("saros.first_seen", "saros.last_seen", "saros.runs");
  const at = (k) => (k === "title" ? 0 : k === "severity" ? 1 : k === "summary" ? 3 : k === "recommendation" ? 4 : k.startsWith("saros.") ? 5 : 2);
  const fields = keys.map((k) => {
    const got = (l) => l.map((r) => valueOf(r, k)).filter((v) => v !== undefined && v !== null);
    const vs = got(rows);
    const kind = kindOf(k, vs);
    const distinct = new Set(vs.flat().map(String));
    const under = got(rows.filter((r) => passes(r, wheres, q, k))).flat().map(String);
    const ranked = k === "severity";
    const list = [...distinct].map((value) => ({ value, n: under.filter((x) => x === value).length })).sort((a, b) => (ranked ? RANK.indexOf(a.value) - RANK.indexOf(b.value) : b.n - a.n || a.value.localeCompare(b.value)));
    const sorted = kind === "number" ? [...vs].sort((a, b) => a - b) : [...vs].map(String).sort();
    return { key: k, label: k === "saros.status" ? "Status in Saros" : k.startsWith("saros.") ? label(k.slice(6)) : label(k), kind, by: k.startsWith("saros.") ? "saros" : "tool", rows: vs.length, matching: got(matching).length, distinct: distinct.size, values: ["word", "yesno", "list"].includes(kind) || (kind === "number" && distinct.size <= 12) ? list : null, ...(ranked ? { ranked } : {}), ...(["number", "date"].includes(kind) ? { min: sorted[0], max: sorted.at(-1) } : {}), ...(k === "detail.file" ? { line: "detail.line_start" } : {}), ...(kind === "list" ? { of: "words" } : {}) };
  });
  return { matching, fields: fields.sort((a, b) => at(a.key) - at(b.key) || b.rows - a.rows) };
}

const RESULTS = {
  "/tools": (q) => {
    const list = [...TOOLS, ...(q.get("tests") === "true" ? [TEST] : [])].map((t) => ({ ...t, runs: RUNS[t.id].length, findings: new Set(RUNS[t.id].flatMap((r) => SENT[r.id])).size, documents: RUNS[t.id].filter((r) => r.documents).length || null, latest_run: ref(RUNS[t.id][0]), latest_finished: ref(finished(t.id)), latest_with_results: ref(RUNS[t.id].find((r) => r.findings)), last_result: finished(t.id).ended }));
    return { body: { tools: list.sort((a, b) => b.last_result.localeCompare(a.last_result)), test_apps: { shown: q.get("tests") === "true", count: 1, ids: ["demo-scanner"] } } };
  },
  "/runs": (q, t) => {
    const states = (q.get("state") ?? "").split(",").filter(Boolean);
    let all = RUNS[t.id].filter((r) => (!states.length || states.includes(r.state)) && (!q.get("from") || r.at >= q.get("from")) && (!q.get("to") || r.at <= q.get("to")));
    const from = Number(q.get("cursor") ?? 0);
    const limit = Number(q.get("limit") ?? 50);
    const words = (q.get("q") ?? "").toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length) all = all.filter((r) => { const said = [r.id, r.state === "going" ? "still going" : r.state, r.started_by?.name, r.about?.value, new Date(r.at).toLocaleString("en-GB", { timeZone: "Asia/Kolkata", dateStyle: "long", timeStyle: "short" })].join(" ").toLowerCase(); return words.every((w) => said.includes(w)); });
    return { body: { tool: refTool(t), runs: all.slice(from, from + limit), total: all.length, next: from + limit < all.length ? String(from + limit) : null, latest_finished: finished(t.id).id, outside_runs: null } };
  },
  "/run": (q, t) => {
    const i = RUNS[t.id].findIndex((r) => r.id === (q.get("run") === "latest" ? finished(t.id).id : q.get("run")));
    const r = RUNS[t.id][i];
    if (!r) return NOT_THERE;
    const flat = (o, pre = "") => Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" && !Array.isArray(v) ? flat(v, `${pre}${k}.`) : [{ key: pre + k, label: label((pre + k).replace(/^detail\./, "")), ...(typeof v === "number" && !/cap|_ms|calls|retries/.test(k) ? { count: true } : {}), kind: typeof v === "number" ? "number" : typeof v === "boolean" ? "yesno" : Array.isArray(v) ? "list" : "text", value: v }]));
    const numbers = NUMBERS[t.id] && r.state === "finished" ? { state: "sent", fields: flat({ ...NUMBERS[t.id], ...("partial" in NUMBERS[t.id] ? { partial: r.checked.state === "partial", findings: r.findings } : {}) }) } : t.id === "code-scanner" && r.state === "finished" ? { state: "sent", fields: [{ key: "files_scanned", label: "Files scanned", kind: "number", value: 1204 }, { key: "lines", label: "Lines read", kind: "number", value: 88210 }] } : { state: "none" };
    return { body: { tool: refTool(t), run: r, previous: RUNS[t.id][i + 1]?.id ?? null, next: RUNS[t.id][i - 1]?.id ?? null, numbers: r.id === "scan-empty" ? { state: "none" } : numbers, together: RUNS[t.id].filter((x) => x !== r && r.labels.ids.scan_id && x.labels.ids.scan_id === r.labels.ids.scan_id).map((x) => ({ ...ref(x), kind: x.labels.kind, by: "scan_id" })), error: r.state === "failed" ? { state: "sent", text: "The repository could not be cloned: the address did not answer." } : { state: "none" }, documents: r.documents ? [{ id: `dlv-${r.id}`, title: "Report", kind: "report", file: "report.md", content_type: "text/markdown", bytes: 18233, at: r.ended, state: "draft", download: null }] : [] } };
  },
};
const selected = (then) => (q, t) => {
  const run = q.get("run") === "latest" || !q.get("run") ? finished(t.id).id : q.get("run");
  const one = RUNS[t.id].find((r) => r.id === run) ?? null;
  if (!one && run !== "all" && run !== "none") return NOT_THERE;
  const rows = run === "none" ? [] : rowsOf(t.id, run);
  const { matching, fields } = shapeOf(rows, q.getAll("where"), q.get("q") ?? "", run === "all");
  return { body: { tool: refTool(t), run: one, selection: run === "all" || run === "none" ? run : "run", total: rows.length, matching: matching.length, sent: rows.length > 0, sent_ever: true, ...then(q, matching, fields) } };
};
const sorted = (rows, sort) => {
  const k = sort.replace(/^-/, "");
  const dir = sort.startsWith("-") ? -1 : 1;
  const v = (r) => (k === "severity" ? RANK.length - RANK.indexOf(r.fields.severity) : valueOf(r, k));
  return [...rows].sort((a, b) => (v(a) === undefined ? 1 : v(b) === undefined ? -1 : v(a) < v(b) ? -dir : v(a) > v(b) ? dir : 0));
};
RESULTS["/shape"] = selected((q, m, fields) => ({ fields, fields_more: 0 }));
RESULTS["/rows"] = selected((q, m) => {
  const limit = Number(q.get("limit") ?? 50);
  const page = Number(q.get("page") ?? 1);
  const sort = q.get("sort") || "-saros.last_seen";
  return { page, pages: Math.max(1, Math.ceil(m.length / limit)), limit, sort, rows: sorted(m, sort).slice((page - 1) * limit, page * limit) };
});
RESULTS["/history"] = (q, t) => {
  const from = Number(q.get("cursor") ?? 0);
  const limit = Number(q.get("limit") ?? 50);
  const list = RUNS[t.id].filter((r) => (!q.get("state") || q.get("state").split(",").includes(r.state)) && (!q.get("from") || r.at >= q.get("from")) && (!q.get("to") || r.at <= q.get("to")));
  const runs = list.slice(from, from + limit).map((r) => {
    const sev = {};
    for (const n of SENT[r.id]) { const s = MAKE[t.id](n).severity; if (s) sev[s] = (sev[s] ?? 0) + 1; }
    const told = r.state === "finished" && r.findings;
    const before = told ? RUNS[t.id].find((x) => x.at < r.at && x.state === "finished" && x.findings && x.about?.value === r.about?.value) : null;
    const now = new Set(SENT[r.id]);
    const old = new Set(before ? SENT[before.id] : []);
    const still = [...now].filter((n) => old.has(n)).length;
    return { ...r, by_severity: Object.keys(sev).length ? sev : null, changes: before ? { against: { id: before.id, at: before.at }, new: now.size - still, still, not_seen: old.size - still, said_fixed: null } : null, ...(before ? {} : { no_changes: told ? "first" : r.state === "finished" ? "said_nothing" : "not_finished" }) };
  });
  return { body: { tool: refTool(t), runs, total: list.length, next: from + limit < list.length ? String(from + limit) : null, findings: new Set(list.flatMap((r) => SENT[r.id])).size || null, first: list.at(-1)?.at ?? null, last: list[0]?.at ?? null } };
};

const SESSION = { signedIn: true, sso: true, mode: "sso", via: "oidc", canSignOut: true, sub: "u-1", name: "Ana Example", email: "ana@example.com", initials: "AE", roles: ["platform_admin"], appRoles: [], permissions: ["view", "start", "steer", "approve", "operate", "manage", "identity", "administer", "request", "audit"], reads: ["view", "runs", "content", "findings"], scopedPermissions: {}, disabled: false, expiresAt: null, accent: false, accessHelp: null };

const server = createServer((req, res) => {
  live();
  const url = new URL(req.url, "http://x");
  const send = (status, body) => {
    res.writeHead(status, { "content-type": "application/json", "x-request-id": "stand-in" });
    res.end(JSON.stringify(body));
  };
  if (url.pathname === "/api/auth/session") return send(200, SESSION);
  if (url.pathname.startsWith("/api/results/")) {
    const door = RESULTS[url.pathname.slice("/api/results".length)];
    if (!door) return send(404, { error: "no address" });
    const t = [...TOOLS, TEST].find((x) => x.id === url.searchParams.get("tool"));
    if (url.pathname !== "/api/results/tools" && !t) return send(NOT_THERE.status, NOT_THERE.body);
    const a = door(url.searchParams, t);
    return void setTimeout(() => send(a.status ?? 200, a.body), 120);
  }
  if (url.pathname === "/api/findings/summary") {
    const workloads = TOOLS.map((t) => { const rows = rowsOf(t.id, "all"); const sev = {}; for (const r of rows) if (r.fields.severity) sev[r.fields.severity] = (sev[r.fields.severity] ?? 0) + 1; return { workload: t.id, name: t.name, test_app: false, use_cases: t.use_cases, runs: RUNS[t.id].length, reported: true, findings: rows.length, verdicts: { "": rows.length }, last_run: { id: RUNS[t.id][0].id, at: RUNS[t.id][0].at, state: "done" }, by_severity: sev, by_status: { open: rows.length } }; });
    return send(200, { window: "7d", workloads, totals: { apps: 5, runs: 9, findings: 9, by_severity: {}, by_status: {} } });
  }
  if (req.method === "GET") return send(200, {});
  send(404, { error: "no address" });
});
server.listen(Number(process.env.PORT ?? 0), "127.0.0.1", () => console.log(`http://127.0.0.1:${server.address().port}`));
