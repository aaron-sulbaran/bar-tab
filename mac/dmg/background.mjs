// Photographs background.html: node mac/dmg/background.mjs. Needs playwright-core and Chrome.
import { createRequire } from "node:module";
const { chromium } = createRequire(process.env.PLAYWRIGHT || import.meta.url)("playwright-core"), here = new URL(".", import.meta.url);
const browser = await chromium.launch({ channel: "chrome" });
for (const [scale, name] of [[1, "background.png"], [2, "background@2x.png"]]) {
  const page = await browser.newPage({ viewport: { width: 640, height: 560 }, deviceScaleFactor: scale });
  await page.goto(new URL("background.html", here).href); await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(300);
  await page.screenshot({ path: decodeURIComponent(new URL(name, here).pathname) });
}
await browser.close();
