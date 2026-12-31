// What is filmed. Times are in seconds: go moves the hand, click presses, run runs in the app and stage around it.
const five = "prefs=" + encodeURIComponent(JSON.stringify({ accounts: { antigravity: { show: false, receipt: false } }, closed: 4e9 })), app = "../app/widget.html?" + five + "&";
const on = (day, night) => ({ day: `body.page{background:${day}!important}`, night: `body.page{background:${night}!important}` });
const ticket = words => ({ url: "stage/ticket.html?" + encodeURIComponent(words), w: 200, h: 54, still: true, before: .1, clear: true, secs: 1 });
export const scenes = {
  opener: { url: "stage/roll.html", w: 1000, h: 350, scale: 1.6, secs: 12.66, before: 0, init: "start = Date.now()" },
  closing: { url: "stage/roll.html?closing", w: 1000, h: 350, scale: 1.6, secs: 12.66, before: 0, init: "start = Date.now()" },
  hero: { url: "stage/desk.html?left=70&app=" + encodeURIComponent(five), w: 600, h: 800, secs: 11.5, before: .5, poster: 5.2, acts: () => [
    [.2, "go", [458, 15], .7], [1, "stage", "drop()"], [1.1, "stage", "document.getElementById('app').contentWindow.eval('for (const s of spots) s.shown = Math.min(100, s.target + [8, 13, 9, 0, 9][s.i]); chads = []; opened()')"],
    [3.4, "go", ".account >> nth=1", .7], [5.6, "go", ".account >> nth=3", .5], [7, "go", "#to-receipts", .7], [7.8, "click"], [8.4, "go", [560, 780], .7]] },
  point: { url: app, w: 460, h: 900, css: on("#7f9bf0", "#27336b"), clip: { x: 0, y: 104, width: 460, height: 420 }, secs: 8, poster: 1.5, acts: () => [
    [.2, "go", ".account >> nth=1", .6], [2.4, "go", ".account >> nth=4", .6], [4.6, "go", ".account >> nth=0", .7], [6.6, "go", [470, 620], .8]] },
  open: { url: app, w: 460, h: 1000, css: on("#5fc79f", "#1d4f43"), clip: { x: 0, y: 270, width: 460, height: 420 }, secs: 7, poster: 3, acts: () => [
    [.2, "go", ".account >> nth=1", .7], [1.1, "click"], [4.6, "click"], [5.2, "go", [470, 700], .8]] },
  idle: { url: app, w: 460, h: 1000, css: on("#f58a72", "#6b2f26"), clip: { x: 0, y: 392, width: 460, height: 420 }, secs: 7, poster: 3, acts: () => [
    [.2, "go", "#idle", .7], [1.1, "click"], [4.8, "click"], [5.4, "go", [470, 860], .7]] },
  count: { url: app + "screen=receipts", w: 460, h: 900, css: on("#fff", "#0d1117"), clip: { x: 0, y: 0, width: 460, height: 780 }, secs: 8, poster: 2.6, acts: () => [
    [.3, "go", "#spots [aria-label^='The total']", .8], [1.6, "click"], [3.6, "click"], [5.6, "click"], [6.6, "go", [470, 860], .8]] },
  edit: { url: app + "screen=receipts&edit", w: 460, h: 640, css: on("#fff", "#0d1117"), clip: { x: 0, y: 0, width: 460, height: 560 }, secs: 12, poster: 6, acts: () => [
    [.3, "go", "#tools [aria-label='pink']", .7], [1.2, "click"], [2, "go", "#tools [aria-label='mint']", .5], [2.7, "click"], [3.6, "go", "#tools button:text-is('Short')", .6], [4.4, "click"], [5.2, "go", "#tools button:text-is('All')", .4], [5.8, "click"],
    [6.8, "go", "#tools [aria-label='night']", .6], [7.6, "click"], [8.3, "go", "#tools [aria-label='coral']", .5], [9, "click"], [10, "go", [470, 600], .8]] },
  days: { url: app, w: 460, h: 1000, css: on("#7f9bf0", "#27336b"), clip: { x: 0, y: 340, width: 460, height: 420 }, secs: 9, poster: 3, acts: () => [
    [.2, "go", [315, 660], .8], [2.6, "go", [230, 664], .6], [4.4, "go", [300, 662], .5], [6.4, "go", [408, 662], .6], [7.8, "go", [440, 780], .7]] },
  tour: { url: "../app/widget.html?prefs=" + encodeURIComponent(JSON.stringify({ accounts: { antigravity: { show: false, receipt: false } }, closed: 4e9, tour: 0 })), w: 460, h: 860, css: on("#f58a72", "#6b2f26"), clip: { x: 0, y: 0, width: 460, height: 850 }, secs: 12.5, before: 3, poster: 3.4, acts: () => [
    [.3, "go", "#lead-next", .8], [2.2, "click"], [2.9, "go", ".account >> nth=1", .6], [4.6, "go", "#lead-next", .5], [5.3, "click"], [7.3, "click"], [9.3, "click"], [11.3, "click"]] },
  back: { url: app + "screen=receipts&period=year", w: 460, h: 900, css: on("#5fc79f", "#1d4f43"), clip: { x: 0, y: 0, width: 460, height: 780 }, secs: 12, before: 4, poster: 1.6, acts: () => [
    [.2, "go", "#older", .7], [2.2, "go", "#spots [aria-label='November']", .7], [3.2, "click"], [5.4, "go", "#spots [aria-label='11/12/26']", .7], [6.4, "click"], [8.6, "go", "#older", .7], [9.5, "click"], [11, "go", [470, 860], .8]] },
  setup: { url: app + "screen=setup&first", w: 460, h: 640, css: on("#7f9bf0", "#27336b"), clip: { x: 0, y: 0, width: 460, height: 470 }, secs: 8, poster: 0, acts: () => [
    [.8, "go", "text=Open the tab", .8], [2, "click"], [3, "go", [470, 520], .8]] },
  receipts: { url: "stage/counter.html", w: 1000, h: 450, scale: 1.6, still: true, before: 2, secs: 1 },
  closed: { url: "stage/counter.html?closed", w: 1000, h: 400, scale: 1.6, still: true, before: 2, secs: 1 },
  "go-get": ticket("Download"), "go-see": ticket("What it does"), "go-set": ticket("Set it up"), "go-read": ticket("What it reads"),
};
