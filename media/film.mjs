// Films the README's pictures: node media/film.mjs <scene|all> [day|night|both]. Needs playwright-core and img2webp (from the
// webp tools). The real app runs with made-up accounts on a clock that is turned by hand, so no frame is ever late.
import { mkdirSync, rmSync, statSync, readFileSync, copyFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { scenes } from "./scenes.mjs";
const { chromium } = createRequire(process.env.PLAYWRIGHT || import.meta.url)("playwright-core");
const [want = "all", modes = "both"] = process.argv.slice(2), OUT = decodeURIComponent(new URL(".", import.meta.url).pathname);
const FPS = 15, tmp = (process.env.TMP_FILM || "/tmp") + "/bar-tab-film/";
const server = createServer((q, r) => { try { const path = new URL(q.url, "http://x").pathname; const body = readFileSync(OUT + ".." + decodeURIComponent(path)); r.writeHead(200, { "content-type": path.endsWith("html") ? "text/html" : "application/octet-stream" }); r.end(body); } catch { r.writeHead(404); r.end(); } }).listen(0, "127.0.0.1");
await new Promise(ready => server.on("listening", ready)); const here = `http://127.0.0.1:${server.address().port}/media/`;
const browser = await chromium.launch({ channel: "chrome" });

// Moves every running animation on by hand, like the clock.
const step = ms => { for (const a of document.getAnimations()) {
  if (a.at === undefined) { a.pause(); a.at = +a.currentTime || 0; }
  a.at += ms; const end = a.effect.getComputedTiming().endTime;
  if (a.at >= end) a.finish(); else a.currentTime = a.at;
} };
const ease = t => t < .5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2;

async function film(name, mode) {
  const s = scenes[name], say = s.once ? name : `${name}-${mode}`, context = await browser.newContext({ viewport: { width: s.w, height: s.h }, deviceScaleFactor: s.scale || 2, colorScheme: mode === "night" ? "dark" : "light" });
  await context.clock.install({ time: new Date("2026-12-31T09:41:00") });
  const page = await context.newPage(); page.on("pageerror", e => console.log("ERROR", say, e.message));
  await page.goto(here + (typeof s.url === "function" ? s.url(mode) : s.url)); await context.clock.pauseAt(new Date("2026-12-31T09:41:12"));
  await page.waitForTimeout(200); if (s.init) await page.evaluate(s.init);
  const inside = () => page.frames().at(-1), tick = async ms => { await context.clock.runFor(ms); for (const f of page.frames()) await f.evaluate(step, ms); };
  await page.addStyleTag({ content: `${s.css?.[mode] || ""}#hand{position:fixed;z-index:99;left:0;top:0;width:22px;pointer-events:none;filter:drop-shadow(0 1px 2px #0005)}` });
  await page.evaluate(() => document.body.insertAdjacentHTML("beforeend", `<svg id="hand" viewBox="0 0 22 30" style="display:none"><path d="M2 2v21l5-4.6 3.6 8.4 4-1.8-3.6-8.2H18z" fill="#17181c" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/></svg>`));
  for (let i = 0; i < (s.before ?? 2) * FPS; i++) await tick(1000 / FPS);
  let at = { x: s.w * .8, y: s.h + 30 }, from = at, to = at, start = 0, long = 1; const todo = [...(s.acts?.(mode) || [])];
  const place = async target => { if (Array.isArray(target)) return { x: target[0], y: target[1] }; const box = await inside().locator(target).first().boundingBox(); return { x: box.x + box.width * .55, y: box.y + box.height * .6 }; };
  const dir = tmp + say + "/"; rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  const n = Math.round(s.secs * FPS); let kept = 0;
  for (let i = 0; i < n; i++) {
    const t = i / FPS;
    while (todo.length && todo[0][0] <= t) { const [, what, arg, time] = todo.shift();
      if (what === "go") { from = at; to = await place(arg); start = t; long = time || .7; }
      else if (what === "click") { await page.mouse.down(); await page.mouse.up(); }
      else if (what === "run") await inside().evaluate(arg);
      else if (what === "type") await page.keyboard.type(arg);
      else if (what === "stage") await page.evaluate(arg); }
    const k = ease(Math.min(1, (t - start) / long)); at = { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k };
    if (s.acts) { await page.mouse.move(at.x, at.y); await page.evaluate(([x, y]) => { const h = document.getElementById("hand"); h.style.display = ""; h.style.transform = `translate(${x - 2}px,${y - 2}px)`; }, [at.x, at.y]); }
    await tick(1000 / FPS);
    await page.screenshot({ omitBackground: !!s.clear, path: dir + String(kept++).padStart(4, "0") + ".png", clip: s.clip || { x: 0, y: 0, width: s.w, height: s.h } });
    if (s.still) break;
  }
  await context.close();
  if (s.still) { copyFileSync(dir + "0000.png", OUT + say + ".png"); console.log(say, Math.round(statSync(OUT + say + ".png").size / 1024), "KB"); return; }
  execFileSync("python3", [OUT + "loop.py", dir, OUT + say + ".webp", String(Math.round(1000 / FPS)), String(Math.round((s.poster ?? 0) * FPS))], { stdio: "inherit" });
}
const names = want === "all" ? Object.keys(scenes) : want.split(",");
const jobs = names.flatMap(n => scenes[n].once ? [[n, "day"]] : (modes === "both" ? ["day", "night"] : [modes]).map(m => [n, m]));
const next = async () => { for (let job; (job = jobs.shift());) await film(...job); };
await Promise.all([next(), next(), next(), next()]);
await browser.close(); server.close();
