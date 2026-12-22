// Open pages leave when their session is over, in a real browser: a second tab, a reader's page with no poll of its own, a
// person held out, another person signed in. A production build (`next build` first) and a stand-in service of its own, so it
// needs no database and none of the journeys' ports:  PLAYWRIGHT=<folder with node_modules> node tests/signin/tabs.mjs
import { spawn } from "node:child_process";
import http from "node:http";
import { createRequire } from "node:module";

const { chromium } = createRequire(`${process.env.PLAYWRIGHT}/x.js`)("playwright-core");
const PORT = Number(process.env.PORT ?? 8791);
const ORIGIN = `http://localhost:${PORT}`;
const people = {
  admin: { sub: "user:admin", name: "Ada Admin", permissions: ["view", "approve", "configure", "iam", "identity"], roles: ["platform_admin"] },
  reader: { sub: "user:reader", name: "Rae Reader", permissions: ["view"], roles: ["auditor"] },
};
const sessions = new Map(); // cookie value -> { who, ended, disabled }
let asked = 0;
const service = http.createServer((req, res) => {
  const cookie = /saros_session=([^;]+)/.exec(req.headers.cookie ?? "")?.[1];
  const s = sessions.get(cookie);
  const say = (status, body, headers = {}) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...headers }); res.end(JSON.stringify(body)); };
  const path = req.url.split("?")[0];
  if (path === "/api/auth/logout") { sessions.delete(cookie); return say(200, { redirect: "/" }, { "set-cookie": ["saros_session=; Path=/; Max-Age=0", "saros_signed_out=1; Path=/; Max-Age=600; HttpOnly"] }); }
  const live = s && !s.ended;
  if (path === "/api/auth/session") {
    asked++;
    if (!live) return say(401, { signedIn: false, sso: true, reauth: true, code: cookie ? "session_ended" : "not_signed_in", reason: "x" });
    const p = people[s.who];
    return say(200, { signedIn: true, sso: true, mode: "sso", via: "oidc", canSignOut: true, email: `${s.who}@x.test`, initials: "XX", scopedPermissions: {}, accessExpiresAt: null, expiresAt: null, ...p, appRoles: p.roles, ...(s.disabled ? { disabled: true, permissions: [], roles: [], appRoles: [] } : { disabled: false }) });
  }
  // What the real gate answers: no cookie, nothing to renew; a dead one asks for a new sign-in; held out, `ended`.
  if (!live) return say(401, cookie ? { error: "sign in", reauth: true } : { error: "sign in", reason: "no assertion" });
  if (s.disabled) return say(403, { error: "ended", ended: true });
  if (path === "/api/inbox/counts") return say(200, { can_answer: 2 });
  say(404, { error: "no address" });
});
await new Promise((r) => service.listen(PORT + 1, "127.0.0.1", r));
const app = spawn("npx", ["next", "start", "-p", String(PORT)], { cwd: new URL("../..", import.meta.url).pathname, detached: true, stdio: "ignore", env: { PATH: process.env.PATH, HOME: process.env.HOME, BACKEND_ORIGIN: `http://127.0.0.1:${PORT + 1}`, PUBLIC_ORIGIN: ORIGIN } });
for (let i = 0; i < 100; i++) { if (await fetch(`${ORIGIN}/login`).then((r) => r.ok, () => false)) break; await new Promise((r) => setTimeout(r, 200)); }
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : { channel: "chromium" }) });

let bad = 0;
const check = (name, ok, saw = "") => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${name}  [${typeof saw === "string" ? saw : JSON.stringify(saw)}]`); };
let n = 0;
async function person(who) {
  const id = `s${++n}`;
  sessions.set(id, { who });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addCookies([{ name: "saros_session", value: id, url: ORIGIN, httpOnly: true }]);
  const tab = async (path) => {
    const page = await ctx.newPage();
    await page.goto(ORIGIN + path);
    await page.getByRole("button", { name: "Sign out" }).first().waitFor({ timeout: 20_000 });
    return page;
  };
  return { id, ctx, tab, s: sessions.get(id) };
}
/** How long until this page shows the state, and what is left of the console then. Nobody touches it. */
async function leaves(page, selector, within) {
  const t = Date.now();
  const ok = await page.locator(selector).waitFor({ timeout: within }).then(() => true, () => false);
  const left = await page.evaluate(() => document.querySelectorAll("aside, [data-sidebar], nav").length);
  const text = await page.evaluate(() => document.body.innerText);
  return { ok: ok && left === 0 && !/Ada Admin|Rae Reader/.test(text), ms: Date.now() - t, at: page.url().replace(ORIGIN, "") };
}

try {
  for (const who of ["admin", "reader"]) {
    const p = await person(who);
    const a = await p.tab("/runs");
    const b = await p.tab("/evidence?tab=x#h");
    const c = await p.tab("/overview");
    await a.getByRole("button", { name: "Sign out" }).first().click();
    const [rb, rc] = await Promise.all([leaves(b, "[data-sign-in-state='signed-out']", 5_000), leaves(c, "[data-sign-in-state='signed-out']", 5_000)]);
    check(`${who}: signed out in one tab, the other two leave at once`, rb.ok && rc.ok && rb.ms < 3_000 && rc.ms < 3_000, [rb, rc]);
    check(`${who}: the page they were on is kept`, new URL(b.url()).searchParams.get("next") === "/evidence?tab=x#h", rb.at);
    const ra = await leaves(a, "[data-sign-in-state='signed-out']", 10_000);
    check(`${who}: the tab that signed out says so too`, ra.ok, ra);
    await p.ctx.close();
  }
  {
    // No message between tabs reaches this one: its next refused call is enough (the badge asks every 10 s).
    const p = await person("admin");
    const page = await p.tab("/runs");
    await p.ctx.clearCookies();
    const r = await leaves(page, "[data-sign-in-state='expired']", 7_000);
    check("the cookie is gone and no tab said so: leaves at the next refused call", r.ok, r);
    await p.ctx.close();
  }
  for (const [what, change, selector] of [["ended", (s) => (s.ended = true), "[data-sign-in-state='expired']"], ["held out", (s) => (s.disabled = true), "[data-no-access-reason='disabled']"]])
    for (const who of ["reader", "admin"]) {
      const p = await person(who);
      const page = await p.tab("/runs?window=7d");
      await page.waitForTimeout(2_000);
      change(p.s);
      const r = await leaves(page, selector, 7_000);
      check(`${who}: ${what} while the page is open, leaves untouched within 7 s`, r.ok, r);
      await p.ctx.close();
    }
  {
    const p = await person("reader");
    const page = await p.tab("/runs");
    await page.waitForTimeout(1_500);
    p.s.ended = true;
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    const r = await leaves(page, "[data-sign-in-state='expired']", 3_000);
    check("the tab is looked at again: leaves at once", r.ok, r);
    await p.ctx.close();
  }
  {
    const p = await person("reader");
    const page = await p.tab("/runs");
    p.s.who = "admin";
    const ok = await page.waitForFunction(() => document.body.innerText.includes("Ada Admin"), null, { timeout: 7_000 }).then(() => true, () => false);
    check("another person signed in from another tab: the page becomes theirs", ok && !(await page.evaluate(() => document.body.innerText)).includes("Rae Reader"));
    await p.ctx.close();
  }
  {
    const p = await person("reader");
    const page = await p.tab("/runs");
    asked = 0;
    await page.waitForTimeout(46_000);
    check("the watch is light: about twelve questions a minute", asked >= 7 && asked <= 10, `${asked} in 46 s`);
    check("a live session keeps its page", (await page.locator("[data-sidebar]").count()) > 0);
    await p.ctx.close();
  }
} catch (e) {
  check("the run finished", false, String(e?.stack ?? e));
} finally {
  await browser.close();
  try { process.kill(-app.pid, "SIGTERM"); } catch { /* gone */ }
  service.closeAllConnections();
  service.close();
}
console.log(bad ? `${bad} FAILED` : "all passed");
process.exit(bad ? 1 : 0);
