// The look of the sign-in page in every state: fit, contrast, the eclipse, the reader's time zone, and the pictures. A
// production build (`next build` first); no service is needed, since these pages ask it nothing (and the one drawn when it
// does not answer needs it gone).   PLAYWRIGHT=<folder with node_modules> node tests/signin/look.mjs <folder for pictures>
import { spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";

const OUT = process.argv[2];
fs.mkdirSync(OUT, { recursive: true });
const { chromium } = createRequire(`${process.env.PLAYWRIGHT}/x.js`)("playwright-core");
const PORT = Number(process.env.PORT ?? 8793);
const ORIGIN = `http://localhost:${PORT}`;
const app = spawn("npx", ["next", "start", "-p", String(PORT)], { cwd: new URL("../..", import.meta.url).pathname, detached: true, stdio: "ignore", env: { PATH: process.env.PATH, HOME: process.env.HOME, BACKEND_ORIGIN: "http://127.0.0.1:9", PUBLIC_ORIGIN: ORIGIN } });
for (let i = 0; i < 100; i++) { if (await fetch(`${ORIGIN}/login`).then((r) => r.ok, () => false)) break; await new Promise((r) => setTimeout(r, 200)); }
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : { channel: "chromium" }) });
let bad = 0, all = 0;
const check = (name, ok, saw = "") => { all++; if (!ok) { bad++; console.log(`FAIL ${name}  ${JSON.stringify(saw)}`); } else if (process.env.ALL) console.log(`ok   ${name}  ${JSON.stringify(saw)}`); };

const STATES = { "sign-in": "/login", "signing-in": "/login#press", "session-expired": "/login?state=expired", "signed-out": "/login?state=signed-out", "access-denied": "/login?state=denied", "idp-unreachable": "/login?state=idp-unreachable",
  "check-failed": "/runs", "sign-in-failed": "/login?state=failed", "sign-in-stale": "/login?state=stale", "no-role": "/no-access?reason=unassigned", "access-ended": "/no-access?reason=disabled", "iap-missing": "/no-access?reason=iap-missing", "iap-invalid": "/no-access?reason=iap-invalid" };
const AT = 1798000260; // 23 December 2026, 04:31 UTC
async function open(state, width, height, theme = "light", zone = "Europe/Zurich") {
  const phone = width < 500;
  const ctx = await browser.newContext({ viewport: { width, height }, timezoneId: zone, ...(phone ? { hasTouch: true, deviceScaleFactor: 2 } : {}) });
  await ctx.addCookies([{ name: "saros_sign_in_ref", value: `K7Q2-M9XD.${AT}`, url: `${ORIGIN}/login` }]);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && !/Failed to load/.test(m.text()) && errors.push(m.text()));
  await page.goto(ORIGIN + STATES[state]);
  await page.evaluate((t) => void (document.documentElement.dataset.theme = t), theme);
  if (state === "signing-in") {
    await page.evaluate(() => window.addEventListener("click", (e) => e.preventDefault()));
    await page.locator("[data-sign-in-action] a").click();
    await page.locator("[data-sign-in-action='pending']").waitFor();
  }
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(250);
  return { ctx, page, errors };
}
/** Every word against the brightest and darkest thing drawn behind it, read from the pixels: the eclipse is no plain ground. */
async function contrast(page) {
  const words = await page.evaluate(() => [...document.querySelectorAll("[data-front-door] *")].filter((e) => !e.closest("svg") && e.getClientRects().length && getComputedStyle(e).clipPath === "none" && !e.closest(".ar-sr") && [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim()))
    .map((e) => { const r = document.createRange(); r.selectNodeContents(e); const b = r.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, fg: getComputedStyle(e).color, text: e.textContent.trim().slice(0, 30) }; }));
  const style = await page.addStyleTag({ content: "[data-front-door] *:not(svg, svg *) { color: transparent !important; transition: none !important }" });
  const png = (await page.screenshot({ scale: "css" })).toString("base64");
  await style.evaluate((s) => s.remove());
  return page.evaluate(async ([png, words]) => {
    const img = new Image(); img.src = `data:image/png;base64,${png}`; await img.decode();
    const c = document.createElement("canvas"); c.width = img.width; c.height = img.height; const x = c.getContext("2d"); x.drawImage(img, 0, 0);
    const lum = (p) => [p[0], p[1], p[2]].map((n) => ((n /= 255) <= 0.03928 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4)).reduce((a, n, i) => a + n * [0.2126, 0.7152, 0.0722][i], 0);
    let low = { ratio: 99 };
    for (const w of words) {
      if (w.y >= img.height) continue;
      const d = x.getImageData(w.x, w.y, Math.max(1, w.w), Math.max(1, w.h)).data;
      const f = lum(w.fg.match(/[\d.]+/g).map(Number));
      for (let i = 0; i < d.length; i += 4) { if (!d[i + 3]) continue; const g = lum(d.subarray(i, i + 3)); const ratio = (Math.max(f, g) + 0.05) / (Math.min(f, g) + 0.05); if (ratio < low.ratio) low = { ratio: Math.round(ratio * 100) / 100, text: w.text }; }
    }
    return low;
  }, [png, words]);
}
const SIZES = [["light", 1440, 900], ["dark", 1440, 900], ["light", 1280, 800], ["dark", 1280, 800], ["light", 1920, 1080], ["dark", 1920, 1080], ["light", 1024, 768], ["light", 1024, 1600], ["light", 1280, 420], ["light", 375, 812], ["dark", 375, 812], ["light", 390, 844], ["light", 375, 667], ["dark", 375, 667], ["light", 375, 553], ["light", 720, 450]];
const FEW = ["sign-in", "sign-in-failed", "access-ended"];
try {
  const place = {};
  for (const state of Object.keys(STATES))
    for (const [theme, width, height] of SIZES) {
      const v = await open(state, width, height, theme);
      const file = `${state}-${theme === "dark" ? "dark-" : ""}${width}`;
      if (width === 1440 || (width < 500 && theme === "light" && height !== 812) || ([1280, 1920].includes(width) && height > 500 && FEW.includes(state))) await v.page.screenshot({ path: `${OUT}/${file}${width < 500 ? `x${height}` : ""}.png` });
      const fit = await v.page.evaluate(() => {
        const card = document.querySelector("[data-front-door] .ar-card").getBoundingClientRect();
        const boxes = [...document.querySelectorAll("[data-front-door] :is(h1, p, a, button, dd)")].filter((e) => e.textContent.trim() && e.getClientRects().length).map((e) => ({ e, r: e.getBoundingClientRect() }));
        return {
          wide: document.documentElement.scrollWidth - innerWidth,
          overlap: boxes.some((a, i) => boxes.slice(i + 1).some((b) => !a.e.contains(b.e) && a.r.bottom > b.r.top + 0.5 && b.r.bottom > a.r.top + 0.5 && a.r.right > b.r.left && b.r.right > a.r.left)),
          clipped: boxes.some(({ e }) => e.scrollWidth > e.clientWidth + 1),
          card: innerWidth >= 1024 ? [card.top, card.left, card.width, document.querySelector("h1").getBoundingClientRect().top].map(Math.round).join() : String(Math.round(card.top)),
          off: innerWidth >= 1024 ? Math.abs((card.top + card.bottom) / 2 - innerHeight / 2) : 0,
          gap: Math.round(document.querySelector("[data-front-door] .ar-card :is(a, button)").getBoundingClientRect().top - (document.querySelector("[data-front-door] dl") ?? document.querySelector("[data-front-door] h1 + p")).getBoundingClientRect().bottom),
          action: Math.round(document.querySelector("[data-front-door] .ar-card :is(a, button)").getBoundingClientRect().bottom),
          primary: [...document.querySelectorAll('.ar-btn[data-v="primary"]')].map((b) => b.textContent.trim()).join("|"),
          moving: document.getAnimations().filter((a) => !a.effect.target.closest(".ar-btn")).length,
        };
      });
      const at = `${width}x${height}`;
      place[at] ??= fit.card;
      check(`${file} (${height}): fits, nothing overlaps or is cut, nothing moves`, fit.wide <= 0 && !fit.overlap && !fit.clipped && fit.moving === 0, fit);
      check(`${file} (${height}): the card starts where it does in every state, near the middle`, fit.off <= 50 && fit.card === place[at], { is: fit.card, elsewhere: place[at], off: fit.off });
      check(`${file} (${height}): no empty gap above the button, which is on the first screen`, fit.gap === 20 && (width === 720 || fit.action <= height), { gap: fit.gap, action: fit.action });
      check(`${file} (${height}): the main action`, state === "access-ended" ? fit.primary === "Sign out" : state === "iap-missing" ? fit.primary === "" : fit.primary !== "" && !fit.primary.includes("|"), fit.primary);
      const low = await contrast(v.page);
      check(`${file} (${height}): every word is AA against what is drawn behind it`, low.ratio >= 4.5, low);
      check(`${file} (${height}): no script error`, v.errors.length === 0, v.errors);
      await v.ctx.close();
    }
  for (const [zone, said] of [["Asia/Kolkata", "23 December 2026, 10:01 IST"], ["Asia/Colombo", "23 December 2026, 10:01 GMT+5:30"], ["Europe/Zurich", "23 December 2026, 05:31 CET"], ["America/New_York", "22 December 2026, 23:31 EST"], ["UTC", "23 December 2026, 04:31 UTC"]]) {
    const v = await open("sign-in-failed", 1280, 800, "light", zone);
    const time = v.page.locator("[data-front-door] time");
    check(`the time in ${zone}, named, the same moment as the log's`, (await time.innerText()) === said && (await time.getAttribute("datetime")) === new Date(AT * 1000).toISOString() && v.errors.length === 0, [await time.innerText(), v.errors]);
    await v.ctx.close();
  }
  const v = await open("access-ended", 1280, 800);
  check("access ended: signing in again is not offered", (await v.page.locator("a").count()) === 0 && (await v.page.getByRole("button").count()) === 1);
  check("the eclipse says nothing to a screen reader", !/eclipse|image|graphic/i.test(await v.page.locator("[data-front-door]").ariaSnapshot()));
  check("what the eclipse adds to the page", (await v.page.locator("[data-eclipse]").evaluate((e) => e.outerHTML.length)) < 2_500, await v.page.locator("[data-eclipse]").evaluate((e) => e.outerHTML.length));
  await v.ctx.close();
} catch (e) {
  check("the run finished", false, String(e?.stack ?? e));
} finally {
  await browser.close();
  try { process.kill(-app.pid, "SIGTERM"); } catch { /* gone */ }
}
console.log(`${all - bad} of ${all} checks passed`);
process.exit(bad ? 1 : 0);
