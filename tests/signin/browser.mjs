// The signed-out gate and the sign-in page in a real browser (run.sh starts everything). node browser.mjs <out>
//
// The console runs behind this script's own switch in front of the service, so the service can be made slow, silent or gone.
// Every document is watched from its first byte: a MutationObserver installed before any script reports the first time the
// frame or a menu exists in the DOM, however briefly, and every HTML or payload answer is read for menu labels.
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import readline from "node:readline";

const OUT = process.argv[2];
const { chromium } = createRequire(`${process.env.PLAYWRIGHT}/x.js`)("playwright-core");
const IAP = process.env.JOURNEY_SIGN_IN === "iap";
const CONSOLE = "http://localhost:3209";
const ORIGIN = IAP ? "http://localhost:8596" : CONSOLE;
const SWITCH = IAP ? 8599 : 8598;
const LABELS = ["Apps and agents", "Runs and activity", "Models and cost", "Identity and access", "Audit and evidence", "data-sidebar"];
const SLOW_NET = { offline: false, latency: 400, downloadThroughput: 50 * 1024, uploadThroughput: 20 * 1024 };
const results = [];
let bad = 0;
const check = (name, ok, saw = "") => {
  results.push({ name, ok: Boolean(ok), saw });
  if (!ok) bad++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${saw !== "" ? `  [${typeof saw === "string" ? saw : JSON.stringify(saw)}]` : ""}`);
};
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/* ── the switch in front of the service: pass, slow (ms before passing), silent, gone ── */
let service = { mode: "pass", ms: 0 };
const gate = http.createServer(async (req, res) => {
  if (service.mode === "gone") return void req.socket.destroy();
  if (service.mode === "silent") return;
  if (service.mode === "slow") await pause(service.ms);
  const up = http.request({ host: "127.0.0.1", port: 8595, path: req.url, method: req.method, headers: req.headers }, (r) => {
    res.writeHead(r.statusCode, r.rawHeaders);
    r.pipe(res);
  });
  up.on("error", () => req.socket.destroy());
  res.on("close", () => up.destroy());
  req.pipe(up);
});
await new Promise((r) => gate.listen(SWITCH, "127.0.0.1", r));

/* ── the console (production build), pointed at the switch, in place of the stack's own ── */
const statePath = `${process.env.JOURNEY_BACKEND_TREE}/tests/journeys/.out/stack.json`;
const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
try { process.kill(-state.pids.console, "SIGTERM"); } catch { /* already gone */ }
await pause(1500);
const next = spawn("npx", ["next", "start", "-p", "3209"], { cwd: process.env.CONSOLE_TREE, detached: true, stdio: ["ignore", fs.openSync(`${OUT}/console.log`, "w"), fs.openSync(`${OUT}/console-errors.log`, "w")],
  env: { PATH: process.env.PATH, HOME: process.env.HOME, BACKEND_ORIGIN: `http://127.0.0.1:${SWITCH}`, PUBLIC_ORIGIN: ORIGIN, NEXT_TELEMETRY_DISABLED: "1" } });
state.pids.console = next.pid;
fs.writeFileSync(statePath, JSON.stringify(state, null, 2));
for (let i = 0; i < 100; i++) { if (await fetch(`${CONSOLE}/login`).then((r) => r.ok, () => false)) break; await pause(200); }

/* ── the helper: Entra stand-in and scratch database ── */
let help = async () => {};
let helper = null;
if (!IAP) {
  helper = spawn(process.env.JOURNEY_PY, [new URL("./helper.py", import.meta.url).pathname], { stdio: ["pipe", "pipe", "inherit"] });
  const lines = readline.createInterface({ input: helper.stdout })[Symbol.asyncIterator]();
  await lines.next();
  help = async (c) => {
    helper.stdin.write(`${JSON.stringify(c)}\n`);
    const a = JSON.parse((await lines.next()).value);
    if (a.error) throw new Error(`${c.do}: ${a.error}`);
    return a.ok;
  };
}

const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : { channel: "chromium" }) });

/** A fresh browser profile that reports every sight of the frame, and keeps every page answer to read. */
async function visitor({ slow = false, width = 1440, height = 900, ...more } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, ...more });
  const seen = [];
  const answers = [];
  await ctx.exposeBinding("__sawFrame", ({ page }, what) => void seen.push({ at: page.url(), what }));
  await ctx.addInitScript(() => {
    let told = "";
    const look = () => {
      const el = document.querySelector("aside, [data-sidebar], nav[aria-label='Main'], nav[aria-label='Breadcrumb']");
      const what = el ? `${el.tagName} ${location.pathname}` : "";
      if (what && what !== told) window.__sawFrame((told = what));
    };
    new MutationObserver(look).observe(document, { childList: true, subtree: true });
    look();
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  page.on("response", (r) => {
    const u = new URL(r.url());
    if (u.origin !== ORIGIN || /^\/(api|_next\/static|fonts|images|logos)\//.test(u.pathname)) return;
    answers.push(r.body().then((b) => ({ url: r.url(), status: r.status(), body: b.toString("utf8") }), () => ({ url: r.url(), status: r.status(), body: "" })));
  });
  if (slow) {
    const cdp = await ctx.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", SLOW_NET);
  }
  return { ctx, page, seen, answers, errors };
}
const leaks = async (v) => (await Promise.all(v.answers)).flatMap((a) => LABELS.filter((l) => a.body.includes(l)).map((l) => `${l} in ${a.status} ${a.url}`));
const stateOf = (page) => page.locator("[data-sign-in-state]").getAttribute("data-sign-in-state");
const button = (page) => page.locator("[data-sign-in-action] a");
const here = (page) => { const u = new URL(page.url()); return `${u.pathname}${u.search}${u.hash}`; };
/** Keep the page as it is right after the click: Playwright cannot look at a page whose next document is still awaited. */
const hold = (page) => page.evaluate(() => window.addEventListener("click", (e) => e.preventDefault()));
const nothingShown = async (name, v) => {
  check(`${name}: the frame and menu never existed in the page`, v.seen.length === 0, v.seen);
  const l = await leaks(v);
  check(`${name}: no page answer names a menu item`, l.length === 0, l);
};
/** Press sign in and wait until the console's page, signed in, is really drawn. */
async function signIn(page, landing) {
  await button(page).click();
  await page.waitForURL((u) => u.origin === ORIGIN && `${u.pathname}${u.search}${u.hash}` === landing, { timeout: 90_000 });
  await page.locator("[data-sidebar]").first().waitFor({ state: "attached", timeout: 90_000 });
}
/** Every state in light and dark (the console is pinned to light today; the page must be right in both), at each width. */
const SIZES = [["light", 1440, 900], ["light", 1280, 800], ["light", 1920, 1080], ["light", 1024, 768], ["light", 390, 844], ["light", 375, 812], ["light", 720, 450], ["dark", 1440, 900], ["dark", 1280, 800], ["dark", 1920, 1080], ["dark", 375, 812]];
/** Pictures kept: every state at 1440 and 375, and three states at the other laptop widths; the rest is checked only. */
const kept = (name, width) => [1440, 375].includes(width) || ([1280, 1920].includes(width) && ["sign-in", "sign-in-failed", "access-ended"].includes(name));
const tops = {};
async function shots(name, prepare, options = {}) {
  for (const [theme, width, height] of SIZES) {
    const v = await visitor({ width, height, ...options, ...(width < 500 ? { hasTouch: true, deviceScaleFactor: 2 } : {}) });
    await prepare(v);
    await v.page.evaluate((t) => void (document.documentElement.dataset.theme = t), theme);
    await v.page.evaluate(() => document.fonts.ready);
    await v.page.waitForTimeout(350);
    const zoomed = width === 720; // 1440 wide at 200% zoom: the same layout as a 720px window
    const file = `${name}-${theme === "dark" ? "dark-" : ""}${width}`;
    if (kept(name, width)) await v.page.screenshot({ path: `${OUT}/${file}.png` });
    else if (process.env.ALL_WIDTHS) await v.page.screenshot({ path: `${OUT}/extra-${file}.png` });
    const fit = await v.page.evaluate(() => {
      const boxes = [...document.querySelectorAll("[data-front-door] :is(h1, p, a, button)")].filter((e) => e.textContent.trim() && e.getClientRects().length).map((e) => ({ e, r: e.getBoundingClientRect() }));
      const overlap = boxes.some((a, i) => boxes.slice(i + 1).some((b) => !a.e.contains(b.e) && !b.e.contains(a.e) && a.r.bottom > b.r.top + 0.5 && b.r.bottom > a.r.top + 0.5 && a.r.right > b.r.left && b.r.right > a.r.left));
      const clipped = boxes.some(({ e }) => e.scrollWidth > e.clientWidth + 1);
      return { wide: document.documentElement.scrollWidth - innerWidth, overlap, clipped, action: Math.round(document.querySelector("[data-sign-in-action]")?.getBoundingClientRect().bottom ?? 0), top: ((r) => (innerWidth >= 1024 ? [r.top, r.left, r.width, r.height, document.querySelector("h1").getBoundingClientRect().top] : [r.top]).map(Math.round).join())(document.querySelector("[data-front-door] .ar-card").getBoundingClientRect()), centred: innerWidth < 1024 || Math.abs(((r) => r.top + r.bottom)(document.querySelector("[data-front-door] .ar-card").getBoundingClientRect()) - innerHeight) <= 1, panel: document.querySelector("[data-front-panel]").getClientRects().length > 0, h: innerHeight, primaries: document.querySelectorAll('.ar-btn[data-v="primary"]').length };
    });
    check(`${file}: no sideways scroll, nothing overlaps or is cut, at most one primary button, on the first screen`, fit.wide <= 0 && !fit.overlap && !fit.clipped && fit.primaries === (name === "iap-missing" ? 0 : 1) && fit.panel === width >= 1024 && fit.centred && (zoomed || fit.action <= fit.h), fit);
    tops[`${width}`] ??= fit.top;
    check(`${file}: the card and its title are where they are in every state`, fit.top === tops[`${width}`], fit.top);
    const [aa, worst] = await contrast(v.page);
    check(`${file}: every word is AA`, aa, worst);
    check(`${file}: no script error`, v.errors.length === 0, v.errors);
    await v.ctx.close();
  }
}

async function entraLane() {
  // 1. The identity provider is down (before the stand-in starts: the service has read nothing of it yet).
  const idpDown = async ({ page }) => {
    await page.goto(`${ORIGIN}/runs?state=failed`);
    await button(page).click();
    await page.waitForURL((u) => u.searchParams.get("state") === "idp-unreachable", { timeout: 30_000 });
  };
  await shots("idp-unreachable", idpDown);
  await help({ do: "entra-up" });

  // 2. Signed out, on a slow connection.
  let v = await visitor({ slow: true });
  let t = Date.now();
  await v.page.goto(`${ORIGIN}/overview`, { waitUntil: "commit" });
  await button(v.page).waitFor({ timeout: 90_000 });
  check("signed out: the sign-in page", here(v.page) === "/login", { at: here(v.page), ms: Date.now() - t });
  await v.page.waitForLoadState("load");
  await nothingShown("signed out", v);
  await signIn(v.page, "/overview");
  check("signed out: lands on the page asked for after signing in", here(v.page) === "/overview", here(v.page));
  await v.ctx.close();

  // 3. A deep link with a query and a hash.
  const DEEP = "/approvals?view=decided&q=a%26b#row-3";
  v = await visitor({ slow: true });
  await v.page.goto(`${ORIGIN}${DEEP}`);
  check("deep link: the address is kept", new URL(v.page.url()).searchParams.get("next") === DEEP.split("#")[0] && new URL(v.page.url()).hash === "#row-3", here(v.page));
  await nothingShown("deep link", v);
  await signIn(v.page, DEEP);
  check("deep link: lands on the whole address, query and hash", here(v.page) === DEEP, here(v.page));

  // 4. The session really expires while a page is open, then a new load, on a slow connection.
  await v.page.goto(`${ORIGIN}/runs?window=7d#list`);
  await v.page.locator("[data-sidebar]").first().waitFor({ timeout: 60_000 });
  check("expired: the session was ended in the database", (await help({ do: "expire" })) >= 1);
  await v.page.waitForURL((u) => u.pathname === "/login", { timeout: 60_000 });
  check("expired with the page open: sent to sign in, the address kept whole", here(v.page) === `/login?${new URLSearchParams({ state: "expired", next: "/runs?window=7d#list" })}`, here(v.page));
  check("expired with the page open: says so", (await stateOf(v.page)) === "expired");
  await v.page.goto("about:blank");
  v.seen.length = 0; v.answers.length = 0;
  await v.page.goto(`${ORIGIN}/runs?window=7d#list`);
  check("expired, then opened: says so", (await stateOf(v.page)) === "expired" && new URL(v.page.url()).searchParams.get("next") === "/runs?window=7d", here(v.page));
  await nothingShown("expired", v);
  await signIn(v.page, "/runs?window=7d#list");
  check("expired: lands back on the whole address", here(v.page) === "/runs?window=7d#list", here(v.page));

  // 5. A click in the menu after the session ended: the payload is refused, and the browser goes to sign in.
  const payloads = [];
  v.page.on("request", (r) => { if (r.headers().rsc || r.url().includes("_rsc=")) payloads.push({ url: r.url(), headers: r.headers() }); });
  await v.page.locator("[data-sidebar] a[href='/overview']").last().hover();
  await v.page.waitForTimeout(3000);
  await v.page.locator("[data-sidebar] a[href='/overview']").last().click();
  await v.page.waitForURL((u) => u.pathname === "/overview", { timeout: 60_000 });
  await v.page.waitForTimeout(2000);
  check("signed in: the menu's own navigations were recorded", payloads.length > 0, payloads.length);
  // The same requests, replayed by somebody without the cookie; and other ways a payload is asked for.
  const tries = [...payloads.map((p) => ({ url: p.url, headers: Object.fromEntries(Object.entries(p.headers).filter(([k]) => k !== "cookie" && !k.startsWith(":"))) }))];
  for (const p of ["/overview", "/runs", "/overview.rsc", "/overview.txt", "/overview.segments/_tree.segment.rsc", "/index.rsc", "/_next/data/x/overview.json", "/%6fverview", "/./overview", "//overview", "/login/../overview", "/logos/../overview", "/_next/../overview", "/fonts/..%2foverview", "/overview/", "/overview?__nextDefaultLocale=en", "/favicon.icox", "/fonts/none"])
    for (const h of [{}, { rsc: "1" }, { rsc: "1", "next-router-prefetch": "1", "next-router-segment-prefetch": "/_tree" }, { rsc: "1", "sec-fetch-dest": "empty" }, { "x-middleware-subrequest": "proxy:proxy:proxy:proxy:proxy" }, { "x-saros-gate": "in", "x-saros-session": encodeURIComponent('{"signedIn":true,"permissions":["view","iam","identity"],"appRoles":[],"roles":[],"name":"x","initials":"x","email":"x"}') }, { "x-nextjs-data": "1" }, { "x-forwarded-host": "evil.example", "x-forwarded-proto": "https" }])
      tries.push({ url: `${ORIGIN}${p}`, headers: h, raw: p });
  const got = {};
  const crashed = [];
  const leaked = [];
  for (const one of tries) {
    const u = new URL(one.url);
    const r = await new Promise((resolve, reject) => {
      http.get({ host: "127.0.0.1", port: Number(u.port), path: one.raw ?? `${u.pathname}${u.search}`, headers: { host: u.host, ...one.headers } }, (res) => {
        let b = ""; res.setEncoding("utf8"); res.on("data", (c) => (b += c)); res.on("end", () => resolve({ status: res.statusCode, to: res.headers.location ?? "", body: b }));
      }).on("error", reject);
    });
    got[r.status] = (got[r.status] ?? 0) + 1;
    if (r.status === 500) crashed.push({ url: one.raw ?? one.url, headers: one.headers, body: r.body.slice(0, 80) });
    if (LABELS.some((l) => r.body.includes(l)) || /evil/.test(r.to)) leaked.push({ url: one.raw ?? one.url, headers: one.headers, status: r.status, to: r.to });
  }
  check(`without the cookie, ${tries.length} page and payload requests name no menu item`, leaked.length === 0, leaked.length ? leaked.slice(0, 5) : got);

  check("none of them crashes the console", crashed.length === 0, crashed);

  await help({ do: "expire" });
  v.seen.length = 0;
  await v.page.locator("[data-sidebar] a[href='/approvals']").first().click().catch(() => {});
  await v.page.waitForURL((u) => u.pathname === "/login", { timeout: 60_000 });
  check("a click after the session ended: sent to sign in as ended", (await stateOf(v.page)) === "expired", here(v.page));
  await signIn(v.page, new URL(v.page.url()).searchParams.get("next") ?? "/overview");

  // 6. Signing out, through the registered post-logout address, then a page, then Back.
  await v.page.getByRole("button", { name: "Sign out" }).first().click();
  await v.page.waitForURL((u) => u.pathname.endsWith("/logout") || u.pathname === "/login", { timeout: 60_000 });
  const back = new URL(v.page.url()).searchParams.get("post_logout_redirect_uri");
  check("signing out: Entra is given the registered post-logout address, unchanged", back === `${ORIGIN}/`, back);
  v.seen.length = 0; v.answers.length = 0;
  await v.page.goto(back);
  check("signed out: the page says so", (await stateOf(v.page)) === "signed-out", here(v.page));
  await v.page.goto(`${ORIGIN}/control?tab=x`);
  check("after signing out: a page asks to sign in, the address kept", new URL(v.page.url()).searchParams.get("next") === "/control?tab=x", here(v.page));
  await v.page.goBack().catch(() => {});
  await v.page.waitForTimeout(1500);
  await nothingShown("after signing out", v);
  await v.page.goto(`${ORIGIN}/`);
  check("the home page is open again: the marker is used once", here(v.page) === "/", here(v.page));
  await v.ctx.close();

  // 7. The service: slow within the bound, silent, gone.
  v = await visitor({ slow: true });
  service = { mode: "slow", ms: 2500 };
  await v.page.goto(`${ORIGIN}/runs?x=1`);
  check("slow service: waits, then the sign-in page", here(v.page).startsWith("/login?next="), here(v.page));
  await nothingShown("slow service", v);
  for (const mode of ["silent", "gone"]) {
    service = { mode };
    await v.page.goto("about:blank"); // the same address with a hash would not be loaded again
    v.seen.length = 0; v.answers.length = 0;
    t = Date.now();
    const r = await v.page.goto(`${ORIGIN}/runs?x=1#h`);
    const ms = Date.now() - t;
    check(`${mode} service: 503 with the error page at the same address`, r.status() === 503 && here(v.page) === "/runs?x=1#h" && (await stateOf(v.page)) === "check-failed", { status: r.status(), at: here(v.page), ms });
    check(`${mode} service: answered in bounded time`, ms < 12_000, ms);
    await v.page.waitForTimeout(3000);
    check(`${mode} service: stays put, no circle`, here(v.page) === "/runs?x=1#h", here(v.page));
    await nothingShown(`${mode} service`, v);
  }
  t = Date.now();
  check("a health probe of /login is 200 with the service gone", (await fetch(`${CONSOLE}/login`)).status === 200, `${Date.now() - t} ms`);
  await v.page.goto(`${ORIGIN}/login?next=%2Fruns`);
  await button(v.page).click();
  await v.page.waitForURL((u) => u.searchParams.get("state") === "check-failed", { timeout: 60_000 });
  check("sign-in pressed with the service gone: a page, not JSON", here(v.page) === "/login?state=check-failed&next=%2Fruns", here(v.page));
  await v.page.goto(`${ORIGIN}/runs?x=1#h`);
  await v.page.locator("[data-sign-in-state='check-failed']").waitFor({ timeout: 30_000 });
  service = { mode: "pass" };
  await button(v.page).click();
  await v.page.waitForURL((u) => u.pathname === "/login", { timeout: 60_000 });
  check("Try again, with the service back: goes on", new URL(v.page.url()).searchParams.get("next") === "/runs?x=1" && new URL(v.page.url()).hash === "#h", here(v.page));
  await v.ctx.close();

  // 8. The service fails after the page was drawn: nobody is confirmed in the browser, so nothing of the frame stays.
  v = await visitor();
  await v.page.goto(`${ORIGIN}/login`);
  await signIn(v.page, "/overview");
  await v.page.route("**/api/auth/session", (r) => r.fulfill({ status: 503, contentType: "application/json", body: '{"error":"x"}' }));
  await v.page.goto(`${ORIGIN}/runs`);
  await v.page.locator("[data-sign-in-state='check-failed']").waitFor({ timeout: 30_000 });
  check("the browser's own check fails: no frame is left", (await v.page.locator("aside, nav").count()) === 0);
  await v.page.unroute("**/api/auth/session");
  await button(v.page).click();
  await v.page.locator("[data-sidebar]").first().waitFor({ timeout: 30_000 });
  check("Try again there: the page", here(v.page) === "/runs", here(v.page));
  const html = await v.page.evaluate(() => fetch("/runs", { headers: { accept: "text/html" } }).then((r) => r.text()));
  check("signed in: the server draws the person's own frame", html.includes("data-sidebar"));
  check("signed in: no script error", v.errors.length === 0, v.errors);
  await v.ctx.close();

  // 9. No role, and held out.
  await help({ do: "as", who: "norole@example.com" });
  v = await visitor();
  await v.page.goto(`${ORIGIN}/runs`);
  await button(v.page).click();
  await v.page.waitForURL((u) => u.pathname === "/no-access", { timeout: 30_000 });
  check("no role: the refusal page", here(v.page) === "/no-access?reason=unassigned", here(v.page));
  await v.page.goto(`${ORIGIN}/runs`);
  await v.page.locator("[data-no-access]").waitFor({ timeout: 30_000 });
  check("no role: a page shows who to ask, and no menu", (await v.page.locator("nav[aria-label='Main'] a").count()) === 0);
  await help({ do: "disable", who: "norole@example.com", on: true });
  await v.page.goto(`${ORIGIN}/runs`);
  check("held out: the page that says so", here(v.page) === "/no-access?reason=disabled", here(v.page));
  const visitedPrimary = v.page.locator('.ar-btn[data-v="primary"]').innerText();
  await visitedPrimary;
  await v.page.getByRole("button", { name: "Sign out" }).click();
  await v.page.waitForURL((u) => u.pathname.endsWith("/logout"), { timeout: 30_000 });
  check("held out: can sign out, and that is the main action", (await visitedPrimary) === "Sign out", await visitedPrimary);
  await v.ctx.close();
  await help({ do: "as", who: "admin" });

  // 10. Refused by the identity provider.
  await help({ do: "consent", on: false });
  const refused = async ({ page }) => { await page.goto(`${ORIGIN}/login?next=%2Fruns`); await button(page).click(); await page.waitForURL((u) => u.searchParams.has("state"), { timeout: 30_000 }); };
  await shots("sign-in-failed", refused);
  {
    const v = await visitor();
    await refused(v);
    const [ref, time] = await v.page.locator("[data-front-door] dd").allInnerTexts();
    const utc = await v.page.locator("[data-front-door] time").getAttribute("datetime");
    for (const [zone, named] of [["Asia/Kolkata", "India Standard Time"], ["America/New_York", "Eastern Standard Time"]]) {
      const w = await visitor({ timezoneId: zone });
      await refused(w);
      const said = await w.page.locator("[data-front-door] time").innerText();
      const at = new Date(await w.page.locator("[data-front-door] time").getAttribute("datetime"));
      const hm = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: zone }).format(at);
      check(`failed: the time is ${zone}'s, named, with no hydration error`, said.endsWith(named) && said.includes(hm) && Math.abs(at - Date.now()) < 120_000 && w.errors.length === 0, { said, errors: w.errors });
      await w.ctx.close();
    }
    const log = fs.readFileSync(`${state.run_dir}/backend.log`, "utf8");
    check("failed: the reference on the page is in the service's log, with the reason, and not in the address", /^[2-9A-Z]{4}-[2-9A-Z]{4}$/.test(ref) && log.includes(`reference ${ref},`) && log.split(`reference ${ref},`)[1].slice(0, 200).includes("AADSTS65001") && !v.page.url().includes(ref) && !/AADSTS/.test(v.page.url()) && log.split(`reference ${ref},`)[1].includes(`at ${utc.slice(0, 19).replace("T", " ")} UTC`), { ref, time, utc, at: here(v.page) });
    await v.ctx.close();
  }
  await help({ do: "consent", on: true });
  await help({ do: "other-directory", on: true });
  await shots("access-denied", refused);
  await help({ do: "other-directory", on: false });

  // 11. The page itself: keyboard, script off, contrast, motion, accent.
  v = await visitor();
  await v.page.goto(`${ORIGIN}/login?next=%2Fruns`);
  await v.page.keyboard.press("Tab");
  const focus = await v.page.evaluate(() => { const a = document.activeElement; const s = getComputedStyle(a); return { is: a.matches("[data-sign-in-action] a"), ring: `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor}` }; });
  check("keyboard: the first Tab is the action, with a visible ring", focus.is && focus.ring.startsWith("solid 2px"), focus.ring);
  await v.page.screenshot({ path: `${OUT}/sign-in-focus-1440.png` });
  check("contrast: every word is AA", ...(await contrast(v.page)));
  await hold(v.page);
  await v.page.keyboard.press("Enter");
  await v.page.locator("[data-sign-in-action='pending']").waitFor();
  check("signing in: said in a status region", /Taking you/.test(await v.page.locator("main [role=status]").textContent()) && (await button(v.page).innerText()).trim() === "Signing in");
  check("contrast while signing in is AA", ...(await contrast(v.page)));
  await v.page.goto(`${ORIGIN}/login?next=%2Fruns`);
  await v.page.keyboard.press("Tab");
  await v.page.keyboard.press("Enter");
  await v.page.waitForURL((u) => u.pathname === "/runs", { timeout: 60_000 });
  check("Enter signs in", true);
  await v.ctx.close();
  v = await visitor({ javaScriptEnabled: false });
  await v.page.goto(`${ORIGIN}/approvals?view=decided`);
  await button(v.page).click();
  await v.page.waitForURL((u) => u.pathname === "/approvals", { timeout: 30_000 });
  check("without scripts: signing in still works, the query kept", here(v.page) === "/approvals?view=decided", here(v.page));
  await v.ctx.close();
  v = await visitor({ reducedMotion: "reduce" });
  await v.page.goto(`${ORIGIN}/login`);
  await hold(v.page);
  await button(v.page).click();
  await v.page.waitForTimeout(300);
  check("reduced motion: nothing moves", (await v.page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length)) === 0);
  await v.ctx.close();
  const looks = {};
  for (const accent of ["off", "on"]) {
    v = await visitor();
    await v.ctx.addInitScript((a) => localStorage.setItem("af.ui.accent", a), accent);
    await v.page.goto(`${ORIGIN}/login`);
    await v.page.evaluate(() => document.fonts.ready);
    looks[accent] = (await v.page.screenshot()).toString("base64");
    check(`accent ${accent} is applied`, (await v.page.evaluate(() => document.documentElement.dataset.accent)) === accent);
    await v.ctx.close();
  }
  check("the accent switch does not change the sign-in page", looks.on === looks.off);
  v = await visitor({ colorScheme: "dark" });
  await v.page.goto(`${ORIGIN}/login`);
  await v.page.evaluate(() => document.fonts.ready);
  check("a dark system setting does not change it (the console is pinned to light)", (await v.page.screenshot()).toString("base64") === looks.off);
  await v.ctx.close();

  // The eclipse: never behind a word, still, silent, in any window.
  for (const theme of ["light", "dark"])
    for (const [width, height] of [[1024, 768], [1280, 800], [1440, 900], [1920, 1080], [1280, 420], [1100, 320], [1024, 1600], [2560, 1300]]) {
      v = await visitor({ width, height });
      await v.page.goto(`${ORIGIN}/login`);
      await v.page.evaluate((t) => void (document.documentElement.dataset.theme = t), theme);
      const boxes = await v.page.evaluate(() => {
        const panel = document.querySelector("[data-front-panel]");
        const words = [...panel.querySelectorAll("*")].filter((e) => !e.closest("svg") && [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim()));
        const out = words.map((e) => { const r = document.createRange(); r.selectNodeContents(e); const b = r.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, fg: getComputedStyle(e).color, text: e.textContent.trim().slice(0, 30) }; });
        for (const e of panel.children) if (!e.hasAttribute("data-eclipse")) e.style.visibility = "hidden";
        return out;
      });
      const bare = (await v.page.screenshot()).toString("base64");
      const worst = await v.page.evaluate(async ([png, list]) => {
        const img = new Image(); img.src = `data:image/png;base64,${png}`; await img.decode();
        const c = document.createElement("canvas"); c.width = img.width; c.height = img.height; const x = c.getContext("2d"); x.drawImage(img, 0, 0);
        const lum = (p) => [p[0], p[1], p[2]].map((n) => ((n /= 255) <= 0.03928 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4)).reduce((a, n, i) => a + n * [0.2126, 0.7152, 0.0722][i], 0);
        let low = { ratio: 99 };
        for (const b of list) { const d = x.getImageData(b.x, b.y, Math.max(1, b.w), Math.max(1, b.h)).data; let hi = 0; for (let i = 0; i < d.length; i += 4) hi = Math.max(hi, lum(d.subarray(i, i + 3)));
          const ratio = Math.round(((lum(b.fg.match(/[\d.]+/g).map(Number)) + 0.05) / (hi + 0.05)) * 100) / 100; if (ratio < low.ratio) low = { ratio, text: b.text }; }
        return low;
      }, [bare, boxes]);
      const fit = await v.page.evaluate(() => ({ wide: document.documentElement.scrollWidth - innerWidth, moving: document.getAnimations().length, hidden: document.querySelector("[data-eclipse]").getAttribute("aria-hidden") }));
      check(`eclipse ${theme} ${width}x${height}: every word over it is AA against its brightest pixel, nothing moves or overflows`, worst.ratio >= 4.5 && fit.wide <= 0 && fit.moving === 0 && fit.hidden === "true", { ...worst, ...fit });
      await v.ctx.close();
    }

  // 12. The remaining pictures.
  const open = (path) => async ({ page }) => void (await page.goto(`${ORIGIN}${path}`));
  await shots("sign-in", open("/login"));
  await shots("signing-in", async ({ page }) => { await page.goto(`${ORIGIN}/login`); await hold(page); await button(page).click(); await page.locator("[data-sign-in-action='pending']").waitFor(); });
  await shots("session-expired", open("/login?state=expired&next=%2Fruns"));
  await shots("signed-out", open("/login?state=signed-out"));
  await shots("sign-in-stale", open("/login?state=stale"));
  await shots("no-role", open("/no-access?reason=unassigned"));
  await shots("access-ended", open("/no-access?reason=disabled"));
  await shots("iap-missing", open("/no-access?reason=iap-missing"));
  await shots("iap-invalid", open("/no-access?reason=iap-invalid"));
  service = { mode: "gone" };
  await shots("check-failed", open("/runs"));
  service = { mode: "pass" };
}

/** Every text on the page against what is behind it: [ok, worst]. */
const contrast = (page) => page.evaluate(() => {
  const rgb = (s) => (s.match(/[\d.]+/g) ?? []).map(Number);
  const lum = ([r, g, b]) => [r, g, b].map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
  let worst = { ratio: 99 };
  for (const el of document.querySelectorAll("body *")) {
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim()) || !el.getClientRects().length || /SCRIPT|STYLE/.test(el.tagName)) continue;
    let b = el, bg = [255, 255, 255];
    for (; b; b = b.parentElement) { const c = rgb(getComputedStyle(b).backgroundColor); if (c.length && (c[3] ?? 1) === 1) { bg = c; break; } }
    let fg = rgb(getComputedStyle(el).color);
    if (/oklab|oklch|color\(/.test(getComputedStyle(el).color)) { const x = document.createElement("canvas").getContext("2d", { willReadFrequently: true }); x.fillStyle = `rgb(${bg.slice(0, 3)})`; x.fillRect(0, 0, 1, 1); x.fillStyle = getComputedStyle(el).color; x.fillRect(0, 0, 1, 1); fg = [...x.getImageData(0, 0, 1, 1).data]; }
    else if (fg[3] !== undefined) fg = fg.slice(0, 3).map((v, i) => v * fg[3] + bg[i] * (1 - fg[3]));
    const [a, c] = [lum(fg), lum(bg)].sort((x, y) => y - x);
    const ratio = Math.round(((a + 0.05) / (c + 0.05)) * 100) / 100;
    if (ratio < worst.ratio) worst = { ratio, text: el.textContent.trim().slice(0, 40) };
  }
  return [worst.ratio >= 4.5, worst];
});

async function iapLane() {
  const v = await visitor();
  await v.page.goto(`${ORIGIN}/__iap/as/admin@example.com`).catch(() => {});
  await v.page.goto(`${ORIGIN}/runs?x=1#h`);
  await v.page.locator("[data-sidebar]").first().waitFor({ timeout: 60_000 });
  check("IAP: a signed-in person gets the page, no sign-in page between", here(v.page) === "/runs?x=1#h", here(v.page));
  await v.page.goto(`${ORIGIN}/login?next=%2Fruns`);
  await button(v.page).click();
  await v.page.waitForURL((u) => u.pathname === "/runs", { timeout: 30_000 });
  check("IAP: the sign-in page's action goes straight on", true);
  await v.page.locator("[data-sidebar] a[href='/overview']").first().click();
  await v.page.waitForURL((u) => u.pathname === "/overview", { timeout: 30_000 });
  check("IAP: the menu works", true);
  check("IAP: no script error", v.errors.length === 0, v.errors);
  await v.ctx.close();
  // Past the proxy: the console's own port, with no assertion or a bad one.
  for (const [h, reason] of [[{}, "iap-missing"], [{ "x-goog-iap-jwt-assertion": "bad" }, "iap-invalid"]]) {
    const r = await fetch(`${CONSOLE}/runs?x=1`, { headers: { accept: "text/html", ...h }, redirect: "manual" });
    const to = new URL(r.headers.get("location"));
    check(`IAP ${reason}: to the page that says so, once`, r.status === 307 && `${to.pathname}${to.search}` === `/no-access?reason=${reason}&next=%2Fruns%3Fx%3D1`, r.headers.get("location"));
    const at = await fetch(`${CONSOLE}${to.pathname}${to.search}`, { headers: { accept: "text/html", ...h }, redirect: "manual" });
    check(`IAP ${reason}: that page is drawn, no circle, no menu`, at.status === 200 && !(await at.text().then((b) => LABELS.some((l) => b.includes(l)))));
    const again = await fetch(`${CONSOLE}/api/auth/login?next=%2Fruns`, { headers: { accept: "text/html", ...h }, redirect: "manual" });
    check(`IAP ${reason}: "Sign in again" comes back to it`, (again.headers.get("location") ?? "").includes(`/no-access?reason=${reason}`), again.headers.get("location"));
  }
}

try {
  await (IAP ? iapLane() : entraLane());
} catch (e) {
  check("the run finished", false, String(e?.stack ?? e));
} finally {
  fs.writeFileSync(`${OUT}/results${IAP ? "-iap" : ""}.json`, JSON.stringify(results, null, 1));
  console.log(`${results.length - bad} of ${results.length} checks passed`);
  await browser.close();
  helper?.kill();
  gate.closeAllConnections();
  gate.close();
}
process.exit(bad ? 1 : 0);
