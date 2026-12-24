/**
 * For looking at the history without the real service: MADE-UP DATA ONLY. Stands in front of stand-in.mjs and adds what the
 * history asks beyond it (night/pm/RESULTS-CONTRACT.md 5b, 5c, 5d, 5e). Not part of the console.
 *
 *   PORT=0 node tests/results-page/stand-in.mjs                      prints an address
 *   BEHIND=<that address> PORT=0 node tests/results-page/history-stand-in.mjs   prints the address for BACKEND_ORIGIN
 *
 * HIDDEN=1 answers as to somebody who may not see every run.
 */
import { createServer } from "node:http";

const BEHIND = process.env.BEHIND;
const HIDDEN = process.env.HIDDEN === "1";
const get = async (path, q) => {
  const r = await fetch(`${BEHIND}${path}?${new URLSearchParams(q)}`);
  return { status: r.status, body: await r.json() };
};
const wheres = (q) => q.getAll("where").map((w) => ["where", w]).concat(q.get("q") ? [["q", q.get("q")]] : []);
const rowsOf = async (tool, run, more = []) => (await get("/api/results/rows", [["tool", tool], ["run", run], ["limit", "100000"], ...more])).body.rows ?? [];
const runsOf = async (tool) => (await get("/api/results/runs", [["tool", tool], ["limit", "100000"]])).body.runs;
const partial = (r) => r.checked?.state === "partial" || r.checked?.state === "cap";
const whole = (r) => r.state === "finished" && r.findings && !partial(r);

async function compared(tool, run, runs, more) {
  const before = runs.find((r) => r.at < run.at && whole(r) && r.about?.value === run.about?.value);
  if (!before) return { before: null, kinds: {} };
  const [now, old] = [await rowsOf(tool, run.id, more), await rowsOf(tool, before.id, more)];
  const has = (l) => new Set(l.map((r) => r.id));
  const [n, o] = [has(now), has(old)];
  const gone = old.filter((r) => !n.has(r.id));
  const fixed = tool === "web-tester" && whole(run) ? now.filter((r) => o.has(r.id)).slice(0, 1) : [];
  return { before, kinds: { new: now.filter((r) => !o.has(r.id)), still: now.filter((r) => o.has(r.id) && !fixed.includes(r)), [whole(run) ? "not_seen" : "not_checked"]: gone, ...(tool === "web-tester" ? { said_fixed: fixed } : {}) } };
}
const numbers = (kinds) => ({ ...Object.fromEntries(Object.entries(kinds).map(([k, l]) => [k, l.length])), ...(kinds.said_fixed ? {} : { said_fixed: null }) });

const DOORS = {
  "/api/results/history": async (q, tool) => {
    const runs = await runsOf(tool);
    const [one, from, limit] = [q.get("about"), Number(q.get("cursor") ?? 0), Number(q.get("limit") ?? 25)];
    const { status, body } = await get("/api/results/history", one ? [...q].filter(([k]) => k !== "cursor" && k !== "limit").concat([["limit", "100000"]]) : [...q]);
    if (one) {
      const fits = body.runs.filter((r) => r.about?.value === one);
      Object.assign(body, { runs: fits.slice(from, from + limit), total: fits.length, next: from + limit < fits.length ? String(from + limit) : null });
    }
    const things = new Map();
    for (const r of runs) if (r.about) things.set(r.about.value, { ...r.about, runs: (things.get(r.about.value)?.runs ?? 0) + 1 });
    if (things.size) body.abouts = [...things.values()];
    body.runs = await Promise.all(body.runs.map(async (r) => {
      const { before, kinds } = await compared(tool, r, runs, wheres(q));
      const all = q.has("where") || q.has("q") ? await rowsOf(tool, r.id, wheres(q)) : null;
      const by = {};
      for (const x of all ?? []) if (x.fields.severity) by[x.fields.severity] = (by[x.fields.severity] ?? 0) + 1;
      const c = before && { against: { id: before.id, at: before.at }, ...numbers(kinds) };
      const back = (kinds.new ?? []).filter((x) => x.seen.first < r.at).length;
      const base = { ...r, ...(all ? { findings: all.length || null, by_severity: all.length ? by : null } : {}), changes: null, no_changes: undefined };
      if (!before) return { ...base, no_changes: whole(r) ? "first" : r.state !== "finished" ? "not_finished" : partial(r) ? "partial" : "said_nothing" };
      if (whole(r)) return { ...base, changes: { ...c, ...(back ? { back } : {}) } };
      return { ...base, no_changes: r.state === "finished" ? (partial(r) ? "partial" : "said_nothing") : "not_finished", so_far: c };
    }));
    return { status, body: { ...body, ...(HIDDEN ? { runs_hidden: true } : {}), outside_runs: null } };
  },
  "/api/results/history/changes": async (q, tool) => {
    const runs = await runsOf(tool);
    const run = runs.find((r) => r.id === q.get("run"));
    if (!run) return { status: 404, body: { error: "There is no such tool or run, or it isn't yours to see." } };
    const { before, kinds } = await compared(tool, run, runs, wheres(q));
    const [page, limit] = [Number(q.get("page") ?? 1), Number(q.get("limit") ?? 50)];
    const list = (kinds[q.get("change")] ?? []).map((r) => ({ ...r, change: q.get("change") }));
    return { status: 200, body: { run, against: before, counts: before ? numbers(kinds) : null, ...(whole(run) ? (before ? {} : { no_changes: "first" }) : { no_changes: run.state === "finished" ? (partial(run) ? "partial" : "said_nothing") : "not_finished" }), rows: list.slice((page - 1) * limit, page * limit), total: list.length, matching: list.length, page, pages: Math.max(1, Math.ceil(list.length / limit)), limit, ...(HIDDEN ? { runs_hidden: true } : {}) } };
  },
  "/api/results/history/finding": async (q, tool) => {
    const runs = await runsOf(tool);
    const row = (await rowsOf(tool, "all")).find((r) => r.id === q.get("id"));
    if (!row) return { status: 404, body: { error: "There is no such finding, or it isn't yours to see." } };
    const near = runs.filter((r) => r.at >= row.seen.first);
    const saw = await Promise.all(near.map(async (r) => (await rowsOf(tool, r.id)).some((x) => x.id === row.id)));
    const seen = near.filter((_, i) => saw[i]);
    const on = new Set(seen.map((r) => r.about?.value));
    const not = near.filter((r) => !seen.includes(r) && on.has(r.about?.value));
    const ref = ({ id, at }) => ({ id, at });
    return { status: 200, body: { finding: row, first: row.seen.first, last: row.seen.last, runs_seen: row.seen.runs, runs: seen.map((r) => ({ ...ref(r), state: r.state, filing: row.id, severity: row.fields.severity ?? null })), outside_runs: 0, not_seen_in: not.filter(whole).map(ref), not_checked_in: not.filter((r) => !whole(r)).map(ref) } };
  },
};

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const send = (status, type, body, more = {}) => {
    res.writeHead(status, { "content-type": type, "x-request-id": "stand-in", ...more });
    res.end(body);
  };
  try {
    if (/\/export$/.test(url.pathname)) return send(200, "text/csv; charset=utf-8", "run,at\nmade-up,2026-12-24\n", { "content-disposition": 'attachment; filename="made-up.csv"' });
    const door = DOORS[url.pathname];
    if (door) {
      const { status, body } = await door(url.searchParams, url.searchParams.get("tool"));
      return send(status, "application/json", JSON.stringify(body));
    }
    const r = await fetch(`${BEHIND}${req.url}`, { method: req.method });
    send(r.status, r.headers.get("content-type") ?? "application/json", Buffer.from(await r.arrayBuffer()));
  } catch (e) {
    send(500, "application/json", JSON.stringify({ error: String(e) }));
  }
});
server.listen(Number(process.env.PORT ?? 0), "127.0.0.1", () => console.log(`http://127.0.0.1:${server.address().port}`));
