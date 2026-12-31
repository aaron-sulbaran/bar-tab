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
  out.closed = Number.isFinite(from.closed) ? from.closed : 0;  // the last closed tab that was opened
  out.tour = Number.isInteger(from.tour) && from.tour >= 0 ? from.tour : -1;  // the stop of the walkthrough, -1 when there is none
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
  const match = /^claude-([a-z]+)-(\d+)(-\d{1,2})?(-\d{8})?$/.exec(id || "");
  return match ? match[1][0].toUpperCase() + match[1].slice(1) + " " + match[2] + (match[3] || "").replace("-", ".") : id || "";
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
const megabytes = bytes => (bytes < 1e7 ? Math.max(.1, bytes / 1e6).toFixed(1) : Math.round(bytes / 1e6)) + " MB";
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
// Each message carries its kind and its account, because the words themselves can be changed.

const SPAN = { week: "week", five: "5 hours" };
function limitWords(before, after, now, back, low) {
  const said = [], old = view(before, now).accounts;
  view(after, now).accounts.forEach(account => {
    for (const kind of ["week", "five"]) {
      const was = old.find(a => a.id === account.id)?.[kind] ?? null, is = account[kind], values = { name: account.name, left: is, window: SPAN[kind] };
      if (was === null || is === null) continue;
      if (back(was, is)) { if (prefs.messages.back.on) said.push({ text: phrase("back", values), kind: "back", account: account.id }); }
      else if (low(was, is) && prefs.messages.low.on) said.push({ text: phrase("low", values), kind: "low", account: account.id });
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
    if (ran >= (next ? turnAfter : doneAfter) && prefs.messages[kind].on) said.push({ text: phrase(kind, { session }), kind, account: s.account });
  }
  return said;
}

// What changed between two readings, for the strip.
function news(before, after, now) {
  return [...new Set([...limitWords(before, after, now, (was, is) => is - was >= 20, (was, is) => was > 15 && is <= 15),
                      ...sessionWords(before, after, 120, 120, 28)].map(message => message.text))].slice(0, 2);
}
// The few changes worth a note outside the panel. The Mac app runs this without opening the page.
function notes(before, after, now) {
  return [...limitWords(before, after, now, (was, is) => is - was >= 20 && was <= 25, (was, is) => [25, 10].some(line => was > line && is <= line)),
          ...sessionWords(before, after, 300, 600, 200)];
}

// ---- receipts ----

const KINDS = [["day", "Day"], ["week", "Week"], ["month", "Month"], ["year", "Year"], ["closed", "Closed"]];
const MONTHS = "January February March April May June July August September October November December".split(" ");
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const oclock = hour => (hour + 11) % 12 + 1 + (hour < 12 ? " AM" : " PM");
const numeric = seconds => { const d = new Date(seconds * 1000); return [d.getMonth() + 1, d.getDate(), d.getFullYear() % 100].map(n => String(n).padStart(2, "0")).join("/"); };

// What one receipt says. `only` is an account id, or null for every account that may be on a receipt.
// A day, week, month or year so many steps back, cut at local midnights and Mondays.
function span(kind, back, now) {
  const at = new Date(now * 1000), year = at.getFullYear(), month = at.getMonth(), day = at.getDate();
  const start = n => kind === "year" ? new Date(year - n, 0) : kind === "month" ? new Date(year, month - n) : new Date(year, month, kind === "week" ? day - (at.getDay() + 6) % 7 - 7 * n : day - n);
  const first = start(back);
  return { from: first / 1000, to: back ? start(back - 1) / 1000 : now, day: dateOf(first) };
}
// How many steps back the one is that this time falls in.
function stepsTo(kind, time, now) {
  const then = new Date(span(kind, 0, time).from * 1000), last = new Date(span(kind, 0, now).from * 1000);
  if (kind === "year") return last.getFullYear() - then.getFullYear();
  if (kind === "month") return (last.getFullYear() - then.getFullYear()) * 12 + last.getMonth() - then.getMonth();
  return Math.round((last - then) / 86400e3 / (kind === "week" ? 7 : 1));
}
function spanName(kind, back, now) {
  const first = new Date(span(kind, back, now).from * 1000);
  if (kind === "day") return ["Today", "Yesterday"][back] || DAYS[first.getDay()];
  if (kind === "week") return ["This week", "Last week"][back] || back + " weeks ago";
  return back ? kind === "month" ? MONTHS[first.getMonth()] : String(first.getFullYear()) : "This " + kind;
}
// The file holds the receipts people open most. One made before midnight is not today's any more.
const READY = { day: ["today", "yesterday"], week: ["week", "last_week"], month: ["month"] };
function ready(data, kind, back, now) {
  const recap = data?.recaps?.[READY[kind]?.[back]];
  return recap?.from === span(kind, back, now).from ? recap : null;
}
const onReceipts = (id, only) => !!prefs.accounts[id]?.receipt && (only ? only === id : prefs.accounts[id].show);
// When counting starts, for those who can be on the receipt.
function oldest(data, only = null) {
  const times = Object.entries(data?.history?.since || {}).filter(([id, at]) => at && onReceipts(id, only)).map(([, at]) => at);
  return times.length ? Math.min(...times) : null;
}
function receipt(recap, kind, title, only = null, since = null) {
  if (!recap) return null;
  const lines = [], models = {}, whole = [], all = prefs.slip.count === "all";
  let sessions = 0, written = 0, cost = 0, more = false;
  for (const [id] of ACCOUNTS) {
    const own = recap.accounts[id];
    const amount = own && (all ? own.tokens : own.written);
    if (!amount || !onReceipts(id, only)) continue;
    const named = prefs.accounts[id].name;
    lines.push({ id, count: own.sessions, name: named === ACCOUNTS.find(a => a[0] === id)[1] ? longName(id) : named, written: amount });
    sessions += own.sessions; written += amount; cost += own.api_cost_usd; more ||= own.unpriced_tokens > 0;
    for (const [model, value] of Object.entries(all && own.models_all || own.models)) models[modelName(model)] = (models[modelName(model)] || 0) + value;
    (all && own.bars_all || own.bars).forEach((value, i) => { whole[i] = (whole[i] || 0) + value; });
  }
  lines.sort((a, b) => b.written - a.written);
  const day = kind === "day", from = numeric(!day && since > recap.from && since < recap.to ? since : recap.from), last = numeric(recap.to - 1);
  const top = whole.indexOf(Math.max(...whole, 0)), weekday = DAYS[new Date(recap.from * 1000).getDay()];
  return {
    title, dates: day ? title === weekday ? from : weekday + " " + from : from === last ? from : from + " to " + last,
    lines, sessions, written, cost, more, all, bars: whole, day, kind, from: recap.from, next: since >= recap.to ? "Counted since " + numeric(since) : "", off: !!only && !prefs.accounts[only].receipt,
    models: Object.entries(models).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([name, value]) => ({ name, share: Math.round(value / Object.values(models).reduce((a, b) => a + b) * 100) })).filter(m => m.share > 0),
    busiest: !written ? "" : day ? oclock(top) : kind === "year" ? MONTHS[top] : kind === "month" ? numeric(recap.from + top * 86400 + 43200).slice(0, 5) : DAYS[(top + 1) % 7],
    active: whole.filter(Boolean).length,
  };
}

// ---- a closed tab: what was left when a week ended ----

const WEEK = 7 * 86400;
const weekLeft = week => ({ left: Math.round(100 - Math.max(0, Math.min(100, week.used_pct))), most: week.at - week.read_at > 3600 });  // more may have been used after an old reading
// The accounts whose week ended lately, and that may be on a receipt.
const closedWeeks = (data, now) => ACCOUNTS.map(([id]) => ({ id, ...data?.closed?.[id] }))
  .filter(a => a.weeks?.length && a.weeks[0].at > now - 2 * WEEK && prefs.accounts[a.id].receipt);
function closing(data, now, only = null) {
  if (!data) return null;
  const found = closedWeeks(data, now).filter(a => only ? a.id === only : prefs.accounts[a.id].show), own = only && found[0], last = own?.weeks[0];
  const lines = found.map(a => ({ id: a.id, name: prefs.accounts[a.id].name, ...weekLeft(a.weeks[0]) })), most = lines.some(line => line.most);
  const [next] = shownAccounts().filter(([id]) => prefs.accounts[id].receipt && (!only || id === only)).map(([id]) => ({ name: prefs.accounts[id].name, at: (data.accounts?.[id]?.limits?.windows || []).find(w => w.window === "week")?.resets_at }))
    .filter(a => a.at > now).sort((a, b) => a.at - b.at);
  return {
    closing: true, title: own ? "Tab closed" : "Tabs closed", dates: own ? numeric(last.at - WEEK) + " to " + numeric(last.at) : lines.length ? "The last week of each tab" : "", lines, most,
    left: lines.length ? Math.round(lines.reduce((sum, line) => sum + line.left, 0) / lines.length) : null,
    off: !!only && !prefs.accounts[only].receipt, next: next ? next.name + (only ? " closes " : " closes first, ") + dayTime(next.at, now) : "",
    ...own && { weeks: own.weeks.map(weekLeft).reverse(), busiest: own.busiest ? DAYS[new Date(own.busiest + "T12:00").getDay()] : "", read: weekLeft(last).most ? until(last.at, last.read_at) + " before the end" : "" },
  };
}
// ---- the walkthrough and the tips ----

// What there is on the tab, in the order it is shown around. A part that is switched off is no stop.
const STOPS = [
  ["icon", "The icon", "It's up in your menu bar, one small bar for each plan. No icon there? {key}open Bar Tab again."],
  ["bars", "The bars", "What's left of each plan's week. Point at one for when it refills, click it for more. A checkered one has used up its 5 hours."],
  ["sessions", "The agents", "Who's at work. Their plan's name lights up. Idle ones are done and wait for you. Click one from the Claude app to open it.", ["sessions"]],
  ["total", "The total", "Tokens written in 24 hours, not a bill. Click it for 7 or 30 days. Point at the graph for a day, click it for its receipt.", ["total", "hours"]],
  ["more", "The receipts", "Any day, week, month or year as a receipt, to keep or post. Colors and notifications are in Settings. The ? brings this back."],
];
const KEYS = { t: "Control Option T", b: "Control Option B", off: "" };
const stops = (key = "t") => STOPS.filter(([, , , parts]) => !parts || parts.some(part => prefs.show[part]))
  .map(([id, name, say]) => ({ id, name, say: say.replace("{key}open", KEYS[key] ? "Press " + KEYS[key] + ", or open" : "Open") }));
// What the tips say about this person: whom to start with, how much is read again, and who had too much last week.
function tips(data, now) {
  const got = { first: null, read: 0, over: null };
  if (!data) return got;
  const able = view(data, now).accounts.filter(a => a.week && a.five !== 0), spare = a => a.pace ? a.pace.ahead : -101;
  const first = able.sort((a, b) => Math.max(0, spare(b)) - Math.max(0, spare(a)) || b.week - a.week)[0];
  if (first) got.first = { id: first.id, name: first.name, left: first.week, until: first.weekReset };
  let written = 0, all = 0;
  for (const [id] of shownAccounts()) { const use = data.accounts[id]?.usage?.["7d"]; written += use?.output || 0; all += use?.tokens || 0; }
  if (written) got.read = Math.round((all - written) / written);
  const left = a => Math.round(100 - a.weeks[0].used_pct);
  const over = closedWeeks(data, now).filter(a => prefs.accounts[a.id].show && a.weeks[0].at > now - 8 * 86400).sort((a, b) => left(b) - left(a))[0];
  if (over && left(over) > 10) got.over = { id: over.id, name: prefs.accounts[over.id].name, left: left(over) };
  return got;
}

// The tab that closed last, for a week, or until its receipt was opened.
function lastClosed(data, now) {
  const [last] = closedWeeks(data, now).filter(a => prefs.accounts[a.id].show).sort((a, b) => b.weeks[0].at - a.weeks[0].at), at = last?.weeks[0].at;
  return at > Math.max(prefs.closed, now - WEEK) ? { id: last.id, name: prefs.accounts[last.id].name, at } : null;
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

const number = n => Math.round(n).toLocaleString("en-US"), money = n => "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dateOf = date => [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, "0")).join("-");
// The last 30 days, oldest first, with who wrote how much. The file goes back 30 times 24 hours, so the day before them is only half there.
const LAST = 30;
function lastDays(data, now, only = null) {
  const today = new Date(now * 1000);
  return Array.from({ length: LAST }, (_, i) => {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - LAST + 1 + i), key = dateOf(date);
    const day = { at: date.getTime() / 1000, back: LAST - 1 - i, written: 0, all: 0, cost: 0, more: false, who: [] };
    for (const [id] of shownAccounts()) {
      const use = (!only || only === id) && data?.accounts?.[id]?.usage?.["30d"]?.days?.[key];
      if (!use || !use.output) continue;
      day.written += use.output; day.all += use.tokens; day.cost += use.api_cost_usd; day.more ||= use.unpriced_tokens > 0;
      day.who.push({ id, name: prefs.accounts[id].name, written: use.output });
    }
    day.who.sort((a, b) => b.written - a.written);
    return day;
  });
}
// What a day says when it is pointed at. For one account its line would only repeat the sum.
function daySays(day, only, cost) {
  const lines = !day.written ? [] : [...only ? [["Read and written", short(day.all), null]] : day.who.map(a => [a.name, short(a.written), a.id]), ...cost ? [["At API prices", money(day.cost) + (day.more ? "+" : ""), null]] : []];
  return { head: [["Today", "Yesterday"][day.back] || DAYS[new Date(day.at * 1000).getDay()].slice(0, 3) + " " + numeric(day.at), day.written ? short(day.written) + " tokens" : "Nothing"], lines };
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
