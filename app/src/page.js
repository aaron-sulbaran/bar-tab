const PATH = "~/.local/share/agent-usage/usage.json";
const BEAT = 125, W = 376, LOW = 15, COLS = 60, ROWS = 10, RANGES = [["24h", "24 hours"], ["7d", "7 days"], ["30d", "30 days"]];
const DESKS = { yellow: "#f7c948", sky: "#6f9cf5", mint: "#5cb893", coral: "#f58a72", rose: "#f3a0c2", ink: "#1b1e23", snow: "#dfe3e9" };
const MATCH = { white: "yellow", canary: "sky", pink: "mint", blue: "coral", green: "rose", night: "yellow" };  // the counter that sets off each paper
const PAPERS = { white: "#eff1f4", canary: "#f7dc62", pink: "#f5b8c8", blue: "#b3d3f2", green: "#b9dfb4", night: "#22262d" };
const RING = [0, 1, 2, 5, 8, 7, 6, 3];

const $ = id => document.getElementById(id);
const seconds = () => Date.now() / 1000;
const calm = matchMedia("(prefers-reduced-motion: reduce)"), scheme = matchMedia("(prefers-color-scheme: dark)");
let resting = false;  // the Mac app sets this while nobody is at the computer
const still = { get matches() { return resting || calm.matches; } };
const attempt = action => Promise.resolve().then(action).catch(() => undefined);
const noise = (a, b) => { const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v); };
const ease = t => t < .5 ? 4 * t * t * t : 1 - (2 - 2 * t) ** 3 / 2;

let desktop = null, data = null, granted = false, failed = false, seen = null, raw = {}, screen = "home";
let colors = {}, tabs = [], spots = [], flip = null, chads = [], fillAt = -1e9, hoverAccount = -1, hoverDay = -1, range = 0;
let seq = [], current = null, seqKind = "", lastGrid = new Float32Array(COLS * ROWS), queue = [], hourMessage = null;
let picked = null, rowAccount = null, idleOpen = false, everyRow = false, folding = 0, lastStep = -1;
let nextShow = Infinity, shownShows = [], frame = 0, timer = 0, barsDirty = true, stripDirty = true;

function add(parent, tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  parent.append(node);
  return node;
}

// ---- one clock for everything that moves ----

const hidden = () => document.visibilityState === "hidden";
function kick() {
  if (hidden() || frame) return;
  clearTimeout(timer); timer = 0;
  frame = requestAnimationFrame(now => { frame = 0; loop(now); });
}
function loop(now) {
  if (hidden() || screen !== "home") return;
  if (!prefs.shows) { queue = queue.slice(0, 0); hourMessage = null; }
  const busy = !still.matches && spots.some(s => s.habit), moving = stepSpots(now), strip = stepStrip(now);
  if (moving || busy || barsDirty) { drawPunches(now); barsDirty = false; }
  const step = still.matches ? -2 : now / (2 * BEAT) | 0, walking = !still.matches && document.querySelector("#rows .mark");
  if (step !== lastStep) { drawMarks(step); lastStep = step; }
  if (moving || strip) return kick();
  // Nothing big is moving, so it draws no more often than it has to. All working bars step on one beat, 8 a second, as a print head would.
  const waits = [1000];
  if (current) waits.push(current.start + current.print + current.hold - now);
  if (!still.matches) for (const s of spots) if (s.busy) { const beat = s.habit === "blink" ? 2 * BEAT : BEAT; waits.push(!s.habit ? s.habitAt - now : beat - now % beat); }
  if (walking) waits.push(2 * BEAT - now % (2 * BEAT));
  timer = setTimeout(kick, Math.max(16, Math.min(...waits)));
}

// ---- where the bars stand ----

// Boxes for the well and the words of account i, upright or lying. All in points, from the top left of the bars.
function place(lying, i, count) {
  const { resets, five } = prefs.show;
  if (lying) {
    const row = count > 6 ? 30 : 36, y = (resets || five ? 20 : 0) + i * row, tall = row - 8, mid = y + row / 2;
    const name = Math.ceil(Math.max(64, Math.min(100, longest() * .528 * 15 + 6)));  // a long name takes from the bar
    const well = { x: name + 8, y: mid - tall / 2, w: 171 - name + (resets ? 0 : 89) + (five ? 0 : 54), h: tall }, after = well.x + well.w + 8;
    return { hit: { x: -6, y, w: W + 12, h: row }, well, name: { x: 0, y: mid - 10, w: name, size: 15 }, week: { x: after, y: mid - 10, size: 20 },
             reset: resets && { x: after + 50, y: mid - 7, lines: 1 }, five: five && { right: 0, y: mid - 7, size: 14 },
             fiveReset: five && resets && count <= 6 && { right: 0, y: mid + 3, size: 12 } };
  }
  const gap = 7, w = (W - (count - 1) * gap) / count, x = i * (w + gap), size = Math.min(44, Math.max(26, w * .46)) | 0, under = 27 + 129 + 9 + size;
  const lines = resets ? count > 4 ? 2 : 1 : 0, below = under + lines * 16 + 3;
  return { hit: { x: x - 3, y: 0, w: w + 6, h: below + (five ? 17 + (resets && tabs.some(nearly) ? 16 : 0) : 0) + 2 }, well: { x, y: 27, w, h: 129 }, name: { x, y: 0, w, size: 16 },
           week: { x, y: 27 + 129 + 9, size }, reset: resets && { x, y: under + 1, lines }, five: five && { x, y: below, size: 14 },
           fiveReset: five && resets && { x, y: below + 16, size: 14 } };
}
// The 5 hours only say when they come back once that starts to matter.
const nearly = a => a.week !== null && a.five !== null && a.five <= 25 && !!a.fiveReset;
const heightOf = (lying, count) => { const last = place(lying, count - 1, count); return last.hit.y + last.hit.h; };
const longest = () => Math.max(0, ...tabs.map(a => a.name.length));
const lyingNow = () => lies(prefs.bars, tabs.length, longest());
// The box of punch k: rows of ten from the bottom, or columns of four from the left.
function punch(well, lying, k) {
  if (lying) { const c = k >> 2, r = k & 3; return [well.x + c * well.w / 25, well.y + r * well.h / 4, well.w / 25 - 1, well.h / 4 - 1, (r + c) & 1]; }
  const r = k / 10 | 0, c = k % 10;
  return [well.x + c * well.w / 10, well.y + (9 - r) * well.h / 10, well.w / 10 - 1, well.h / 10 - 1, (r + c) & 1];
}

let builtFor = "";
function buildBars() {
  const lying = lyingNow(), count = tabs.length, key = JSON.stringify([lying, prefs.show, tabs.map(a => [a.id, a.name, a.week, a.five, a.weekReset, a.fiveReset, a.busy, a.stale, !!a.read])]);
  if (key === builtFor) return;
  builtFor = key;
  const box = $("bars");
  for (const old of box.querySelectorAll(".words, .account")) old.remove();
  const words = add(box, "div", "words"), height = count ? heightOf(lying, count) : 40;
  box.style.height = height + "px";
  const canvas = $("punches"), scale = Math.max(2, devicePixelRatio);
  canvas.width = W * scale; canvas.height = (height + 40) * scale;
  canvas.style.cssText = `width:${W}px;height:${height + 40}px`;
  const put = (parent, text, at, className) => {
    const node = add(parent, "span", className, text);
    Object.assign(node.style, { top: at.y + "px", fontSize: (at.size || 14) + "px", ...(at.right !== undefined ? { right: at.right + "px" } : { left: at.x + "px" }) });
    if (at.w) node.style[className.startsWith("name") ? "maxWidth" : "width"] = at.w + (className.startsWith("name") ? 4 : 0) + "px";
    return node;
  };
  if (!count) put(words, "No accounts are switched on", { x: 0, y: 12, size: 16 }, "q");
  if (lying && count) {
    if (prefs.show.resets) put(words, "Resets", { x: place(true, 0, count).reset.x, y: 1 }, "small");
    if (prefs.show.five) put(words, "5h", { right: 0, y: 1 }, "small");
  }
  tabs.forEach((a, i) => {
    const at = place(lying, i, count), hit = add(box, "button", "account"), group = add(words, "div", (a.busy ? "busy" : "") + (a.stale ? " stale" : ""));
    Object.assign(hit.style, { left: at.hit.x + "px", top: at.hit.y + "px", width: at.hit.w + "px", height: at.hit.h + "px", background: "none" });
    const fits = Math.max(12, Math.min(at.name.size, (at.name.w - 5) / (a.name.length * .528)));
    const name = put(group, a.name, { ...at.name, size: fits, y: at.name.y + (at.name.size - fits) / 2 }, "name");
    if (a.busy) name.style.width = at.name.w + "px";
    const level = a.week ?? a.five;
    if (level === null) { if (at.reset) put(group, "No", { ...at.reset, x: at.week.x, y: at.week.y }, "small"); put(group, at.reset ? "reading" : "?", { x: at.week.x + (lying ? 20 : 0), y: at.week.y + (lying ? 0 : at.reset ? 16 : 0) }, "small"); }
    else {
      put(group, level + "%", at.week, level <= LOW ? "low" : "");
      if (at.reset && a.weekReset) {
        const [day, time] = a.weekReset.split(" ");
        if (at.reset.lines === 1) put(group, day + " " + time, at.reset, "small");
        else { put(group, day, at.reset, "small"); put(group, time, { ...at.reset, y: at.reset.y + 16 }, "small"); }
      }
      if (at.five && a.five !== null && a.week !== null) {
        const soon = at.fiveReset && nearly(a), low = a.five <= LOW ? "small low" : "small";
        put(group, (lying ? "" : "5h ") + a.five + "%", { ...at.five, y: at.five.y - (lying && soon ? 8 : 0) }, low);
        if (soon) put(group, a.fiveReset.split(" ").pop(), at.fiveReset, low);
      }
    }
    const say = [a.name];
    if (level === null) say.push("no reading");
    if (a.week !== null) say.push(a.week + " percent left this week", a.weekReset && "resets " + a.weekReset);
    if (a.five !== null) say.push(a.five + " percent of 5 hours left", a.fiveReset && "resets " + a.fiveReset);
    if (a.busy) say.push("working");
    if (a.read) say.push("an old reading");
    hit.setAttribute("aria-label", say.filter(Boolean).join(", "));
    hit.onpointermove = () => setAccount(i);
    hit.onpointerleave = () => setAccount(-1);
    hit.onfocus = () => setAccount(i);
    hit.onblur = () => setAccount(-1);
    hit.setAttribute("aria-expanded", String(picked === a.id));
    hit.onclick = () => openAccount(picked === a.id ? null : a.id);
  });
  if (flip) words.classList.add("away");
}

// One moving state per account, kept across readings.
function setSpots() {
  const old = Object.fromEntries(spots.map(s => [s.id, s]));
  spots = tabs.map((a, i) => {
    const level = a.week ?? a.five, s = old[a.id] || { id: a.id, shown: null, met: false, stepAt: 0, habit: null, habitAt: 0 };
    // Another week, or another window, is not usage: only what was used falls.
    const ends = a.week === null ? 0 : data?.accounts[a.id].limits.windows.find(w => w.window === "week").resets_at || 0, other = level === null || Math.abs(ends - (s.ends ?? ends)) > 86400 && level < s.shown;
    if (other) s.shown = level ?? 0;
    return Object.assign(s, { i, ends, level, target: level ?? 0, busy: a.busy, even: a.week === null ? null : a.even, blocked: level > 0 && a.week !== null && a.five === 0, shown: s.shown === null || s.level === null || still.matches ? level ?? 0 : s.shown });
  });
}
function stepSpots(now) {
  let moving = now - fillAt < 620 || !!flip || chads.length > 0;
  // While the panel is closed a bar stays as it was last seen. Once the paper is down, every percent that was used since falls out of it.
  const ready = screen === "home" && !flip && now - fillAt > 300;
  for (const s of spots) {
    if (now - fillAt > 620) s.met = true;
    if (s.shown !== s.target && ready) {
      const gap = Math.abs(s.target - s.shown), pause = Math.min(30, 700 / gap), steps = Math.min(gap, s.stepAt < fillAt ? 1 : (now - s.stepAt) / pause | 0);
      if (steps) s.stepAt = now;
      for (let i = 0; i < steps; i++) { if (s.target < s.shown) letFall(s, now); s.shown += Math.sign(s.target - s.shown); }
    }
    if (s.shown !== s.target && screen === "home") moving = true;  // else it waits, without a clock
    // While an account works, its bar has small habits. Which one comes next, and when, is never the same.
    if (s.busy && !still.matches) {
      if (!s.habit && now > s.habitAt) { s.habit = ["row", "climb", "blink", "blink"][Math.random() * 4 | 0]; s.habitAt = now; }
      if (s.habit && now - s.habitAt > 1500) { s.habit = null; s.habitAt = now + 2500 + Math.random() * 9000; }
    } else s.habit = null;
  }
  if (flip && now - flip.at > 760) { flip = null; $("bars").querySelector(".words")?.classList.remove("away"); }
  return moving;
}
function drawPunches(now) {
  const canvas = $("punches"), x = canvas.getContext("2d"), scale = canvas.width / W, lying = lyingNow(), count = tabs.length;
  x.setTransform(scale, 0, 0, scale, 0, 0);
  x.clearRect(0, 0, W, canvas.height / scale);
  const rise = still.matches ? 1 : Math.min(1, Math.max(0, (now - fillAt) / 560));
  for (const s of spots) {
    const well = place(lying, s.i, count).well, before = flip && place(flip.lying, s.i, count).well;
    const dim = shownId() && shownId() !== s.id ? .35 : 1;
    if (s.level === null && !flip) {
      x.globalAlpha = dim; x.strokeStyle = colors.sub; x.lineWidth = 2; x.setLineDash([5, 4]);
      x.strokeRect(well.x + 1, well.y + 1, well.w - 3, well.h - 3); x.setLineDash([]);
      x.fillStyle = colors.sub; x.font = `${lying ? 18 : 30}px "BarTab Narrow"`; x.textAlign = "center"; x.textBaseline = "middle";
      x.fillText("?", well.x + well.w / 2, well.y + well.h / 2 + 2);
      continue;
    }
    const lit = Math.round(s.shown * (s.met ? 1 : 1 - (1 - rise) ** 2)), color = s.level <= LOW ? colors.red : prefs.ink === "account" ? colors[s.id] : colors.ink;
    const tip = lit - 1, tipRow = lying ? tip >> 2 : tip / 10 | 0, wide = lying ? 4 : 10, age = now - s.habitAt;
    for (let k = 0; k < 100; k++) {
      let [px, py, pw, ph, odd] = punch(well, lying, k), empty = 1;
      if (flip) {
        const t = ease(Math.min(1, Math.max(0, (now - flip.at - k * 1.6 - s.i * 14) / 480))), from = punch(before, flip.lying, k);
        px = from[0] + (px - from[0]) * t; py = from[1] + (py - from[1]) * t; pw = from[2] + (pw - from[2]) * t; ph = from[3] + (ph - from[3]) * t;
        empty = Math.max(0, Math.abs(2 * t - 1) * 1.5 - .5);  // the empty places fade while the punches travel, so nothing tangles
      }
      const on = k < lit && !(s.blocked && odd);
      let alpha = 1;
      if (on && s.busy && !still.matches && !flip) {
        const row = lying ? k >> 2 : k / 10 | 0;
        if (s.habit === "climb" && Math.abs(row - age / 1300 * (tipRow + 2)) < .8) alpha = .45;
        if (s.habit === "row" && row === tipRow && k % wide > age / 1100 * (tip % wide + 1)) alpha = .12;
        if (k === tip && s.habit === "blink" && (age / 250 | 0) % 2) alpha = .15;
      }
      x.globalAlpha = (on ? alpha : empty) * dim; x.fillStyle = on ? color : colors.pale;
      x.fillRect(px, py, pw, ph);
    }
    if (prefs.show.pace && s.even !== null && !flip) {  // a cut across the bar where even use would be
      const inside = s.even < s.shown ? colors.paper : colors.ink, at = lying ? well.x + well.w * s.even / 100 - 1 : well.y + well.h * (1 - s.even / 100) - 1;
      const line = (from, long, color) => { x.fillStyle = color; if (lying) x.fillRect(at, from, 2, long); else x.fillRect(from, at, long, 2); };
      const start = lying ? well.y : well.x, long = (lying ? well.h : well.w) - 1;
      x.globalAlpha = dim;
      line(start - 3, long + 6, colors.ink); line(start, long, inside);
    }
  }
  // Punched out paper falls, as it would: no bounce, and it stays a moment where it lands.
  chads = chads.filter(c => now - c.at < 2600);
  for (const c of chads) {
    const t = (now - c.at) / 1000, y = Math.min(c.floor, c.y + 420 * t * t), down = y === c.floor;
    x.save(); x.globalAlpha = Math.min(1, (2600 - (now - c.at)) / 500);
    x.translate(c.x + c.w / 2 + (down ? c.drift * Math.sqrt((c.floor - c.y) / 420) : c.drift * t), y); x.rotate(down ? c.turn > 0 ? .3 : -.3 : c.turn * t);
    x.fillStyle = colors.paper; x.fillRect(-c.w / 2 - 1.2, -c.h / 2 - 1.2, c.w + 2.4, c.h + 2.4);  // a hair of paper round it, or it is lost in front of a full bar
    x.fillStyle = c.color; x.fillRect(-c.w / 2, -c.h / 2, c.w, c.h); x.restore();
  }
  x.globalAlpha = 1;
}
// One percent is one piece of paper. The last ones of a pile lie on the first.
function letFall(s, now) {
  const [x, y, w, h] = punch(place(lyingNow(), s.i, tabs.length).well, lyingNow(), s.shown - 1);
  chads.push({ at: now, x, y, w, h, floor: $("bars").offsetHeight + 6 - Math.min(3, chads.length / 12 | 0) * 3, drift: (Math.random() - .5) * 26, turn: Math.random() < .5 ? 5 : -5,
               color: s.level <= LOW ? colors.red : prefs.ink === "account" ? colors[s.id] : colors.ink });
}
function turnBars(way) {
  const was = lyingNow();
  change({ bars: way });
  if (lyingNow() === was) return;
  if (!still.matches) { flip = { at: performance.now(), lying: was }; chads = []; }
  builtFor = ""; refresh();
}
// Whose numbers the card shows: the account that is pointed at, else the opened one, else everybody's.
const whose = () => hoverAccount >= 0 ? tabs[hoverAccount]?.id : picked;
const shownId = () => whose() || rowAccount;
function setAccount(i) {
  if (hoverAccount === i) return;
  hoverAccount = i;
  if (i >= 0) endShow();
  barsDirty = stripDirty = true;
  setTotal();
  if (hoverDay >= 0) setTip();
  clearTimeout(aboutTimer);
  if (i < 0 || !$("about").hidden) setAbout(); else aboutTimer = setTimeout(setAbout, 260);  // nothing pops up on the way past
  kick();
}
let aboutTimer = 0;
// What does not fit under a bar, while it is pointed at.
function setAbout() {
  const box = $("about"), a = tabs[hoverAccount];
  box.hidden = !a || a.id === picked || (a.week ?? a.five) === null;
  if (box.hidden) return;
  box.replaceChildren();
  const line = (name, value) => { const row = add(box, "div"); add(row, "span", "", name); add(row, "span", "", value); };
  if (a.read) line("Read", a.read + " ago");
  if (a.weekLeft) line("Resets in", a.weekLeft);
  if (a.week !== null && a.five !== null) line("5 hours", a.five + "%" + (a.fiveReset ? " until " + a.fiveReset : ""));
  if (a.pace) { line("Even pace", paceWords(a.pace)); line("Lasts until", a.pace.out ? dayTime(a.pace.out, seconds()) : "the reset"); }
  const lying = lyingNow(), { hit: at, well } = place(lying, hoverAccount, tabs.length), wide = box.offsetWidth, tall = box.offsetHeight;
  let top = at.y + at.h + 2, left = lying ? place(true, 0, tabs.length).well.x : at.x + 3;
  if ($("bars").offsetTop + top + tall > $("home").offsetHeight - 6) {  // a short card has no room below: beside its bar, or above its row
    top = lying ? at.y - tall - 2 : well.y;
    if (!lying) left = at.x + at.w + wide <= W ? at.x + at.w : at.x - wide;
  }
  box.style.top = top + "px";
  box.style.left = Math.max(0, Math.min(W - wide, left)) + "px";
}
const paceWords = pace => !pace.ahead ? "on it" : Math.abs(pace.ahead) + "% " + (pace.ahead > 0 ? "under" : "over");

// Changes the middle of the card in one movement, a line of paper at a time. The window is tall enough before the paper comes.
let gliding = null;
function glide(change) {
  const node = $("middle"), from = node.offsetHeight;
  gliding?.cancel();
  folding = 1;  // no fitting halfway
  change();
  folding = 0;
  const to = node.offsetHeight;
  if (still.matches || from === to) return fit();
  if (to > from) fit();
  folding = 1;
  node.style.overflow = "hidden";
  const run = gliding = node.animate([{ height: from + "px" }, { height: to + "px" }], { duration: 140 + Math.min(180, Math.abs(to - from)), easing: `steps(${Math.max(4, Math.min(16, Math.abs(to - from) / 13 | 0))}, end)` });
  const over = () => { if (gliding !== run) return; gliding = null; folding = 0; node.style.overflow = ""; fit(); };
  run.onfinish = run.oncancel = over;
}
// Clicking an account turns the card to it, in place: its pace, projects, models and sessions. Clicking it again turns it back.
function openAccount(id) {
  glide(() => {
    picked = id;
    builtFor = "";
    $("detail").hidden = !id;
    setAbout(); refresh();
  });
}
function buildDetail() {
  const box = $("detail"), a = tabs.find(a => a.id === picked);
  if (!a) return;
  box.replaceChildren();
  const head = add(box, "div", "fh"); add(head, "span", "", longName(a.id) === a.name || !longName(a.id).includes(a.name) ? a.name : longName(a.id)); add(head, "i");
  const shut = add(head, "button", "shut", "Close"); shut.setAttribute("aria-label", "Close " + a.name); shut.onclick = () => openAccount(null);
  const use = detail(data, a.id, RANGES[range][0], 4), facts = add(box, "div", "facts");
  const fact = (name, value, low) => { const cell = add(facts, "div"); add(cell, "span", "", name); add(cell, "b", low ? "low" : "", value); };
  if (a.pace) { fact("Even pace", paceWords(a.pace)); fact("Lasts until", a.pace.out ? dayTime(a.pace.out, seconds()) : "Reset", a.pace.out); }
  if (a.weekLeft) fact("Resets in", a.weekLeft);
  fact("All tokens", short(use.all));
  const halves = add(box, "div", "halves");
  for (const [name, list] of [["Projects", use.projects], ["Models", use.models]]) {
    const half = add(halves, "div"); add(half, "span", "q", name); add(half, "span");
    for (const one of list) { add(half, "span", "", one.name); add(half, "span", "", one.share + "%"); }
    if (!list.length) { add(half, "span", "", "Nothing"); add(half, "span"); }
  }
}

// ---- the strip: hours, messages and shows ----

const lights = $("lights"), lightsX = lights.getContext("2d");
function drop(column, row, time) {
  const cycle = 7 + noise(column, 8) * 6, at = (row + time * (9 + noise(column, 9) * 6) + noise(column, 7) * cycle) % cycle;
  return at < 1 ? 1 : at < 2 ? .5 : at < 3 ? .22 : 0;
}
const SHOWS = {
  storm: () => ({ seconds: 7, light: (x, y, t) => drop(x, y, t) }),
  skyline: () => ({ seconds: 7, light: (x, y, t) => y < 5 + 2.6 * Math.sin(x * .32 + t * 2.1) + 2 * Math.sin(x * .81 - t * 1.4) ? 1 : 0 }),
  sunrise: () => ({ seconds: 7, light: (x, y, t) => {
    const far = Math.hypot(x - 30, (y - Math.min(4, t * 1.6 - 5)) * 1.05), ray = Math.sin(Math.atan2(y + 1, x - 30) * 14 + t * 1.2) > .35;
    return far < 5 ? 1 : far < 6.2 ? .35 : ray && far < 6 + t * 5 ? Math.max(.12, .75 - far * .028) : 0;
  } }),
  life: () => {
    let cells = Array.from({ length: COLS * ROWS }, () => Math.random() < .3 ? 1 : 0), turn = 0;
    return { seconds: 9, light: (x, y, t) => {
      while (turn < t * 7) { cells = lifeStep(cells, COLS, ROWS); turn++; }
      return cells[y * COLS + x];
    } };
  },
};
const displayHours = () => whose() ? tabs.find(a => a.id === whose())?.hours : together(data);
let heights = Array(COLS).fill(0), heightsAt = 0;
// Pointing at the hours fades them into the last 30 days, two columns each, with room for the dates below.
const DAY_ROWS = 7, FADE = 240;
let days = [], dayHeights = [], litDay = -1, fade = { at: -1e9, from: 0, to: 0 };
const faded = now => fade.from + (fade.to - fade.from) * Math.min(1, Math.max(0, (now - fade.at) / FADE));
function setFade(to, now) {
  if (fade.to === to) return;
  fade = { from: faded(now), to, at: still.matches ? -1e9 : now + (to ? 90 : 0) };  // nothing opens on the way to the buttons below
  strip.classList.toggle("days", !!to);
}
// At once, for when nobody sees it: another screen, a closed panel.
function closeDays() {
  setDay(-1);
  fade = { at: -1e9, from: 0, to: 0 };
  strip.classList.remove("days");
}
function readDays() {
  days = lastDays(data, seconds(), whose());
  const most = Math.max(1, ...days.map(day => day.written));
  dayHeights = days.map(day => day.written / most * DAY_ROWS);  // not whole punches: beside one huge day all others would look the same
  [...$("axis").children].forEach((mark, i) => { mark.textContent = numeric(days[[0, LAST / 2, LAST - 1][i]].at); });
}
function gridOf(light) {
  const grid = new Float32Array(COLS * ROWS);
  for (let c = 0; c < COLS; c++) for (let r = 0; r < ROWS; r++) grid[c * ROWS + r] = light(c, r) || 0;
  return grid;
}
const gridOfHeights = list => gridOf((c, r) => r < list[c] ? 1 : 0);
const gridOfText = columns => { const off = Math.floor((COLS - columns.length) / 2); return gridOf((c, r) => columns[c - off]?.[r]); };
const planShow = () => { nextShow = performance.now() + (12 + Math.random() * 13) * 60000; };
const homeStep = () => ({ fn: () => gridOfHeights(bars(displayHours())), print: COLS * 8, hold: 0 });
function nextStep(now) {
  current = seq.shift() || null;
  if (current) { current.start = now; current.from = lastGrid.slice(); } else { seqKind = ""; heights = bars(displayHours()); if (hoverDay >= 0) setTip(); }
}
function startSeq(steps, kind) { seq = steps; seqKind = kind; setTip(); nextStep(performance.now()); kick(); }
function endShow() {
  if (seqKind !== "show") return;
  seq = []; current = null; seqKind = "";
  if (hoverDay >= 0) setTip();
}
function say(text) {
  if (current) return;
  const boards = pages(text);
  if (boards) return startSeq([...boards.map(page => ({ grid: gridOfText(letters(page)), print: COLS * 8, hold: 2600 })), homeStep()], "message");
  const columns = letters(text);  // one word is wider than the strip, so it scrolls
  startSeq([{ print: 0, dynamic: true, hold: (columns.length + COLS) * 48, fn: age => { const shift = Math.floor(age / 48) - COLS; return gridOf((c, r) => columns[c + shift]?.[r]); } }, homeStep()], "message");
}
function play(name) {
  if (still.matches || current) return;
  if (!shownShows.length) shownShows = Object.keys(SHOWS).sort(() => Math.random() - .5);
  const show = SHOWS[name || shownShows.pop()]();
  startSeq([{ print: 0, dynamic: true, hold: show.seconds * 1000, fn: age => gridOf((c, r) => show.light(c, r, age / 1000)) }, homeStep()], "show");
}
function stepStrip(now) {
  if (!prefs.show.hours && !current && !queue.length) return false;
  let moving = false;
  if (current) {
    if (now - current.start >= (still.matches ? 0 : current.print) + current.hold) nextStep(now);
    if (current && !still.matches && (current.dynamic || now - current.start < current.print)) moving = true;
  } else if (hoverAccount < 0 && hoverDay < 0) {
    if (queue.length) { say(queue.shift()); moving = true; }
    else if (hourMessage) { if (new Date().getMinutes() === 0) { say(hourMessage); moving = true; } hourMessage = null; }
    else if (now > nextShow && prefs.shows && !still.matches) { planShow(); play(); moving = true; }
  }
  if (!current) {
    const target = bars(displayHours());
    if (target.some((v, i) => v !== heights[i])) {
      if (still.matches) heights = target;
      else { moving = true; if (now - heightsAt >= 14) { heights = heights.map((v, i) => v + Math.sign(target[i] - v)); heightsAt = now; } }
    }
  }
  setFade(hoverDay >= 0 && !current ? 1 : 0, now);
  if (now < fade.at + FADE) moving = true;
  if (moving || current || stripDirty) { drawStrip(now); stripDirty = moving || !!current; }  // once more after the last movement
  return moving;
}
function drawStrip(now) {
  let grid;
  if (!current) grid = gridOfHeights(heights);
  else {
    const age = now - current.start, target = current.fn ? current.fn(age) : current.grid, head = still.matches ? COLS : age / 8;
    grid = current.print && head < COLS ? gridOf((c, r) => (c < head ? target : current.from)[c * ROWS + r]) : target;
  }
  lastGrid = grid;
  // In the ink of each account, an hour is stacked from everybody who wrote in it.
  const stacked = prefs.ink === "account" && !current, single = whose();
  const lists = stacked && !single ? tabs.map(a => ({ id: a.id, hours: a.hours.slice(-COLS) })) : [];
  const colorAt = (c, r) => {
    if (!stacked) return colors.ink;
    if (single) return colors[single];
    const at = list => list.hours[c - (COLS - list.hours.length)] || 0, sum = lists.reduce((n, list) => n + at(list), 0);
    let share = (r + .5) / Math.max(1, heights[c]) * sum;
    for (const list of lists) { share -= at(list); if (share <= 0) return colors[list.id]; }
    return colors.ink;
  };
  lightsX.clearRect(0, 0, 752, 100);
  const step = 752 / COLS, open = faded(now), hours = 1 - Math.min(1, open / .45), opened = Math.max(0, (open - .3) / .7);
  for (let c = 0; c < COLS; c++) for (let r = 0; r < ROWS; r++) {
    const value = grid[c * ROWS + r];
    if (!hours) break;
    if (value > .01) { lightsX.globalAlpha = value * hours; lightsX.fillStyle = colorAt(c, r); lightsX.fillRect(c * step, 100 - 10 * (r + 1) + 1, step - 2, 8); }
    else if (r === 0) { lightsX.globalAlpha = .35 * hours; lightsX.fillStyle = colors.ink; lightsX.fillRect(c * step, 97, step - 5, 3); }
  }
  if (opened) days.forEach((day, i) => {
    const floor = 10 * DAY_ROWS, wide = 2 * step;
    lightsX.globalAlpha = opened * (litDay === i ? 1 : .42);
    for (let r = 0; r < dayHeights[i]; r++) {
      const tall = Math.max(r ? 1 : 3, Math.round(8 * Math.min(1, dayHeights[i] - r)));
      let share = Math.min(r + .5, dayHeights[i]) / dayHeights[i] * day.written;
      lightsX.fillStyle = prefs.ink === "account" ? colors[day.who.find(a => (share -= a.written) <= 0)?.id] || colors.ink : colors.ink;
      lightsX.fillRect(i * wide, floor - 10 * r - 1 - tall, wide - 3, tall);
    }
    if (!dayHeights[i]) { lightsX.globalAlpha *= .5; lightsX.fillStyle = colors.ink; for (const at of [0, step]) lightsX.fillRect(i * wide + at, floor - 4, step - 5, 3); }
  });
  lightsX.globalAlpha = 1;
}
function setTip() {
  const tip = $("tip");
  tip.hidden = hoverDay < 0 || !!current;
  if (tip.hidden) return;
  readDays();
  const { head, lines } = daySays(days[hoverDay], whose(), prefs.show.cost), says = JSON.stringify([head, lines, prefs.ink, colors]);
  if (tip.says !== says) {
    tip.says = says;
    tip.replaceChildren();
    for (const [name, value, id] of [head, ...lines]) {
      const line = add(tip, "div");
      const label = add(line, "span", "", name); add(line, "span", "", value);
      if (id && prefs.ink === "account") label.style.setProperty("--of", colors[id]);
    }
  }
  tip.style.left = Math.max(0, Math.min(W - tip.offsetWidth, (hoverDay + .5) * W / LAST - tip.offsetWidth / 2)) + "px";
  strip.style.cursor = days[hoverDay].written ? "pointer" : "default";
}
function setDay(day) {
  if (day === hoverDay) return;
  hoverDay = day;
  if (day >= 0) litDay = day;  // it stays lit while everything fades back to the hours
  stripDirty = true;
  setTip(); kick();
}
// Pointing looks, a click opens that day's receipt.
function openDay() {
  if (hoverDay < 0 || current || !days[hoverDay].written) return;
  period = { kind: "day", back: stepsTo("day", days[hoverDay].at, seconds()) };
  openReceipts(whose() || null);
}
const strip = $("strip"), over = event => (event.clientX - strip.getBoundingClientRect().left) / W, dayAt = event => Math.max(0, Math.min(LAST - 1, Math.floor(over(event) * LAST)));
strip.onpointermove = event => { endShow(); setDay(dayAt(event)); };
strip.onpointerleave = strip.onblur = () => setDay(-1);
strip.onclick = openDay;
strip.onkeydown = event => {
  const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
  if (step) { event.preventDefault(); setDay(Math.max(0, Math.min(LAST - 1, (hoverDay < 0 ? LAST : hoverDay) + step))); }
  if (event.key === "Enter") openDay();
};

// ---- the total, turning like the wheels of a till ----

let digitsText = "";
function setDigits(value) {
  const text = number(value), box = $("digits"), size = Math.min(44, W / ((6.4 + text.length) * .528));
  $("sum").style.fontSize = size + "px";
  if (text === digitsText) return;
  if (text.length !== digitsText.length) { box.replaceChildren(); for (const char of text) { const cell = add(box, "u"), wheel = add(cell, "span"); for (const mark of /\d/.test(char) ? "0123456789" : ",") add(wheel, "i", "", mark); } }
  digitsText = text;
  [...text].forEach((char, i) => { box.children[i].firstChild.style.transform = /\d/.test(char) ? `translateY(-${char}em)` : ""; });
  box.setAttribute("aria-hidden", "true");
}
function setTotal() {
  if (!data) return;
  const who = whose(), { written, cost, more } = total(data, RANGES[range][0], who), name = who && tabs.find(a => a.id === who)?.name;
  setDigits(written);
  $("range").textContent = (name || "Written") + " in " + RANGES[range][1];
  $("cost").textContent = prefs.show.cost ? money(cost) + (more ? "+" : "") + " at API prices" : "";
  $("sum").setAttribute("aria-label", `${name || "Total"}, ${number(written)} tokens written in ${RANGES[range][1]}, change the range`);
}

// ---- the panel ----

function readColors() {
  const root = $("root"), desk = deskNow(), dark = prefs.light === "dark" || (prefs.light === "system" && scheme.matches);
  root.className = ["root", prefs.paper, dark && "dark", prefs.edge === "torn" && "torn", desk === "ink" && "deep", prefs.show.detail && "full"].filter(Boolean).join(" ");
  root.style.setProperty("--desk", DESKS[desk]);
  document.body.classList.toggle("dark", dark);
  const style = getComputedStyle(root), get = name => style.getPropertyValue(name).trim();
  colors = { ink: get("--ink"), sub: get("--sub"), pale: get("--pale"), red: get("--red"), paper: get("--paper") };
  ACCOUNTS.forEach(([id], i) => { colors[id] = get("--c" + i % 6); });
}
// The Mac app asks for this when it prints a note about an account outside the panel.
function paperFor(account) {
  readColors();
  const { paper, ink, sub, red } = colors;
  return { paper, ink, sub, red, mark: prefs.ink === "account" && colors[account] || ink, torn: prefs.edge === "torn" };
}
let sized = 0, fitting = null;
function fit() {
  if (folding) return;
  $("card").classList.toggle("desk", screen === "receipts");
  const height = Math.ceil($("card").offsetHeight + 34);
  if (height === sized) return;
  sized = height;
  // On a small screen the window can be shorter than the card. Then the card scrolls.
  fitting = attempt(async () => { const got = await desktop?.window.size?.(height); $("root").style.cssText += `;height:${got < height ? got + "px" : "auto"};overflow-y:${got < height ? "auto" : "hidden"}`; });
}
const known = new Set();
let rowsFor = "";
function sessionLine(box, row, busy) {
  const link = row.link && desktop?.fs, line = add(box, link ? "button" : "div", "session" + (link ? " link" : "")), mark = add(line, "canvas", "mark");
  mark.width = mark.height = 33; mark.dataset.of = row.of; if (busy) mark.dataset.busy = "";
  mark.setAttribute("aria-hidden", "true");
  add(line, "span", "q", row.account);
  add(line, "b", "", row.name);
  add(line, "small", "", row.model);
  add(line, "span", "", row.time);
  if (link) line.onclick = () => attempt(() => desktop.childProcess.spawn("open", [row.link]));
  const point = id => { if (rowAccount === id) return; rowAccount = id; barsDirty = true; kick(); };  // its account's bar stands out
  line.onpointermove = () => point(row.of); line.onpointerleave = () => point(null);
  return line;
}
function setSessions(shown) {
  const mine = row => !picked || row.of === picked, rows = shown.rows.filter(mine), resting = shown.resting.filter(mine), most = everyRow ? 99 : prefs.show.detail ? 6 : 3;
  $("sessions").hidden = !prefs.show.sessions;
  const key = JSON.stringify([rows, resting, most, idleOpen, !!data, failed, prefs.ink]);
  if (key === rowsFor) return;
  rowsFor = key; rowAccount = null;
  $("rows").replaceChildren(); $("resting").replaceChildren();
  for (const row of rows.slice(0, most)) {
    const line = sessionLine($("rows"), row, true);
    if (known.size && !known.has(row.id) && !still.matches) { line.classList.add("new"); setTimeout(() => line.classList.remove("new"), 1400); }
  }
  shown.rows.forEach(row => known.add(row.id));
  if (!rows.length) add($("rows"), "div", "quiet", data ? picked ? "Not working now" : "Nobody is working" : failed ? mac?.trouble || "Still reading the logs" : "");
  $("more").textContent = rows.length > 3 && rows.length !== Math.min(most, rows.length) ? rows.length - most + " more" : everyRow && rows.length > 3 ? "Fewer" : "";
  $("idle").firstChild.textContent = resting.length + " idle";
  $("idle").disabled = !resting.length; $("idle").lastChild.hidden = !resting.length;
  $("idle").setAttribute("aria-expanded", String(idleOpen && !!resting.length));
  for (const row of resting.slice(0, 12)) sessionLine($("resting"), row, false);
  if (resting.length > 12) add($("resting"), "div", "q", resting.length - 12 + " more").style.paddingLeft = "83px";
  $("resting").hidden = !idleOpen || !resting.length;
  lastStep = -1;
}
$("more").onclick = () => { if (/more|Fewer/.test($("more").textContent)) glide(() => { everyRow = !everyRow; refresh(); }); };
$("idle").onclick = () => glide(() => { idleOpen = !idleOpen; refresh(); });
// Three by three: a light walks round while a session works, and rests in the middle when it waits.
function drawMarks(step) {
  document.querySelectorAll(".mark").forEach((mark, n) => {
    const x = mark.getContext("2d"), busy = "busy" in mark.dataset;
    x.clearRect(0, 0, 33, 33);
    x.fillStyle = prefs.ink === "account" && colors[mark.dataset.of] || colors.ink;
    for (let i = 0; i < 9; i++) {
      const behind = (step + n * 3 - RING.indexOf(i) + 800) % 8, walk = i === 4 ? .18 : [1, .62, .36][behind] || .18;
      x.globalAlpha = busy ? step === -2 ? 1 : walk : i === 4 ? .8 : .18;
      x.fillRect(i % 3 * 12, (i / 3 | 0) * 12, 9, 9);
    }
  });
}
function refresh() {
  const now = seconds(), shown = view(data || { running: [], accounts: {}, generated_at: now }, now);
  readColors();
  tabs = shown.accounts;
  setSpots();
  if (screen === "home") {
    $("trouble").hidden = !(shown.late && mac?.trouble); $("trouble").textContent = mac?.trouble || "";
    setLead();
    $("when").textContent = shown.late || clock(now);  // an old number must not stand under a new time
    $("working").textContent = shown.working + " working";
    const lying = lyingNow();
    for (const button of $("way").children) button.setAttribute("aria-pressed", String((button.dataset.way === "lying") === lying));
    $("way").hidden = tabs.length > 6;
    buildBars();
    if (picked && !tabs.some(a => a.id === picked)) { picked = null; $("detail").hidden = true; }
    if (picked) buildDetail();
    setSessions(shown);
    ended = picked ? null : lastClosed(data, now);
    $("to-receipts").textContent = picked ? tabs.find(a => a.id === picked).name + "'s receipt" : ended ? ended.name + "'s tab closed" : "Receipts";
    $("total").hidden = !prefs.show.total;
    setTotal();
    strip.hidden = !prefs.show.hours;
    lights.setAttribute("aria-label", "Tokens written, last 60 hours. Point at it for the last 30 days");
  }
  $("card").classList.toggle("desk", screen === "receipts");
  barsDirty = stripDirty = true;
  if (hoverDay >= 0) setTip();
  if (screen !== "receipts") fit();  // a receipt fits the window itself, once it is drawn
  kick();
}
function go(name) {
  screen = name;
  closeDays();
  if (document.activeElement) document.activeElement.blur();
  for (const id of ["home", "receipts", "settings", "setup", "guide"]) $(id).hidden = id !== name;
  builtFor = "";
  mini = null; $("settings").replaceChildren(); $("guide").replaceChildren();
  if (name === "settings") buildSettings(); else if (name === "guide") buildGuide();
  if (name === "setup") { if (setup.stage === "read" || setup.stage === "place") { buildSetup(); fit(); } else findAgents(); }
  refresh();
  if (name === "receipts") turnTo(period.kind, period.back);
}
for (const button of $("way").children) button.onclick = () => turnBars(button.dataset.way);
for (const button of document.querySelectorAll("[data-home]")) button.onclick = () => go("home");
$("sum").onclick = () => { range = (range + 1) % RANGES.length; setTotal(); if (picked) { buildDetail(); fit(); } };
let ended = null;
$("to-receipts").onclick = () => { if (ended) period = { kind: "closed", back: 0 }; openReceipts(picked || ended?.id || null); };
$("to-settings").onclick = () => go("settings");
$("to-guide").onclick = () => { leaf = "where"; go("guide"); };
addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  if (screen !== "home") { if (!first) go("home"); } else if (prefs.tour >= 0) walkTo(-1); else if (picked) openAccount(null); else if (idleOpen) $("idle").click();
});
// The title hangs a new roll: the next color of paper runs down over the old one.
$("title").onclick = () => {
  const papers = CHOICES.paper, next = papers[(papers.indexOf(prefs.paper) + 1) % papers.length], roll = $("roll");
  if (still.matches) return change({ paper: next });
  $("root").classList.replace(prefs.paper, next);
  roll.style.background = getComputedStyle($("root")).getPropertyValue("--paper");
  $("root").classList.replace(next, prefs.paper);
  roll.animate([{ height: 0 }, { height: "100%" }], { duration: 420, easing: "steps(16, end)" }).onfinish = () => change({ paper: next });
};

// ---- receipts ----

let period = { kind: "week", back: 1 }, only = null, slip = null, editing = false, recap = null, turn = 0, counting = false;
const paperNow = () => prefs.slip.paper === "same" ? prefs.paper : prefs.slip.paper;
const deskNow = () => prefs.slip.desk === "auto" ? MATCH[paperNow()] : prefs.slip.desk;
const changeSlip = next => { change({ slip: { ...raw.slip, ...next } }); showSlip(); };
for (const [kind, name] of KINDS) {
  const tab = add($("periods"), "button", "", name);
  tab.dataset.kind = kind;
  // From a time long ago to the longer one around it. Everything else starts at now.
  tab.onclick = () => turnTo(kind, kind !== period.kind && period.back > 1 && recap && SIZE[kind] > SIZE[period.kind] ? stepsTo(kind, recap.from, seconds()) : 0);
}
const SIZE = { day: 1, week: 2, month: 3, year: 4 };
const canGoBack = () => period.kind !== "closed" && span(period.kind, period.back, seconds()).from > (oldest(data, only) ?? seconds());
const step = by => { if (by > 0 ? canGoBack() : period.back > 0) turnTo(period.kind, period.back + by); };
$("older").onclick = () => step(1);
$("newer").onclick = () => step(-1);
addEventListener("keydown", event => {
  if (screen !== "receipts" || event.target.tagName === "INPUT" || event.metaKey) return;
  if (event.key === "ArrowLeft") step(1); else if (event.key === "ArrowRight") step(-1);
});
// What is not in the file is counted when somebody asks. An answer about the past stays true until older logs were read.
const asked = new Map();
function turnTo(kind, back) {
  const now = seconds(), mine = ++turn, print = () => editing ? showSlip() : printSlip();
  period = { kind, back };
  const { day } = span(kind, back, now), name = kind + day + JSON.stringify(data?.history?.since) + (back ? "" : data?.generated_at);
  recap = kind === "closed" ? null : ready(data, kind, back, now) || asked.get(name) || null;
  counting = kind !== "closed" && !recap;
  if (!counting) return print();
  showTime();
  const canvas = $("slip");
  canvas.getAnimations().forEach(old => old.cancel());
  if (!still.matches && !editing) {  // the old one goes back in while the next is counted
    $("spots").hidden = true;
    canvas.animate([{ transform: "none" }, { transform: `translateY(${-canvas.offsetHeight}px)` }], { duration: 240, easing: "steps(10, end)", fill: "forwards" });
  }
  attempt(() => desktop ? desktop.receipt(kind, day) : data.receipt(kind, back)).then(found => {
    if (found) asked.set(name, found);
    if (mine !== turn) return;
    counting = false;
    if (screen !== "receipts") return;
    recap = found || null;
    canvas.getAnimations().forEach(run => run.cancel());
    $("spots").hidden = false;
    print();
  });
}
function showTime() {
  for (const tab of $("periods").children) tab.setAttribute("aria-pressed", String(tab.dataset.kind === period.kind));
  const since = oldest(data, only), more = data?.history?.reading;
  $("steps").hidden = period.kind === "closed";
  $("older").setAttribute("aria-disabled", String(!canGoBack()));
  $("newer").setAttribute("aria-disabled", String(!period.back));
  $("since").textContent = since ? "Counted since " + numeric(since) + (more ? ", still reading" : "") : "Still reading";
}
function openReceipts(id) {
  only = id;
  setEditing(false);
  go("receipts");
}
function setEditing(on) {
  editing = on;
  $("edit").setAttribute("aria-pressed", String(on));
  $("edit").textContent = on ? "Done" : "Edit";
  $("stage").classList.toggle("edit", on);
  $("tools").hidden = !on;
  if (on) buildTools();
}
$("edit").onclick = () => { setEditing(!editing); showSlip(); };

// Draws the receipt at 376 points wide. Returns its height and the parts of it that can be clicked. The same drawing goes on the screen and into the picture.
function drawSlip(x, r, measure) {
  const look = prefs.slip, night = paperNow() === "night", ink = night ? "#eef0f3" : "#17191d", soft = ink + (night ? "bd" : "c4"), pale = ink + (night ? "24" : "17");
  const left = 20, right = W - 20, wide = right - left, parts = [], amount = n => look.numbers === "short" ? short(n) : number(n);
  let y = 28;
  const write = (text, at, size, align = "left", color = ink, face = "Narrow") => { if (measure) return; x.font = `${size}px "BarTab ${face}"`; x.textAlign = align; x.fillStyle = color; x.fillText(text, at, y); };
  const rule = () => { y += 10; if (!measure) { x.fillStyle = ink; for (let at = left; at < right; at += 10) x.fillRect(at, y, Math.min(6, right - at), 2); } y += 22; };
  x.textBaseline = "alphabetic";
  y += 24; if (!measure) { x.save(); x.wordSpacing = "-20px"; } write(r.closing ? only ? "TAB" : "TABS" : "BAR TAB", W / 2, 48, "center", ink, "Wide"); if (r.closing) { y += 42; write("CLOSED", W / 2, 48, "center", ink, "Wide"); } if (!measure) x.restore();
  if (!r.closing || only) y += 28; write(r.closing ? only ? prefs.accounts[only].name : "" : only ? prefs.accounts[only].name + ", " + r.title.toLowerCase() : r.title, W / 2, 20, "center");
  if (only) parts.push({ what: "everybody", from: y - 20, to: y + 6 });
  y += 18; write(r.dates, W / 2, 14, "center", soft);
  if (look.name.trim()) { y += 20; write(look.name.trim(), W / 2, 16, "center"); }
  rule();
  if (r.closing ? !r.lines.length : !r.written) {
    write(r.off ? "Not on receipts, see Settings" : r.failed ? r.failed : r.closing ? "No tab closed yet" : "Nothing on the tab", W / 2, 16, "center");
    if (r.next && !r.off) { y += 21; write(r.next, W / 2, 14, "center", soft); }
    return { height: y + 24, parts };
  }
  const close = code => {
    if (prefs.signoff || look.code || r.closing) { y -= 2; rule(); }
    if (prefs.signoff) { write(prefs.signoff, W / 2, 16, "center"); y += 14; }
    if (r.closing) { y += prefs.signoff ? 6 : 0; write("Bar Tab", W / 2, 14, "center", soft); y += 14; }
    if (look.code) {
      const bars = barcode(String(code)), unit = Math.min(1.6, wide / bars.reduce((a, b) => a + b)), full = bars.reduce((a, b) => a + b) * unit;
      if (!measure) { let at = (W - full) / 2; bars.forEach((size, i) => { if (i % 2 === 0) { x.fillStyle = ink; x.fillRect(at, y, size * unit, 34); } at += size * unit; }); }
      y += 40;
    }
    return { height: Math.round(y + 18), parts };
  };
  if (r.closing) {
    // A week is a hundred punches, and what was left is still in the paper.
    const punches = (at, top, across, down, w, h, space, left) => { if (!measure) for (let i = 0; i < across * down; i++) { x.fillStyle = i >= Math.min(across * down - (left ? 1 : 0), Math.round(across * down * (1 - left / 100))) ? ink : pale; x.fillRect(at + (i / down | 0) * (w + space), top + i % down * (h + space), w, h); } };
    if (r.weeks) {
      const size = (wide + 2) / 25 - 2;
      y -= 10; punches(left, y, 25, 4, size, 18, 2, r.left); y += 4 * 20 + 18;
      write("Used", left, 16); write(100 - r.left + "%", right, 16, "right"); y += 13;
    } else {
      const step = Math.min(11, (wide - 56 - Math.max(...r.lines.map(line => line.name.length)) * 8.5) / 20);  // a long name makes the punches narrower
      for (const line of r.lines) {
        write(line.name, left, 16); write(line.left + "%", right, 16, "right"); punches(right - 48 - 20 * step, y - 12, 20, 2, step - 2, 7, 2, line.left);
        if (r.lines.length > 1) parts.push({ what: line.id, name: line.name, from: y - 17, to: y + 9 });
        y += 27;
      }
      y -= 24; rule();
    }
    y += 16; write("Left on the table", left, 27); write(r.left + "%", right, 27, "right");
    if (!r.weeks && r.lines.length > 1) { y += 20; write("On average, across " + r.lines.length + " plans", left, 14, "left", soft); }
    if (!r.weeks && r.most) { y += 18; write("Some were read hours before the end", left, 14, "left", soft); }
    if (r.weeks?.length > 1 && look.chart) {
      rule(); write("The last " + ["two", "three", "four", "five", "six"][r.weeks.length - 2] + " weeks", left, 14, "left", soft); y += 12;
      r.weeks.forEach((week, i) => {
        const at = left + i * (wide - 41) / 5;
        if (!measure) for (let row = 0; row < 10; row++) for (let col = 0; col < 6; col++) { x.fillStyle = 9 - row < Math.max(week.left ? 1 : 0, Math.round(week.left / 10)) ? ink : pale; x.fillRect(at + col * 7, y + row * 7, 6, 6); }
        y += 86; write(week.left + "%", at + 20.5, 14, "center"); y -= 86;
      });
      y += 88;
    }
    const facts = [["Busiest", look.facts && r.busiest], ["Read last", r.read]].filter(([, value]) => value);
    if (facts.length) rule();
    facts.forEach(([name, value], i) => { y += i ? 21 : 0; write(name, left, 16); write(value, right, 16, "right"); });
    y += 2;
    return close(r.left);
  }
  if (look.who) {
    write("Sessions", left, 14, "left", soft); write(r.all ? "Read and written" : "Tokens written", right, 14, "right", soft); y += 22;
    const names = left + Math.max(52, Math.max(...r.lines.map(line => number(line.count).length)) * 8.5 + 10);  // a year can have ten thousand sessions
    for (const line of r.lines) {
      write(number(line.count), left, 16); write(line.name, names, 16); write(amount(line.written), right, 16, "right");
      if (!only && r.lines.length > 1) parts.push({ what: line.id, name: line.name, from: y - 15, to: y + 6 });
      y += 21;
    }
    y -= 14; rule();
  }
  if (look.chart) {
    // The days or hours, in the same punches as the panel.
    const top = Math.max(...r.bars, 1), gap = wide / r.bars.length > 20 ? 4 : 2, step = (wide + gap) / r.bars.length, rows = 9, tall = 6;
    y += rows * tall - 14;
    if (!measure) r.bars.forEach((value, i) => {
      const lit = value ? Math.max(1, Math.round(value / top * rows)) : 0;
      for (let row = 0; row < rows; row++) { x.fillStyle = row < lit ? ink : pale; x.fillRect(left + i * step, y - (row + 1) * tall, step - gap, tall - 1); }
    });
    if (!r.day) r.bars.forEach((value, i) => { if (value) parts.push({ what: "bar", bar: i, from: y - rows * tall - 3, to: y + 20, left: left + i * step - gap / 2, wide: step }); });
    y += 17;
    if (r.day) for (const [i, hour] of [0, 6, 12, 18].entries()) write(oclock(hour), left + i * wide / 4, 14, "left", soft);
    else if (r.kind === "year") MONTHS.forEach((month, i) => write(month.slice(0, 3), left + i * step, 14, "left", soft));
    else if (r.bars.length === 7) "Mon Tue Wed Thu Fri Sat Sun".split(" ").forEach((day, i) => write(day, left + i * step, 14, "left", soft));
    else for (const day of [1, 8, 15, 22, 29]) if (day <= r.bars.length) write(String(day), left + (day - 1) * step, 14, "left", soft);
    y -= 2; rule();
  }
  if (look.facts) {
    const facts = [["Busiest", r.busiest], [r.day ? "Hours on" : r.kind === "year" ? "Months on" : "Days on", String(r.active)], ["Sessions", number(r.sessions)]];
    facts.forEach(([name, value], i) => { const at = i === 2 ? right : left + i * wide * .44, side = i === 2 ? "right" : "left"; write(name, at, 14, side, soft); y += 20; write(value, at, 20, side); y -= 20; });
    y += 40;
  }
  if (look.models) for (const model of r.models) { write(model.name, left, 14); write(model.share + "%", right, 14, "right"); y += 17; }
  if (look.facts || look.models) { y -= 12; rule(); }
  const digits = look.numbers === "short" ? short(r.written, true).toUpperCase() : number(r.written), size = Math.min(40, wide / ((6.9 + digits.length) * .528)), from = y - 12;
  y += size * .7 - 10; write("TOTAL", left, size); write(digits, right, size, "right");
  y += 22; write(r.all ? look.cost ? "Read and written" : "Tokens read and written" : look.cost ? "Tokens" : "Tokens written", left, 14, "left", soft); if (look.cost) write(money(r.cost) + (r.more ? "+" : "") + " at API prices", right, 14, "right", soft);
  parts.push({ what: "total", from, to: y + 6 });
  return close(Math.round(r.written));
}
function paperPath(x, height) {
  const teeth = 32, step = W / teeth;
  x.beginPath(); x.moveTo(0, 0); x.lineTo(W, 0); x.lineTo(W, height - 6);
  for (let i = teeth; i > 0; i--) { x.lineTo((i - .5) * step, height); x.lineTo((i - 1) * step, height - 6); }
  x.closePath();
}
// Exact, then short, then with everything that was read, then exact again.
function nextNumbers() {
  const { numbers, count } = prefs.slip;
  changeSlip(numbers === "exact" && count === "written" ? { numbers: "short" } : numbers === "short" && count === "written" ? { count: "all" } : { numbers: "exact", count: "written" });
}
function showSlip() {
  showTime();
  readColors();
  const { kind, back } = period, title = kind === "closed" ? "Closed" : spanName(kind, back, seconds());
  if (kind !== "closed") recap = ready(data, kind, back, seconds()) || recap;
  slip = kind === "closed" ? closing(data, seconds(), only) : receipt(recap, kind, title, only, oldest(data, only));
  if (kind === "closed" && slip?.lines.length && !editing) { const news = lastClosed(data, seconds()); if (news && (!only || only === news.id)) change({ closed: news.at }); }
  slip ||= { title, failed: counting ? "Counting" : data ? "That could not be counted" : "", dates: "", lines: [], written: 0, cost: 0, bars: [], models: [] };
  const canvas = $("slip"), x = canvas.getContext("2d"), { height, parts } = drawSlip(x, slip, true), scale = Math.max(2, devicePixelRatio), size = editing ? 188 / W : 1;
  canvas.width = W * scale; canvas.height = height * scale;
  canvas.style.cssText = `width:${W * size}px;height:${height * size}px`;
  x.setTransform(scale, 0, 0, scale, 0, 0);
  paperPath(x, height); x.fillStyle = PAPERS[paperNow()]; x.fill();
  drawSlip(x, slip);
  const blank = slip.closing ? !slip.lines.length : !slip.written;
  canvas.setAttribute("aria-label", slip.closing ? `${slip.title}, ${slip.dates}. ${blank ? "No tab closed yet" : slip.left + "% left on the table"}` : slip.failed ? title + ": " + slip.failed : `${slip.title}, ${slip.dates}, ${number(slip.written)} tokens ${slip.all ? "read and written" : "written"} in ${slip.sessions || 0} sessions`);
  // What can be clicked on the paper itself.
  const spots = $("spots"), at = [...spots.children].indexOf(document.activeElement);
  spots.replaceChildren();
  spots.style.cssText = paperNow() === "night" ? "--spot:#ffffff1f;--spot-ink:#fff" : "--spot:#17191d17;--spot-ink:#17191d";
  if (!editing) for (const part of parts) {
    const spot = add(spots, "button"), first = part.what === "bar" && new Date(slip.from * 1000), smaller = kind === "year" ? "month" : "day";
    const start = first && (kind === "year" ? new Date(first.getFullYear(), part.bar) : new Date(first.getFullYear(), first.getMonth(), first.getDate() + part.bar)).getTime() / 1000;
    spot.style.cssText = `left:${22 + (part.left ?? 12)}px;width:${part.wide ?? W - 24}px;top:${part.from + 3}px;height:${part.to - part.from}px`;
    if (first) spot.tabIndex = -1;
    spot.setAttribute("aria-label", first ? smaller === "month" ? MONTHS[part.bar] : numeric(start) : part.what === "total" ? "The total, write it another way" : part.what === "everybody" ? "Everybody's receipt" : "Only " + part.name);
    spot.onclick = first ? () => turnTo(smaller, stepsTo(smaller, start, seconds())) : part.what === "total" ? nextNumbers : () => { only = part.what === "everybody" ? null : part.what; printSlip(); };
  }
  spots.children[at]?.focus({ preventScroll: true });
  for (const id of ["copy", "save", "post"]) $(id).disabled = blank;
  fit();
  return height;
}
function printSlip() {
  const canvas = $("slip"), height = showSlip();
  if (still.matches || editing) return;
  // Paper feeds line by line, and waits a moment at each rule, as a print head does.
  canvas.getAnimations().forEach(old => old.cancel());
  $("spots").hidden = true;
  const lines = Math.ceil(height / 16), frames = Array.from({ length: lines + 1 }, (_, i) => ({ transform: `translateY(${-height * (1 - i / lines)}px)`, offset: Math.min(1, (i / lines) ** .85), easing: "steps(1, end)" }));
  const run = canvas.animate(frames, { duration: 1100 });
  run.onfinish = run.oncancel = () => { $("spots").hidden = false; };
}
$("bay").onclick = () => $("slip").getAnimations().forEach(run => run.finish());

// The choices beside the small receipt. Every one shows on it at once.
function buildTools() {
  const box = $("tools"), kit = controls(box, buildTools), look = prefs.slip, title = text => add(box, "h3", "", text);
  box.replaceChildren();
  title("Numbers"); kit.pick(box, [["exact", "Exact"], ["short", "Short"]], look.numbers, numbers => changeSlip({ numbers }));
  title("Tokens"); kit.pick(box, [["written", "Written"], ["all", "All"]], look.count, count => changeSlip({ count }));
  const rolls = (label, colors, now, choose) => {
    title(label);
    const row = kit.pick(box, Object.keys(colors).map(name => [name, ""]), now, choose, "rolls");
    [...row.children].forEach((button, i) => { const name = Object.keys(colors)[i]; button.style.setProperty("--roll", colors[name]); button.style.setProperty("--dot", ["night", "ink"].includes(name) ? "#eef0f3" : "#17191d"); button.setAttribute("aria-label", name); });
  };
  rolls("Paper", PAPERS, paperNow(), paper => changeSlip({ paper }));
  rolls("Behind it", DESKS, deskNow(), desk => changeSlip({ desk }));
  title("Picture"); kit.pick(box, [["tall", "Tall"], ["square", "Square"], ["paper", "Cut"]], look.shape, shape => changeSlip({ shape }));
  title("On it");
  const two = add(box, "div", "two");
  for (const [line, label] of [["who", "Agents"], ["chart", "Chart"], ["facts", "Facts"], ["models", "Models"], ["cost", "Cost"], ["code", "Barcode"]]) kit.check(two, label, look[line], on => changeSlip({ [line]: on }));
  title("Your name or handle"); kit.field(box, look.name, 24, "Your name or handle", name => changeSlip({ name }));
}

// 4 by 5 is the tallest a timeline shows whole. "Cut" is the paper alone, with nothing behind it.
function picture() {
  const canvas = document.createElement("canvas"), x = canvas.getContext("2d"), { height } = drawSlip(x, slip, true), shape = prefs.slip.shape, alone = shape === "paper";
  const wide = alone ? W * 3 : 1080, tall = alone ? height * 3 : shape === "square" ? 1080 : 1350, scale = alone ? 3 : Math.min(2.1, (tall - 110) / height);
  canvas.width = wide; canvas.height = tall;
  if (!alone) { x.fillStyle = DESKS[deskNow()]; x.fillRect(0, 0, wide, tall); }
  x.setTransform(scale, 0, 0, scale, (wide - W * scale) / 2, (tall - height * scale) / 2);
  x.save(); if (!alone) { x.shadowColor = "#17191d55"; x.shadowBlur = 40; x.shadowOffsetY = 16; } paperPath(x, height); x.fillStyle = PAPERS[paperNow()]; x.fill(); x.restore();
  drawSlip(x, slip);
  return canvas.toDataURL("image/png").split(",")[1];
}
function answer(button, text, back) {
  button.textContent = text;
  clearTimeout(button.later);
  button.later = setTimeout(() => { button.textContent = back; fit(); }, 2200);
}
$("copy").onclick = async () => { const ok = await attempt(async () => { await desktop.image.copy(picture()); return true; }); answer($("copy"), ok ? "Copied" : "Failed", "Copy"); };
$("save").onclick = async () => { const ok = await attempt(() => desktop.image.save(picture(), "Bar Tab, " + slip.title.toLowerCase())); answer($("save"), ok === true ? "Saved" : ok === false ? "Save" : "Failed", "Save"); };
// X takes no picture through a link. With permission the app pastes it into X's own box, else it waits on the clipboard.
async function post() {
  const data = picture(), pastes = await attempt(() => desktop.paste.allowed()), copied = await attempt(async () => { await desktop.image.copy(data); return true; });
  answer($("post"), !copied ? "Failed" : pastes ? "Pasting" : "Copied", "Post on X");
  if (copied) setTimeout(() => attempt(() => desktop.image.post(data, prefs.post)), pastes ? 300 : 1000);
}
$("post").onclick = async () => {
  if (prefs.paste || !desktop?.paste || await attempt(() => desktop.paste.allowed())) return post();
  $("ask").hidden = false; fit();
};
$("allow").onclick = () => { change({ paste: true }); $("ask").hidden = true; fit(); attempt(() => desktop.paste.allow()); };
$("myself").onclick = () => { change({ paste: true }); $("ask").hidden = true; fit(); post(); };

// ---- settings ----

function change(next) {
  raw = { ...raw, ...next };
  setPrefs(JSON.stringify(raw));
  const text = JSON.stringify(raw);
  if (trying) return refresh();
  if (desktop?.prefs) attempt(() => desktop.prefs.set(text)); else if (!granted) attempt(() => localStorage.setItem("prefs", text));
  builtFor = "";
  refresh();
}
const changeIn = (key, id, next) => change({ [key]: { ...raw[key], [id]: typeof next === "object" ? { ...raw[key]?.[id], ...next } : next } });
const LABELS = { resets: "Reset times", five: "5 hours", sessions: "Sessions", total: "Total", cost: "Cost", hours: "Hours", detail: "Models", pace: "Even pace" };
const EVENTS = { low: "Running low", back: "Refilled", turn: "Your turn", done: "Finished" };
let page = "look";
const REAL = "button:not(.mini *), input";  // not the ones in the small picture of the tab
// Builds a screen anew, and what had the keyboard keeps it.
function anew(box, build) {
  const at = [...box.querySelectorAll(REAL)].indexOf(document.activeElement);
  build(); fit();
  box.querySelectorAll(REAL)[at]?.focus({ preventScroll: true });
}
// The few controls every screen shares. `again` builds the screen anew after a choice.
function controls(box, again) {
  const renew = () => anew(box, () => { again(); settled = clicked; });
  const kit = {
    rule(text) { const line = add(box, "div", "fh"); add(line, "span", "", text); add(line, "i"); return line; },
    pick(parent, options, now, choose, className = "", spoken = "") {
      const row = add(parent, "div", "pick " + className);
      if (spoken) { row.setAttribute("role", "group"); row.setAttribute("aria-label", spoken); }
      for (const [value, label] of options) {
        const button = add(row, "button", "", label);
        button.setAttribute("aria-pressed", String(value === now));
        button.onclick = () => { choose(value); renew(); };
        if (!className.startsWith("pages")) tryOut(button, () => choose(value));
      }
      return row;
    },
    check(parent, label, on, choose, spoken, idle) {
      const button = add(parent, "button", "check");
      button.disabled = !!idle;
      add(button, "i"); if (label) add(button, "span", "", label);
      button.setAttribute("role", "checkbox"); button.setAttribute("aria-checked", String(on));
      if (spoken) button.setAttribute("aria-label", spoken);
      button.onclick = () => { choose(!on); renew(); };
      tryOut(button, () => choose(!on));
      return button;
    },
    field(parent, value, most, label, choose, plain) {
      const input = add(parent, "input", plain ? "plain" : "");
      input.value = value; input.maxLength = most; input.spellcheck = false; input.setAttribute("aria-label", label);
      input.onfocus = () => attempt(() => desktop?.window.typing?.(true));
      // A step to the next field, or the window taking the keyboard, blurs for a moment. Only a real end counts.
      input.onblur = () => setTimeout(() => { if (document.activeElement?.tagName !== "INPUT") attempt(() => desktop?.window.typing?.(false)); }, 200);
      input.oninput = () => choose(input.value);
      input.onkeydown = event => { if (event.key === "Enter") input.blur(); };
      return input;
    },
    rolls(parent, now, choose) {
      const row = kit.pick(parent, CHOICES.paper.map(name => [name, ""]), now, choose, "rolls");
      [...row.children].forEach((button, i) => { button.style.setProperty("--roll", PAPERS[CHOICES.paper[i]]); button.setAttribute("aria-label", CHOICES.paper[i] + " paper"); });
    },
  };
  return kit;
}
// ---- the app itself: what lives in macOS and not on the page ----

const appKit = () => desktop?.app || (desktop ? null : exampleApp);
let mac = null;
// Asked again whenever a screen shows it, because it can change behind its back, in System Settings or with a right-click.
async function askApp(change) {
  const got = await attempt(() => change ? appKit().set(change) : appKit().state());
  if (!got || mac && Object.keys(got).every(key => got[key] === mac[key])) return;  // never by their order, the app sends them in any
  mac = got;
  if (screen === "home") refresh();
  else if ((screen === "settings" || screen === "guide") && document.activeElement?.tagName !== "INPUT") anew($(screen), screen === "guide" ? buildGuide : buildSettings);
}
function buildApp(box, { rule, check, pick }) {
  const now = mac || {}, blocked = now.login === "blocked";
  rule("On this Mac");
  check(box, "Open when my Mac starts", now.login === "on", on => askApp({ login: on }), "", blocked || now.placed === false);
  if (blocked) { const line = add(box, "div", "r"); add(line, "span", "q", "It is switched off in System Settings"); add(line, "button", "plain-link", "Open").onclick = () => attempt(() => appKit().open("login")); }
  else if (now.placed === false) add(box, "p", "q", "Move Bar Tab to your Applications folder first");
  check(box, "Pin the tab to the desktop", !!now.pinned, on => askApp({ pinned: on }));
  check(box, "Show it in screen recordings", !!now.sharing, on => askApp({ sharing: on }));
  rule("Open the tab with");
  pick(box, [["t", "Ctrl Opt T"], ["b", "Ctrl Opt B"], ["off", "Only the icon"]], now.key || "t", key => askApp({ key }), "pages", "Shortcut");
  rule("Bar Tab " + (now.version || "")).style.marginTop = "16px";
  const line = add(box, "div", "pick notes");
  for (const [what, label] of [["releases", "See the newest"], ["problem", "Report a problem"], ["quit", "Quit"]]) add(line, "button", "", label).onclick = () => attempt(() => appKit().open(what));
}
// Whether notes come at all, above the choice of which.
function buildPause(box, { pick }) {
  const until = mac?.paused || 0;
  pick(box, [["on", "On"], ["hour", "Off 1 hour"], ["tomorrow", "Off today"], ["forever", "Off"]], until < 0 ? "forever" : until ? "" : "on", choice => askApp({ pause: choice }), "pages notes", "Notifications");
  const said = until > 0 ? "Off until " + dayTime(until, seconds(), true) : mac?.held ? "They wait while your microphone or camera is on" : "";
  if (said) add(box, "p", "q", said).style.margin = "4px 0 0";
}

// ---- the walkthrough and the guide ----

// The stop is kept in the preferences, so it goes on where it was when the tab closed in between.
function walkTo(stop) {
  change({ tour: stop >= 0 && stop < stops().length ? stop : undefined });
  if (stop === 0) attempt(() => appKit().pulse());  // the icon it speaks of blinks
}
function setLead() {
  const list = stops(mac?.key), at = Math.min(prefs.tour, list.length - 1), home = $("home"), stop = list[at];
  $("lead").hidden = !stop; home.classList.toggle("led", !!stop);
  if (!stop) return void delete home.dataset.lit;
  if (home.dataset.lit === stop.id && $("lead-say").textContent === stop.say && $("lead-at").childElementCount === list.length) return;
  home.dataset.lit = stop.id;
  $("lead-icon").hidden = stop.id !== "icon"; drawSmall($("lead-icon"));
  $("lead-name").textContent = stop.name; $("lead-say").textContent = stop.say;
  const dots = $("lead-at");
  if (dots.childElementCount !== list.length) { dots.replaceChildren(); list.forEach((one, i) => { const dot = add(dots, "button"); add(dot, "i"); dot.onclick = () => walkTo(i); }); }
  [...dots.children].forEach((dot, i) => { dot.setAttribute("aria-label", `${i + 1} of ${list.length}, ${list[i].name}`); dot.toggleAttribute("aria-current", i === at); dot.firstChild.className = i <= at ? "done" : ""; });
  $("lead-next").textContent = at === list.length - 1 ? "Done" : "Next";
  $("lead-skip").style.visibility = at === list.length - 1 ? "hidden" : "";
}
$("lead-next").onclick = () => walkTo(Math.min(prefs.tour, stops().length - 1) + 1);
$("lead-skip").onclick = () => walkTo(-1);

// The menu bar icon, as the app draws it.
function drawSmall(box) {
  box.replaceChildren();
  for (const tab of tabs.length ? tabs : [{ week: 60 }, { week: 90 }, { week: 30 }]) add(box, "b").style.setProperty("--left", (tab.week ?? 100) + "%");
}
let leaf = "where", stopped = "icon";
function buildGuide() {
  const box = $("guide");
  box.replaceChildren();
  const top = add(box, "div", "top"), back = add(top, "button", "back", "Back"), kit = controls(box, buildGuide);
  back.style.marginLeft = "-8px"; back.onclick = () => go("home");
  add(top, "h2", "", "Guide");
  kit.pick(box, [["where", "What's where"], ["tips", "Tips"]], leaf, value => { leaf = value; }, "pages");
  mini = null; askApp();
  if (leaf === "where") buildWhere(box); else buildTips(box, kit);
}
// The small tab beside the names: pointing at a name lights its part, and a click keeps it lit.
function buildWhere(box) {
  const look = add(box, "div", "look"), small = add(look, "button", "mini"), side = add(look, "div", "side"), list = stops(mac?.key);
  small.setAttribute("aria-label", "The tab"); small.onclick = () => go("home");
  if (!list.some(s => s.id === stopped)) stopped = "icon";
  const names = add(side, "div", "stops"), say = add(side, "p");
  mini = small; drawMini();
  const bar = document.createElement("div"); bar.className = "top-bar"; small.prepend(bar);
  add(bar, "u"); drawSmall(add(bar, "span")); add(bar, "u"); add(bar, "u");
  const light = id => {
    say.textContent = list.find(s => s.id === id).say;
    small.querySelector("#home").dataset.lit = id; bar.classList.toggle("on", id === "icon");
    for (const button of names.children) button.setAttribute("aria-pressed", String(button.dataset.stop === id));
  };
  for (const stop of list) {
    const button = add(names, "button", "", stop.name); button.dataset.stop = stop.id;
    button.onpointerenter = button.onfocus = () => light(stop.id);
    button.onpointerleave = button.onblur = () => light(stopped);
    button.onclick = () => { stopped = stop.id; light(stop.id); };
  }
  light(stopped);
  const walk = add(box, "button", "wide main", "Show me around"); walk.onclick = () => { go("home"); walkTo(0); };
}
function buildTips(box, { rule, check }) {
  const got = tips(data, seconds()), turn = prefs.messages.turn;
  const tip = (when, words) => { rule(when); const one = add(box, "div", "tipped"); add(one, "p", "", words); return one; };
  const live = (one, name, value, open) => { const line = add(one, "button", "live"); add(line, "span", "", name); add(line, "span", "", value); line.onclick = open; line.classList.add("opens"); };
  const start = tip("Before you start", "Begin with the plan that has the most left for the days until it refills.");
  if (got.first) live(start, got.first.name, got.first.left + "% left" + (got.first.until ? ", refills " + got.first.until : ""), () => { go("home"); if (picked !== got.first.id) openAccount(got.first.id); });
  const last = tip("To make it last", "Start a new chat for a new job. Every step reads the whole chat again.");
  if (got.read) live(last, "In 7 days", number(got.read) + " tokens read for each written", () => { go("home"); if (picked) openAccount(null); while (RANGES[range][0] !== "7d") $("sum").click(); });
  const wait = tip("While they work", "Let a notification tell you when it's your turn, so nobody waits.");
  check(wait, EVENTS.turn, turn.on, on => changeIn("messages", "turn", { on }));
  const over = tip("When a week ends", got.over ? "What's left over is lost. This plan had the most, so give it more to do." : "What's left over is lost. Closed, under Receipts, shows which plan had room.");
  if (got.over) live(over, got.over.name, got.over.left + "% left over last week", () => { period = { kind: "closed", back: 0 }; openReceipts(got.over.id); });
}

// The home screen as a small picture: the real one, drawn unseen with other choices and copied. Nothing in it moves.
let trying = false, mini = null;
function drawMini(choose) {
  if (!mini?.isConnected) return;
  const before = { raw, picked, idleOpen, everyRow, hoverAccount, folding, screen, fillAt, chads }, unseen = Object.fromEntries(spots.map(({ id, shown, met, stepAt }) => [id, { shown, met, stepAt }])), home = $("home"), shut = $("detail").hidden, now = performance.now();
  trying = true; raw = { ...raw, tour: undefined }; setPrefs(JSON.stringify(raw)); folding = 1; picked = null; idleOpen = everyRow = false; hoverAccount = -1; screen = "home"; builtFor = rowsFor = "";
  $("detail").hidden = true; home.hidden = false; home.classList.add("unseen");
  if (choose) choose(); else refresh();
  for (const s of spots) s.shown = s.target;
  heights = bars(displayHours()); fillAt = -1e9; flip = null; chads = []; current = null;
  drawPunches(now); drawStrip(now); drawMarks(0);
  const tall = home.offsetHeight, scale = Math.min(168 / 420, 332 / tall), copy = home.cloneNode(true), from = home.querySelectorAll("canvas");
  copy.classList.remove("unseen");
  copy.querySelectorAll("canvas").forEach((canvas, i) => { if (from[i].width && from[i].height) canvas.getContext("2d").drawImage(from[i], 0, 0); });
  const root = document.createElement("div"), card = add(root, "div", "card");
  root.inert = true; root.className = $("root").className; root.style.cssText = `transform:scale(${scale});left:${(188 - 420 * scale) / 2}px`;
  add(card, "div", "sheet"); card.append(copy);
  mini.replaceChildren(root);
  home.hidden = true; home.classList.remove("unseen"); $("detail").hidden = shut;
  ({ raw, picked, idleOpen, everyRow, hoverAccount, folding, screen, fillAt, chads } = before);
  setPrefs(JSON.stringify(raw)); builtFor = rowsFor = "";
  readColors(); tabs = view(data || { running: [], accounts: {}, generated_at: seconds() }, seconds()).accounts; setSpots();
  for (const s of spots) Object.assign(s, unseen[s.id]);  // what has yet to fall on the real one still does
  trying = false;
}
// Pointing at a choice shows it on the small tab, and leaving takes it back. After a click it shows what is, until the next one.
let settled = "", clicked = "";
function tryOut(button, choose) {
  const name = () => [...$("settings").querySelectorAll(REAL)].indexOf(button);
  button.onpointerenter = button.onfocus = () => { if (mini?.isConnected && settled !== name()) { settled = ""; drawMini(choose); } };
  button.onpointerleave = button.onblur = () => { if (!mini?.isConnected || !button.isConnected) return; settled = ""; drawMini(); };
  button.addEventListener("click", () => { clicked = name(); }, true);
}
const showAmount = value => change({ show: Object.fromEntries(PARTS.map(part => [part, AMOUNTS[value].includes(part)])) });
function buildSettings() {
  const box = $("settings");
  box.replaceChildren();
  const top = add(box, "div", "top"), back = add(top, "button", "back", "Back");
  back.style.marginLeft = "-8px"; back.onclick = () => go("home");
  add(top, "h2", "", "Settings");
  const { rule, pick, check, field, rolls } = controls(box, buildSettings);
  pick(box, [["look", "Look"], ["accounts", "Accounts"], ["words", "Words"], ["app", "App"]], page, value => { page = value; }, "pages");
  if (page === "app" || page === "words") askApp();
  if (page === "look") {
    const look = add(box, "div", "look"), small = add(look, "button", "mini"), side = add(look, "div", "side");
    small.setAttribute("aria-label", "How it looks, back to the tab"); small.onclick = () => go("home");
    add(side, "h3", "", "How much");
    pick(side, [["glance", "Glance"], ["regular", "Regular"], ["full", "Full"]], amount(prefs.show), showAmount, "", "How much");
    add(side, "h3", "", "Paper");
    rolls(side, prefs.paper, value => change({ paper: value }));
    for (const [key, label, options] of [["ink", "Ink", [["black", "Black"], ["account", "By account"]]], ["bars", "Bars", [["auto", "Auto"], ["upright", "Upright"], ["lying", "Lying"]]],
                                         ["edge", "Edge", [["round", "Round"], ["torn", "Torn"]]], ["light", "Light", [["system", "Auto"], ["light", "Light"], ["dark", "Dark"]]]]) {
      add(side, "h3", "", label); pick(side, options, prefs[key], value => change({ [key]: value }), "", label);
    }
    rule("On the tab");
    const parts = add(box, "div", "two"), needs = { cost: "total", detail: "sessions" };
    for (const part of PARTS) check(parts, LABELS[part], prefs.show[part], on => change({ show: { ...prefs.show, [part]: on } }), "", !prefs.show[needs[part] || part] && needs[part]);
    mini = small; drawMini();
  } else if (page === "accounts") {
    rule("Shown, and on receipts");
    for (const [id, name] of ACCOUNTS) {
      const own = prefs.accounts[id], row = add(box, "div", "who");
      check(row, "", own.show, on => changeIn("accounts", id, { show: on }), "Show " + own.name);
      field(row, own.name, 14, "Name of " + name, value => changeIn("accounts", id, { name: value }));
      check(row, "Receipt", own.receipt, on => changeIn("accounts", id, { receipt: on }), own.name + " on receipts");
    }
    const { since = {}, size, reading: more } = data?.history || {}, counted = ACCOUNTS.filter(([id]) => since[id]);
    if (counted.length) {
      rule("Counted since");
      const list = add(box, "div", "since");
      for (const [id] of counted) { add(list, "span", "", prefs.accounts[id].name); add(list, "span", "", numeric(since[id])); }
      add(box, "p", "small", (more ? "Older logs are still being read. " : "") + "It takes " + megabytes(size) + " on this Mac, and stays when a tool deletes its logs.");
    }
    if (setupKit()) { const find = add(box, "button", "plain-link", "Find agents on this Mac"); find.onclick = () => go("setup"); }
  } else if (page === "app") buildApp(box, { rule, check, pick });
  else {
    rule("Notifications");
    buildPause(box, { pick });
    for (const [kind, label] of Object.entries(EVENTS)) {
      const own = prefs.messages[kind];
      check(box, label, own.on, on => changeIn("messages", kind, { on }));
      const line = add(box, "div"); line.style.marginBottom = "6px";
      field(line, own.text, 80, label + ", the words", value => changeIn("messages", kind, { text: value }));
    }
    check(box, "Shows in the strip", prefs.shows, on => change({ shows: on }));
    rule("Receipts");
    const line = (label, value, most, key, plain) => { const row = add(box, "label", "line"); add(row, "span", "", label); field(row, value, most, label, text => change({ [key]: text }), plain); };
    line("Sign off", prefs.signoff, 34, "signoff");
    line("X post", prefs.post, 200, "post", true);  // in a face with small letters, as it will read on X
  }
}

// ---- setting up ----

// The app finds the agents by the logs they keep. Nobody has to know where those are.
let first = false, setup = { stage: "find", found: [], python: true };
const setupKit = () => desktop?.setup || (desktop ? null : exampleSetup);
const lastUsed = when => { const days = Math.floor((new Date().setHours(24, 0, 0, 0) / 1000 - when) / 86400); return !when ? "" : days < 1 ? "today" : days < 2 ? "yesterday" : days < 60 ? days + " days ago" : numeric(when); };
async function findAgents() {
  setup = { stage: "find", found: [], python: true };
  buildSetup(); fit();
  const [got] = await Promise.all([attempt(() => setupKit().find()), new Promise(done => setTimeout(done, still.matches ? 0 : 700))]);
  const any = (got?.accounts || []).some(a => a.chosen);
  setup = { stage: "pick", python: got ? got.python !== false : true, failed: !got, found: (got?.accounts || []).map(a => ({ ...a, on: any ? a.chosen : true })) };
  if (screen === "setup") { buildSetup(); fit(); }
}
function buildSetup() {
  const box = $("setup"), again = () => { buildSetup(); }, { rule, pick, check, field, rolls } = controls(box, again);
  box.replaceChildren();
  const top = add(box, "div", "top");
  if (!first && setup.stage !== "read") { const back = add(top, "button", "back", "Back"); back.style.marginLeft = "-8px"; back.onclick = () => { page = "accounts"; go("settings"); }; }
  add(top, "h2", "", first ? "Open a tab" : "Agents");
  if (setup.stage === "place") {  // opened from the disk image or from Downloads
    add(box, "p", "", "Bar Tab isn't in your Applications folder yet. Drag it there first, then open it from there.");
    const quit = add(box, "button", "wide main", "Quit, I'll drag it over"); quit.onclick = () => attempt(() => appKit().open("quit"));
    const on = add(box, "button", "plain-link", "Go on without"); on.style.marginTop = "6px"; on.onclick = findAgents;
    return;
  }
  if (setup.stage === "find") {
    const line = add(box, "div", "looking"), mark = add(line, "canvas", "mark"); mark.width = mark.height = 33; mark.dataset.busy = "";
    add(line, "span", "", "Looking for agents on this Mac");
    return walkMarks();
  }
  if (setup.stage === "pick") {
    if (!setup.python) {
      add(box, "p", "", "To read their logs, Bar Tab needs Apple's free command line tools. They are not on this Mac yet.");
      const get = add(box, "button", "wide main", "Get them from Apple"); get.onclick = () => attempt(() => setupKit().tools());
      const look = add(box, "button", "plain-link", "I have them now"); look.onclick = findAgents;
      return;
    }
    add(box, "p", "", setup.failed ? "The search did not work. Try it again." : setup.found.length ? (first ? "Bar Tab shows what's left of your AI plans. " : "") + "These agents keep logs on this Mac. Which ones go on your tab?" : "No agent has kept logs on this Mac yet. Use one for a moment, then look again.");
    setup.found.forEach(a => {
      const row = add(box, "div", "who");
      check(row, "", a.on, on => { a.on = on; }, "Use " + a.label);
      field(row, a.name, 14, "Name of " + a.label, value => { a.name = value; });
      add(row, "span", "q small", number(a.logs) + (a.logs === 1 ? " log, " : " logs, ") + lastUsed(a.last));
    });
    const more = add(box, "div", "r"); more.style.marginBottom = "8px";
    const folder = add(more, "button", "plain-link", "Add a folder"), look = add(more, "button", "plain-link", "Look again");
    look.onclick = findAgents;
    folder.onclick = async () => {
      const got = await attempt(() => setupKit().folder());
      const same = got && setup.found.find(a => a.home === got.home && a.tool === got.tool);
      if (same) same.on = true; else if (got) { const id = got.id; for (let n = 2; setup.found.some(a => a.id === got.id); n++) got.id = id + "-" + n; setup.found.push({ ...got, on: true }); }
      setup.said = got === false ? "That folder holds no agent logs" : ""; buildSetup(); fit();
    };
    if (setup.said) add(box, "p", "low", setup.said);
    const some = setup.found.some(a => a.on), open = add(box, "button", "wide main", first ? "Open the tab" : "Use these");
    open.disabled = !some;
    open.onclick = saveAgents;
    if (first) add(box, "p", "q small", "It only reads, and uses up none of your plans. Your numbers stay on this Mac.").style.cssText = "margin:10px 0 2px;text-align:center";
    return;
  }
  rule("Reading the logs");
  const fill = add(box, "canvas"); fill.id = "reading"; fill.width = W * 2; fill.height = 88; fill.style.cssText = `display:block;width:${W}px;height:44px`;
  const said = add(box, "div", "r q"); said.style.margin = "8px 0 4px"; add(said, "span").id = "read-what"; add(said, "span").id = "read-much";
  rule("Meanwhile, how it looks");
  pick(box, [["glance", "Glance"], ["regular", "Regular"], ["full", "Full"]], amount(prefs.show), showAmount);
  const papers = add(box, "div"); papers.style.margin = "8px 0 10px"; rolls(papers, prefs.paper, value => change({ paper: value }));
  if (first && mac?.placed === false) add(box, "p", "", "Move Bar Tab to your Applications folder when you're done here, so it's back after a restart.");
  else if (first) check(box, "Open when my Mac starts", setup.login !== false, on => { setup.login = on; askApp({ login: on }); }).style.marginBottom = "12px";
  const open = add(box, "button", "wide main", "Open"); open.id = "read-done"; open.disabled = true;
  open.onclick = () => {
    if (first && mac?.placed !== false) askApp({ login: setup.login !== false });
    setup = { stage: "find", found: [], python: true }; first = false; builtFor = rowsFor = "";
    go("home"); feed();
    if (prefs.tour === 0) walkTo(0);
  };
  showReading();
}
let reading = null;
function showReading() {
  const canvas = $("reading");
  if (!canvas || !reading) return;
  const x = canvas.getContext("2d"), lit = reading.ready ? 100 : Math.min(99, reading.total ? reading.done / reading.total * 100 | 0 : 0);
  x.setTransform(2, 0, 0, 2, 0, 0); x.clearRect(0, 0, W, 44);
  for (let k = 0; k < 100; k++) { const [px, py, pw, ph] = punch({ x: 0, y: 0, w: W, h: 44 }, true, k); x.fillStyle = k < lit ? colors.ink : colors.pale; x.fillRect(px, py, pw, ph); }
  $("read-what").textContent = reading.ready ? "All read" : mac?.trouble ? mac.trouble : reading.total && reading.done >= reading.total ? "Asking for the limits" : "Newest 30 days";
  $("read-much").textContent = reading.total ? number(reading.done) + " of " + number(reading.total) + " logs" : "";
  $("read-done").disabled = !reading.ready;
}
async function saveAgents() {
  const from = seconds(), chosen = setup.found.filter(a => a.on).map(({ on, logs, last, chosen, ...a }) => ({ ...a, name: a.name.trim() || a.label.slice(0, 14) }));
  setup.stage = "read"; reading = { done: 0, total: 0 };
  buildSetup(); fit();
  try { await setupKit().save(chosen); } catch (error) { setup.stage = "pick"; setup.said = "That was not saved: " + String(error?.message || error).toLowerCase(); reading = null; buildSetup(); return fit(); }
  if (first) change({ tour: 0 });  // kept from here on, also when somebody quits before it is all read
  await readOn(from, chosen.map(a => a.id).join());
}
// Waits for the first count and shows how far it is.
async function readOn(from, ids) {
  while (!reading.ready && screen === "setup") {
    await new Promise(done => setTimeout(done, 400));
    const step = await attempt(() => setupKit().progress());
    if (step) Object.assign(reading, step);
    if (desktop) await attempt(load);
    reading.ready = desktop ? !!data && data.generated_at >= Math.floor(from) && (!ids || Object.keys(data.accounts).join() === ids) : reading.done >= reading.total;
    refresh(); showReading();
  }
}
function walkMarks() {
  const tick = () => { if (screen !== "setup" || setup.stage !== "find") return; drawMarks(still.matches ? -2 : performance.now() / (2 * BEAT) | 0); setTimeout(tick, 2 * BEAT); };
  tick();
}

// ---- opening ----

function feed() {
  $("card").getAnimations().forEach(old => old.cancel());
  if (still.matches) return;
  $("card").animate([{ transform: "translateY(-102%)" }, { transform: "none" }], { duration: 420, easing: "steps(18, end)" });
  fillAt = performance.now() + 260;
  kick();
}
// The Mac app calls these: raise() before the window shows, opened() after a click on the icon.
function raise() {
  if (screen !== "home" && !first && setup.stage !== "read") go("home");
  if (!still.matches) $("card").animate([{ transform: "translateY(-102%)" }, { transform: "translateY(-102%)" }], { duration: 1000 });
}
function opened() {
  sized = 0;  // asks for its height again, there may be more room here
  if (performance.now() > nextShow) planShow();
  tick();
  feed();
  if (screen === "setup" && setup.stage === "pick" && !setup.python) findAgents();  // Apple's tools may be there by now
  if (prefs.tour >= 0) askApp();  // the shortcut it names may be another one
  if (prefs.tour === 0 && screen === "home") attempt(() => appKit().pulse());
}
async function probe() {
  return { receipt: await attempt(() => desktop.receipt("month", "2020-02-10")), refused: await attempt(() => desktop.receipt("decade", "2020-02-10")) === undefined, names: tabs.map(a => a.name), weeks: tabs.map(a => a.week), rows: [...document.querySelectorAll("#rows .session b")].map(b => b.textContent),
           example: document.body.classList.contains("page"), granted, height: sized, prefs: raw.test, note: paperFor("codex") };
}

async function load() {
  const { mtimeMs } = await desktop.fs.stat(PATH);
  if (mtimeMs === seen) return;
  const next = JSON.parse(await desktop.fs.readFile(PATH, "utf8"));
  view(next, seconds());
  const before = data;
  data = next; seen = mtimeMs;
  if (!before) return;
  queue = [...queue, ...news(before, next, seconds())].slice(0, 3);
}
async function tick() {
  if (desktop?.fs) await load().then(() => { failed = false; }, () => { failed = true; });
  if (!hidden() && (failed || seconds() - (data?.generated_at || 0) > 300)) await askApp(); else if (mac?.trouble) mac.trouble = "";
  if (screen === "home" || !sized) refresh();
  tellTime();
  await fitting;
}
// On the hour the strip says what time it is.
let lastHour = new Date().getHours();
function tellTime() {
  const date = new Date(), hour = date.getHours();
  if (hour !== lastHour && !hidden() && date.getMinutes() === 0) { hourMessage = oclock(hour).replace(" ", ":00 "); kick(); }
  lastHour = hour;
}
function showMenu(event) {
  event.preventDefault();
  attempt(() => desktop.Menu.popup([
    { label: "Move to", submenu: [["Top left", "top_left"], ["Top right", "top_right"], ["Bottom left", "bottom_left"], ["Bottom right", "bottom_right"]]
      .map(([label, anchor]) => ({ label, click: () => attempt(async () => { await desktop.window.place({ anchor, margin: 16 }); sized = 0; fit(); }) })) },
    { label: "Print something", click: () => play() },
    { label: "Settings", click: () => go("settings") },
  ]));
}

// ---- in a browser: made-up data ----

function exampleData(now) {
  const week = (used_pct, days) => ({ window: "week", used_pct, resets_at: now + days * 86400 });
  const five = (used_pct, hours) => ({ window: "5h", used_pct, resets_at: now + hours * 3600 });
  const day = [0, 0, 0, 0, 0, 0, 0, 1, 3, 6, 9, 8, 4, 7, 10, 12, 9, 6, 3, 5, 8, 7, 4, 2], here = new Date(now * 1000);
  const make = (seed, k) => Array.from({ length: 65 }, (_, i) => Math.round(day[(here.getHours() + 72 - 64 + i) % 24] * (.4 + noise(i, seed)) * k * 9000));
  const sum = list => list.reduce((a, b) => a + b, 0);
  const account = (seed, k, ...windows) => { const hours = make(seed, k), one = sum(hours.slice(-24));
    return { limits: { status: "ok", windows }, hours, usage: { "24h": spread(one, 1), "7d": spread(one, 6.3), "30d": spread(one, 22.7) } }; };
  const session = (account, name, model, minutes, state = "working") => ({ id: name, account, name, model, state, since: now - minutes * 60 });
  const named = { "claude-ultra": ["Ultra", "Claude Ultra"], "claude-pro": ["Pro", "Claude Pro"], "claude-work": ["Team", "Claude Team", true], codex: ["Codex", "Codex"], muse: ["Muse", "Muse Code"], antigravity: ["Gemini", "Gemini"] };
  const month = one => Object.fromEntries(Array.from({ length: 31 }, (_, back) => {
    const output = Math.round(one * (.25 + noise(back, one % 89) * .9) * (back === 8 ? 5.2 : back === 9 ? 3.9 : back === 7 ? 1.8 : back % 7 === 4 ? .1 : 1));
    return [dateOf(new Date(here.getFullYear(), here.getMonth(), here.getDate() - back)), { output, tokens: output * 240, api_cost_usd: output * 1.9e-5, unpriced_tokens: 0 }];
  }));
  const spread = (one, days) => ({ days: days > 20 ? month(one) : {}, output: one * days, tokens: one * days * 240, api_cost_usd: one * days * 1.9e-5, projects: { Website: { output: one * days * .46 }, "Usage tracker": { output: one * days * .31 }, Newsletter: { output: one * days * .17 }, Home: { output: one * days * .06 } } });
  const midnight = days => new Date(here.getFullYear(), here.getMonth(), here.getDate() + days).getTime() / 1000, monday = -(here.getDay() + 6) % 7;
  const first = new Date(here.getFullYear(), here.getMonth(), 1).getTime() / 1000, long = new Date(here.getFullYear(), here.getMonth() + 1, 0).getDate();
  const SHARES = [["claude-ultra", 5, 332, { "claude-opus-5-6": .72, "claude-sonnet-5-6": .28 }], ["claude-pro", 1.6, 78, { "claude-sonnet-5-6": 1 }], ["claude-work", .9, 5, { "claude-opus-5-6": 1 }],
                  ["codex", 1.2, 11, { "gpt-6.3-astra": 1 }], ["muse", 1.4, 8, { "muse-wonder-full-1.0": 1 }], ["antigravity", .4, 9, { "gemini-3.5-pro": 1 }]];
  const recap = (from, to, count, until, seed) => ({ from, to, accounts: Object.fromEntries(SHARES.map(([id, k, sessions, models], i) => {
    const bars = Array.from({ length: count }, (_, n) => n >= until ? 0 : Math.round(count === 24 ? day[n] * (.4 + noise(n, seed + i)) * k * 9000 : (.35 + noise(n, seed + i)) * k * 1.1e6)), written = sum(bars);
    return [id, { written, tokens: written * 200, api_cost_usd: written * 1.9e-5, unpriced_tokens: 0, sessions: Math.max(1, Math.round(sessions * until / (count === 24 ? 170 : 7))),
                  models: Object.fromEntries(Object.entries(models).map(([m, s]) => [m, written * s])), projects: {}, bars, bars_all: bars.map(n => n * 200) }]; })) });
  const everything = {
    generated_at: Infinity,
    history: { since: Object.fromEntries(SHARES.map(([id], i) => [id, now - [231, 96, 60, 171, 45, 38][i] * 86400])), size: 1.7e6, reading: false },
    receipt: async (kind, back) => {
      const { from, to } = span(kind, back, now), start = new Date(from * 1000), count = { day: 24, week: 7, month: new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate(), year: 12 }[kind];
      const made = recap(from, to, count, back ? count : kind === "year" ? here.getMonth() + 1 : count, 50 + from / 86400 % 97);
      for (const [id, own] of Object.entries(made.accounts)) {
        const first = everything.history.since[id];
        if (kind === "year") own.bars = own.bars.map((n, i) => new Date(start.getFullYear(), i + 1).getTime() / 1000 > first ? n * 27 : 0);
        else if (first > from) own.bars = own.bars.map((n, i) => from + (i + 1) * (to - from) / count > first ? n : 0);
        if (kind === "year") own.sessions *= 27;
        own.written = sum(own.bars); own.tokens = own.written * 200; own.bars_all = own.bars.map(n => n * 200);
        own.api_cost_usd = own.written * 1.9e-5; if (!own.written) delete made.accounts[id];
      }
      return made;
    },
    accounts: { "claude-ultra": account(1, 5, week(91, 3)), "claude-pro": account(2, 1.6, five(69, 3), week(42, 2.4)), "claude-work": account(3, .9, five(10, 5), week(29, 4.2)),
                codex: account(4, 1.2, five(0, 5), week(0, 6)), muse: account(5, 1.4, five(100, 2), week(73, 1.3)), antigravity: account(6, .4, five(38, 3), week(16, 5.1)) },
    recaps: { today: recap(midnight(0), now, 24, here.getHours() + 1, 1), yesterday: recap(midnight(-1), midnight(0), 24, 24, 9), week: recap(midnight(monday), now, 7, 1 - monday, 17),
              last_week: recap(midnight(monday - 7), midnight(monday), 7, 7, 33), month: recap(first, now, long, here.getDate(), 41) },
    closed: Object.fromEntries([["claude-ultra", 4, [91, 88, 96]], ["claude-pro", 4.6, [58, 62, 88, 53, 45, 69]], ["claude-work", 2.8, [64]], ["codex", 1, [29, 60, 41]], ["muse", 5.7, [82]], ["antigravity", 1.9, [48, 30]]].map(([id, days, used]) =>
      [id, { weeks: used.map((used_pct, n) => { const at = now - (days + n * 7) * 86400; return { at, used_pct, read_at: at - 480 }; }), busiest: new Date((now - (days + 3) * 86400) * 1000).toLocaleDateString("sv") }])),
    running: [session("claude-ultra", "Website redesign", "claude-opus-5-6", 346), session("claude-ultra", "Usage tracker", "claude-sonnet-5-6", 65),
              session("claude-pro", "Research sweep", "claude-sonnet-5-6", 12), session("antigravity", "Video notes", null, 8),
              ...[["claude-ultra", "Launch plan", 4], ["claude-ultra", "Fix the sign-in bug", 21], ["claude-pro", "Read three papers", 38], ["codex", "Second look at payments", 64], ["claude-ultra", "Newsletter draft", 95],
                  ["claude-work", "Quarterly numbers", 140], ["claude-ultra", "Photo sorting script", 260], ["muse", "Rename the folders", 410], ["claude-pro", "Recipe parser", 900]].map(([account, name, ago]) => session(account, name, "claude-sonnet-5-6", ago, "waiting"))],
  };
  for (const [id, [name, label, secret]] of Object.entries(named)) {
    Object.assign(everything.accounts[id], { name, label, private: !!secret });
    for (const use of Object.values(everything.accounts[id].usage)) use.models = Object.fromEntries(Object.entries(SHARES.find(([other]) => other === id)[3]).map(([m, s]) => [m, { output: use.output * s }]));
  }
  return everything;
}
const exampleApp = {
  now: { version: "1.4", login: "on", placed: true, pinned: false, sharing: false, key: "t", held: false, paused: 0, trouble: "" },
  state: async () => ({ ...exampleApp.now }), open: async () => null, pulse: async () => null,
  set: async ({ login, pause, ...rest }) => { Object.assign(exampleApp.now, rest, login === undefined ? {} : { login: login ? "on" : "off" }, pause ? { paused: { hour: seconds() + 3600, tomorrow: seconds() + 6e4, forever: -1 }[pause] || 0 } : {}); return { ...exampleApp.now }; },
};
const exampleSetup = {
  find: async () => ({ python: true, accounts: [["claude", "Claude", "Claude Code", 1204, 0], ["claude-side", "Side", "Claude Side", 86, 1], ["codex", "Codex", "Codex", 311, 0], ["muse", "Muse", "Muse Code", 47, 5]]
    .map(([id, name, label, logs, days]) => ({ id, name, label, logs, last: seconds() - days * 86400, home: "." + id, tool: "claude" })) }),
  folder: async () => null, tools: async () => null,
  save: async () => { exampleSetup.from = Date.now(); return true; },
  progress: async () => ({ total: 1648, done: Math.min(1648, (Date.now() - exampleSetup.from) * .55 | 0) }),
};

// ---- start ----

async function start() {
  if (typeof claude !== "undefined") desktop = await attempt(() => claude.use("desktop"));
  await attempt(() => Promise.all(["Narrow", "Wide"].map(face => document.fonts.load(`20px "BarTab ${face}"`))));
  if (desktop?.fs) {
    granted = true;
    raw = parsed(desktop.prefs?.text) || {};
    setPrefs(desktop.prefs?.text);
    $("root").addEventListener("contextmenu", showMenu);
    first = !!desktop.setup?.needed;
    if (first || desktop.setup?.unread) await askApp();
    if (desktop.setup?.unread) { first = true; setup.stage = "read"; reading = { done: 0, total: 0 }; go("setup"); readOn(0); }
    else if (first) { if (mac?.placed === false) setup.stage = "place"; go("setup"); } else readColors();  // the first reading decides how tall the card is
    tick();
    setInterval(tick, 5000);
  } else {
    document.body.classList.add("page");
    const query = new URLSearchParams(location.search);
    raw = parsed(query.get("prefs")) || {};
    setPrefs(JSON.stringify(raw));
    data = exampleData(seconds());
    refresh(); feed();
    if (query.get("screen")) { if (query.get("page")) page = query.get("page"); if (query.get("period")) { const [kind, back] = query.get("period").split("."); period = { kind, back: +back || 0 }; } first = query.has("first"); query.get("screen") === "receipts" ? openReceipts(query.get("only")) : go(query.get("screen")); }
    if (query.has("edit")) { setEditing(true); showSlip(); }
    if (query.get("open")) { if (query.get("open") === "idle") $("idle").click(); else openAccount(query.get("open")); }
    setInterval(() => { if (screen === "home") refresh(); }, 5000);
    const use = id => { const [week] = data.accounts[id].limits.windows.slice(-1); week.used_pct = Math.min(99, week.used_pct + 1); refresh(); };
    const acts = [() => use("claude-ultra"), () => queue.push("Codex's week refilled"), () => use("claude-pro"), () => play(), () => queue.push("Your turn: Website redesign"), () => play()];
    setTimeout(function next() {
      if (!current && hoverAccount < 0 && hoverDay < 0) { acts[0](); acts.push(acts.shift()); kick(); }
      setTimeout(next, 7000);
    }, 4000);
  }
  planShow();
  scheme.addEventListener?.("change", refresh);
  calm.addEventListener?.("change", refresh);
  document.addEventListener("visibilitychange", () => {
    if (hidden()) { closeDays(); if (screen !== "home" && !first && setup.stage !== "read") go("home"); if (picked) { picked = null; $("detail").hidden = true; } idleOpen = everyRow = false; rowsFor = ""; clearTimeout(timer); timer = 0; if (frame) cancelAnimationFrame(frame); frame = 0; $("card").getAnimations().forEach(run => run.cancel()); }
    else { if (performance.now() > nextShow) planShow(); refresh(); }
  });
}
start();
