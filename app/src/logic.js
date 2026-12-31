// Pure functions only: tests/widget.test.mjs runs this block in Node, and the Mac app runs it for the icon and the notes.
// Times are in seconds, like usage.json.
let ACCOUNTS = [];  // [id, short name, long name, private], in the order of the file
function setAccounts(data) {
  const next = Object.entries(data?.accounts || {}).filter(([, a]) => a?.name || a?.label).map(([id, a]) => [id, (a.name || a.label).slice(0, 14), a.label || a.name, a.private === true]);
  if (!next.length || JSON.stringify(next) === JSON.stringify(ACCOUNTS)) return;
  ACCOUNTS = next;
  prefs = whole(saved);
}
const longName = id => ACCOUNTS.find(a => a[0] === id)?.[2] || id;

// ---- preferences ----

const PARTS = ["resets", "five", "sessions", "total", "cost", "hours", "detail", "pace"];
const AMOUNTS = { glance: ["resets"], regular: ["resets", "five", "sessions", "total", "cost", "hours"], full: PARTS };
const WORDS = { low: "{name}: {left}% of its {window} left", back: "{name}'s {window} refilled", turn: "Your turn: {session}", done: "Done: {session}" };
const CHOICES = { bars: ["auto", "upright", "lying"], paper: ["white", "canary", "pink", "blue", "green"], ink: ["black", "account"],
                  edge: ["round", "torn"], light: ["system", "light", "dark"] };
// How a receipt is printed. "same" and "auto" follow the panel's paper.
const PRINT = { numbers: ["exact", "short"], count: ["written", "all"], paper: ["same", "white", "canary", "pink", "blue", "green", "night"],
                desk: ["auto", "yellow", "sky", "mint", "coral", "rose", "ink", "snow"], shape: ["tall", "square", "paper"] };
const LINES = ["who", "chart", "facts", "models", "cost", "code"];

// Whatever was saved, made whole: unknown keys are dropped, missing or wrong ones get their default.
function whole(saved) {
  const from = saved && typeof saved === "object" ? saved : {}, text = (value, other, most) => typeof value === "string" ? value.slice(0, most) : other;
  const out = { show: Object.fromEntries(PARTS.map(part => [part, (from.show?.[part] ?? AMOUNTS.regular.includes(part)) === true])) };
  for (const [key, values] of Object.entries(CHOICES)) out[key] = values.includes(from[key]) ? from[key] : values[0];
  out.accounts = Object.fromEntries(ACCOUNTS.map(([id, name, , secret]) => {
    const own = from.accounts?.[id] || {};
    // The numbers of a private account never go on a receipt unless they are switched on.
    return [id, { show: own.show !== false, name: text(own.name, "", 14).trim() || name, receipt: own.receipt ?? !secret }];
  }));
  out.messages = Object.fromEntries(Object.entries(WORDS).map(([kind, words]) =>
    [kind, { on: from.messages?.[kind]?.on !== false, text: text(from.messages?.[kind]?.text, "", 80).trim() || words }]));
  out.shows = from.shows !== false;
  out.signoff = text(from.signoff, "Thank you, come again", 34);
  out.post = text(from.post, "My tab with my AI agents", 200);
  out.paste = from.paste === true;  // asked once whether the app may paste the picture into X
  const print = from.slip && typeof from.slip === "object" ? from.slip : {};
  out.slip = Object.fromEntries(Object.entries(PRINT).map(([key, values]) => [key, values.includes(print[key]) ? print[key] : values[0]]));
  for (const line of LINES) out.slip[line] = (print[line] ?? (line !== "cost" || from.priced !== false)) === true;
  out.slip.name = text(print.name, "", 24);
  return out;
}
function parsed(text) {
  try { return JSON.parse(text); } catch { return null; }
}
let saved = null, prefs = whole(null);
function setPrefs(text) { saved = parsed(text); prefs = whole(saved); }

// Which of the three amounts the parts add up to, or none of them.
const amount = show => Object.keys(AMOUNTS).find(name => PARTS.every(part => show[part] === AMOUNTS[name].includes(part))) || "";
// More than six upright bars have no room for their names, and fewer have none for long ones.
const lies = (choice, count, longest = 0) => choice === "lying" || count > 6 || (choice === "auto" && longest * 6.4 > (376 - (count - 1) * 7) / count - 5);
const phrase = (kind, values) => prefs.messages[kind].text.replace(/\{(\w+)\}/g, (all, key) => values[key] ?? all);

// ---- the panel ----

// Local day and time, to the nearest minute. Today's day is left out when `skipToday` is set.
function dayTime(at, now, skipToday) {
  const date = new Date(Math.round(at / 60) * 60000), hour = date.getHours(), minutes = date.getMinutes();
  const time = (hour + 11) % 12 + 1 + (minutes ? ":" + String(minutes).padStart(2, "0") : "") + (hour < 12 ? "am" : "pm");
  return skipToday && date.toDateString() === new Date(now * 1000).toDateString()
    ? time : ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][date.getDay()] + " " + time;
}

// The two tanks on their own: null when the account has no such limit or no reading.
function tanks(limits, now) {
  const left = name => {
    const w = (limits?.windows || []).find(w => w.window === name);
    if (!w) return null;
    return w.resets_at && w.resets_at <= now ? 100 : Math.min(100, Math.max(0, Math.round(100 - w.used_pct)));
  };
  const reset = (name, skipToday) => {
    const at = (limits?.windows || []).find(w => w.window === name)?.resets_at;
    return !at || at <= now ? "" : dayTime(at, now, skipToday);
  };
  return { five: left("5h"), week: left("week"), fiveReset: reset("5h", true), weekReset: reset("week") };
}

function duration(since, now) {
  if (!since) return "";
  const minutes = Math.max(1, Math.floor((now - since) / 60));
  return minutes < 60 ? minutes + "m" : Math.floor(minutes / 60) + "h " + String(minutes % 60).padStart(2, "0") + "m";
}

function modelName(id) {
  const match = /^claude-([a-z]+)-(\d+)-(\d{1,2})(-\d{8})?$/.exec(id || "");
  return match ? match[1][0].toUpperCase() + match[1].slice(1) + " " + match[2] + "." + match[3] : id || "";
}

function sessionLink(id) {
  return /^local_[0-9a-f-]+$/.test(id || "") ? "claude://claude.ai/epitaxy/" + id : null;
}

function until(at, now) {
  if (!at || at <= now) return "";
  const minutes = Math.max(1, Math.floor((at - now) / 60)), hours = Math.floor(minutes / 60), days = Math.floor(hours / 24);
  return days ? days + "d" + (hours % 24 ? " " + hours % 24 + "h" : "") : hours ? hours + "h" + (minutes % 60 ? " " + minutes % 60 + "m" : "") : minutes + "m";
}

// 159768520 as "159.8M", or "159.8 million".
const SIZES = [[1e12, "T", "trillion"], [1e9, "B", "billion"], [1e6, "M", "million"], [1e3, "K", "thousand"]];
function short(n, words) {
  for (const [size, letter, word] of SIZES) {
    const fine = size === 1e3 ? 1 : 10, value = Math.round(n / size * fine) / fine;  // thousands need no decimals
    if (n >= size * .9995) return Math.max(1, value) + (words ? " " + word : letter);
  }
  return String(Math.round(n));
}

// How much of a week would be left if it were used evenly. Null when the reset is not known.
function evenly(limits, now) {
  const at = (limits?.windows || []).find(w => w.window === "week")?.resets_at;
  return at && at > now ? Math.min(100, (at - now) / (7 * 86400) * 100) : null;
}

// Points ahead of even use, and the moment the week runs out at the average so far. Null for a moment after the reset.
function pace(limits, now) {
  const week = (limits?.windows || []).find(w => w.window === "week"), even = evenly(limits, now);
  if (!week || even === null) return null;
  const left = Math.max(0, 100 - week.used_pct), gone = 7 * 86400 - (week.resets_at - now);
  const out = !left ? now : week.used_pct && gone > 6 * 3600 ? now + Math.round(left / (week.used_pct / gone)) : Infinity;
  return { ahead: Math.round(left - even), out: out < week.resets_at ? out : null };
}

// How long ago the tool last said what is left, once that is more than ten minutes. Some only say it when they are used.
function age(limits, now) {
  const at = Math.min(...(limits?.windows || []).map(w => w.read_at || now));
  return now - at > 600 && at < Infinity ? until(now, at) : "";
}

const shownAccounts = () => ACCOUNTS.filter(([id]) => prefs.accounts[id].show);

// Everything the panel shows. Throws on data of the wrong shape, which is how a bad file is noticed.
function view(data, now) {
  setAccounts(data);
  const seen = new Set(shownAccounts().map(([id]) => id)), running = data.running.filter(s => !ACCOUNTS.some(([id]) => id === s.account) || seen.has(s.account));
  const working = running.filter(s => s.state === "working"), waiting = running.filter(s => s.state === "waiting");
  const row = s => ({ name: s.name, account: prefs.accounts[s.account]?.name || s.account, of: s.account, model: modelName(s.model), time: duration(s.since, now),
                      id: s.id, link: sessionLink(s.app_session) });
  return {
    accounts: shownAccounts().map(([id]) => {
      const limits = data.accounts[id]?.limits;
      return { id, name: prefs.accounts[id].name, ...tanks(limits, now), even: evenly(limits, now), pace: pace(limits, now),
               weekLeft: until((limits?.windows || []).find(w => w.window === "week")?.resets_at, now), stale: limits?.status === "stale", read: age(limits, now),
               busy: working.some(s => s.account === id), hours: data.accounts[id]?.hours || [] };
    }),
    working: working.length,
    idle: waiting.length,
    late: now - data.generated_at > 300 ? "Read " + until(now, data.generated_at) + " ago" : "",
    rows: working.map(row),
    resting: waiting.map(row),
  };
}

// Tokens written and their price at public API rates, over the accounts that are shown, or of one.
function total(data, range, only = null) {
  let written = 0, cost = 0, more = false;  // more: some of it has no public price
  for (const [id] of shownAccounts()) {
    if (only && only !== id) continue;
    const account = data.accounts[id], use = account?.usage?.[range];
    written += use ? use.output : range === "24h" ? (account?.hours || []).slice(-24).reduce((a, b) => a + b, 0) : 0;
    cost += use?.api_cost_usd || 0;
    more ||= use?.unpriced_tokens > 0;
  }
  return { written, cost, more };
}

// What an account worked on. `all` counts everything it read and wrote.
function detail(data, id, range, most) {
  const use = data?.accounts?.[id]?.usage?.[range];
  const list = (entries, name) => Object.entries(entries.reduce((sum, [key, value]) => ({ ...sum, [name(key)]: (sum[name(key)] || 0) + value.output }), {}))
    .filter(([, value]) => value / use.output >= .005).sort((a, b) => b[1] - a[1]).slice(0, most).map(([key, written]) => ({ name: key, share: Math.round(written / use.output * 100), written }));
  return { projects: list(Object.entries(use?.projects || {}), key => key), models: list(Object.entries(use?.models || {}), modelName), all: use?.tokens || 0 };
}

// ---- what is said ----

const SPAN = { week: "week", five: "5 hours" };
function limitWords(before, after, now, back, low) {
  const said = [], old = view(before, now).accounts;
  view(after, now).accounts.forEach(account => {
    for (const kind of ["week", "five"]) {
      const was = old.find(a => a.id === account.id)?.[kind] ?? null, is = account[kind], values = { name: account.name, left: is, window: SPAN[kind] };
      if (was === null || is === null) continue;
      if (back(was, is)) { if (prefs.messages.back.on) said.push(phrase("back", values)); }
      else if (low(was, is) && prefs.messages.low.on) said.push(phrase("low", values));
    }
  });
  return said;
}
function sessionWords(before, after, turnAfter, doneAfter, most) {
  const said = [];
  for (const s of before.running) {
    const next = after.running.find(other => other.id === s.id), ran = s.since ? before.generated_at - s.since : 0;
    if (s.state !== "working" || next?.state === "working" || prefs.accounts[s.account]?.show === false) continue;
    const session = s.name.length > most ? s.name.slice(0, most).replace(/\s+\S*$/, "") : s.name, kind = next ? "turn" : "done";
    if (ran >= (next ? turnAfter : doneAfter) && prefs.messages[kind].on) said.push(phrase(kind, { session }));
  }
  return said;
}

// What changed between two readings, for the strip.
function news(before, after, now) {
  return [...new Set([...limitWords(before, after, now, (was, is) => is - was >= 20, (was, is) => was > 15 && is <= 15),
                      ...sessionWords(before, after, 120, 120, 28)])].slice(0, 2);
}
// The few changes worth a note outside the panel. The Mac app runs this without opening the page.
function notes(before, after, now) {
  return [...limitWords(before, after, now, (was, is) => is - was >= 20 && was <= 25, (was, is) => [25, 10].some(line => was > line && is <= line)),
          ...sessionWords(before, after, 300, 600, 200)];
}

// What each account did between two readings: a session started, or tokens were written.
function moves(before, after) {
  const running = data => new Set(data.running.filter(s => s.state === "working").map(s => s.id)), old = running(before);
  const recent = (data, id, hours) => (data.accounts[id]?.hours || []).slice(-hours).reduce((a, b) => a + b, 0);
  const passed = Math.floor(after.generated_at / 3600) - Math.floor(before.generated_at / 3600);
  return shownAccounts().map(([id]) => ({
    started: after.running.some(s => s.account === id && s.state === "working" && !old.has(s.id)),
    wrote: passed >= 0 && passed < 40 && recent(after, id, 1 + passed) > recent(before, id, 1),
  }));
}

// ---- receipts ----

const PERIODS = [["today", "Today"], ["yesterday", "Yesterday"], ["week", "This week"], ["last_week", "Last week"], ["month", "This month"]];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const oclock = hour => (hour + 11) % 12 + 1 + (hour < 12 ? " AM" : " PM");
const numeric = seconds => { const d = new Date(seconds * 1000); return [d.getMonth() + 1, d.getDate(), d.getFullYear() % 100].map(n => String(n).padStart(2, "0")).join("/"); };

// What one receipt says. `only` is an account id, or null for every account that may be on a receipt.
function receipt(data, period, only = null) {
  const recap = data?.recaps?.[period];
  if (!recap) return null;
  const lines = [], models = {}, whole = [], all = prefs.slip.count === "all";
  let sessions = 0, written = 0, cost = 0, more = false;
  for (const [id] of ACCOUNTS) {
    const own = recap.accounts[id];
    const amount = own && (all ? own.tokens : own.written);
    if (!amount || !prefs.accounts[id].receipt || (only ? only !== id : !prefs.accounts[id].show)) continue;
    const named = prefs.accounts[id].name;
    lines.push({ id, count: own.sessions, name: named === ACCOUNTS.find(a => a[0] === id)[1] ? longName(id) : named, written: amount });
    sessions += own.sessions; written += amount; cost += own.api_cost_usd; more ||= own.unpriced_tokens > 0;
    for (const [model, value] of Object.entries(all && own.models_all || own.models)) models[modelName(model)] = (models[modelName(model)] || 0) + value;
    (all && own.bars_all || own.bars).forEach((value, i) => { whole[i] = (whole[i] || 0) + value; });
  }
  lines.sort((a, b) => b.written - a.written);
  const day = period === "today" || period === "yesterday", from = numeric(recap.from), last = numeric(recap.to - 1);
  const top = whole.indexOf(Math.max(...whole, 0)), first = new Date(recap.from * 1000);
  return {
    title: PERIODS.find(([id]) => id === period)[1], dates: day ? DAYS[first.getDay()] + " " + from : from === last ? from : from + " to " + last,
    lines, sessions, written, cost, more, all, bars: whole, day, off: !!only && !prefs.accounts[only].receipt,
    models: Object.entries(models).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([name, value]) => ({ name, share: Math.round(value / Object.values(models).reduce((a, b) => a + b) * 100) })).filter(m => m.share > 0),
    busiest: !written ? "" : day ? oclock(top) : period === "month" ? numeric(recap.from + top * 86400 + 43200).slice(0, 5) : DAYS[(top + 1) % 7],
    active: whole.filter(Boolean).length,
  };
}

// Code 39, the plain barcode every scanner reads. One array of widths per sign: bar, gap, bar, ... with a gap at the end.
const CODE39 = { 0: "nnnwwnwnn", 1: "wnnwnnnnw", 2: "nnwwnnnnw", 3: "wnwwnnnnn", 4: "nnnwwnnnw", 5: "wnnwwnnnn", 6: "nnwwwnnnn", 7: "nnnwnnwnw", 8: "wnnwnnwnn", 9: "nnwwnnwnn", "*": "nwnnwnwnn" };
const barcode = digits => ("*" + digits + "*").split("").flatMap(sign => [...CODE39[sign]].map(size => size === "w" ? 2.5 : 1).concat(1));

// ---- the strip of hours ----

// Splits text into boards that each fit the lights. Null when one word is too wide, so the text has to scroll.
function pages(text, width = 60) {
  const out = [];
  for (const word of text.split(" ")) {
    const joined = out.length ? out.at(-1) + " " + word : word;
    if (out.length && letters(joined).length <= width) out[out.length - 1] = joined;
    else if (letters(word).length > width) return null;
    else out.push(word);
  }
  return out;
}

function bars(hours, columns = 60, rows = 10) {
  const shown = (hours || []).slice(-columns), top = Math.max(0, ...shown);
  return Array.from({ length: columns }, (_, i) => {
    const value = shown[i - (columns - shown.length)] || 0;
    return value && top ? Math.ceil(value / top * rows) : 0;
  });
}

function together(data) {
  const lists = shownAccounts().map(([id]) => data?.accounts?.[id]?.hours || []);
  const length = Math.max(0, ...lists.map(list => list.length));
  return Array.from({ length }, (_, i) => lists.reduce((sum, list) => sum + (list[i - (length - list.length)] || 0), 0));
}

function clock(now) {
  const date = new Date(now * 1000);
  return numeric(now) + " " + oclock(date.getHours()).replace(" ", ":" + String(date.getMinutes()).padStart(2, "0") + " ");
}

// One step of Conway's Game of Life on a board whose edges meet.
function lifeStep(cells, width, height) {
  return cells.map((alive, i) => {
    let near = 0;
    for (const dy of [-1, 0, 1]) for (const dx of [-1, 0, 1]) if (dx || dy)
      near += cells[(Math.floor(i / width) + dy + height) % height * width + (i % width + dx + width) % width];
    return near === 3 || (alive && near === 2) ? 1 : 0;
  });
}

// A 5 by 7 dot alphabet: one byte per column, lowest bit on top.
const GLYPHS = Object.fromEntries(`
A7E1111117E B7F49494936 C3E41414122 D7F4141221C E7F49494941 F7F09090901 G3E4149497A H7F0808087F I417F41 J2040413F01 K7F08142241
L7F40404040 M7F020C027F N7F0408107F O3E4141413E P7F09090906 Q3E4151215E R7F09192946 S4649494931 T01017F0101 U3F4040403F V1F2040201F
W3F4038403F X6314081463 Y0708700807 Z6151494543 03E4141413E 1427F40 24261514946 32141454B31 41814127F10 52745454539 63C4A494930
70171090503 83649494936 9064949291E :3636 .6060 ,5030 -08080808 /2010080402 %2313086462 !5F ?0201510906 '07 &3649552250 +08083E0808`
  .trim().split(/\s+/).map(word => [word[0], word.slice(1).match(/../g).map(hex => parseInt(hex, 16))]));

// Text as columns of ten lights, bottom first. The letters are stretched to 8 rows so they sit centered in 10.
function letters(text) {
  const columns = [], blank = () => Array(10).fill(0);
  for (const char of text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase()) {
    const glyph = GLYPHS[char];
    if (!glyph) { columns.push(blank(), blank()); continue; }
    for (const byte of glyph) columns.push([0, 6, 5, 4, 3, 2, 1, 1, 0].map((bit, row) => row && byte >> bit & 1).concat(0));
    columns.push(blank());
  }
  while (columns.length && !columns.at(-1).some(Boolean)) columns.pop();
  return columns;
}

// sky at [hour]: bottom, middle, top of the lights, then cabinet face, gap, dim text
const SKY = [
  [0, "#2456d8", "#2f6bff", "#5f93ff", "#12182c", "#080b16", "#93a5cf"],
  [5, "#3a5be0", "#3f78ff", "#6d9dff", "#141a30", "#090c18", "#96a7d2"],
  [6.8, "#ffb38a", "#c99be8", "#6aa0ff", "#1c1d33", "#0d0e1b", "#b0b0d2"],
  [9, "#a6e4ff", "#5cbcff", "#2f8dff", "#13233a", "#08121f", "#9ab8d4"],
  [13, "#8fdcff", "#37a5ff", "#1672ff", "#11233d", "#071222", "#97b7d6"],
  [17, "#ffd98a", "#6fb2f2", "#2f78f0", "#17233c", "#0a1120", "#a4b6d2"],
  [18.4, "#ffb45e", "#e37fb0", "#6470ee", "#1d1c35", "#0e0d1c", "#b3add2"],
  [20, "#5a5fe0", "#3f66f5", "#5b8cff", "#141833", "#090b19", "#98a4d2"],
  [24, "#2456d8", "#2f6bff", "#5f93ff", "#12182c", "#080b16", "#93a5cf"],
];

const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

function sky(now) {
  const clock = new Date(now * 1000), hour = clock.getHours() + clock.getMinutes() / 60 + clock.getSeconds() / 3600;
  let i = 0;
  while (SKY[i + 1][0] < hour) i++;
  const [from, ...a] = SKY[i], [to, ...b] = SKY[i + 1];
  return a.map((color, k) => mix(rgb(color), rgb(b[k]), (hour - from) / (to - from)));
}
