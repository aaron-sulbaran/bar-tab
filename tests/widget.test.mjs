// Checks the pure functions of app/widget.html. No browser, no accounts, no network.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

process.env.TZ = "America/Chicago";
const html = readFileSync(new URL("../app/widget.html", import.meta.url), "utf8");
const logic = html.match(/<script id="logic">([\s\S]*?)<\/script>/)[1];
const { tanks, duration, modelName, sessionLink, view, news, letters, pages, lifeStep, notes, clock, bars, together, setPrefs, current, amount, lies, total, receipt, barcode, setAccounts, short, pace, until, detail, closing, lastClosed, span, ready, spanName, stepsTo, oldest, lastDays, daySays, stops, tips } =
  new Function(logic + "; const current = () => prefs; return { tanks, duration, modelName, sessionLink, view, news, letters, pages, lifeStep, notes, clock, bars, together, setPrefs, current, amount, lies, total, receipt, barcode, setAccounts, short, pace, until, detail, closing, lastClosed, span, ready, spanName, stepsTo, oldest, lastDays, daySays, stops, tips }")();

// The accounts come from the file. These are the made-up ones of the tests.
const SIX = JSON.parse(readFileSync(new URL("accounts.json", import.meta.url), "utf8")).accounts;
setAccounts({ accounts: Object.fromEntries(SIX.map(a => [a.id, a])) });

const at = text => Date.parse(text) / 1000;
const NOW = at("2026-12-26T14:00:00-06:00"); // a Saturday
const TODAY = at("2026-12-26T15:20:00-06:00"), TUESDAY = at("2026-12-29T14:00:00-06:00");
const limits = (...windows) => ({ windows: windows.map(([used_pct, resets_at]) => ({ used_pct, resets_at })) });

const tests = {
  "every script parses and none builds HTML"() {
    const scripts = [...html.matchAll(/<script(?: id="logic")?>([\s\S]*?)<\/script>/g)].map(match => match[1]);
    assert.equal(scripts.length, 2);
    for (const script of scripts) new Function(script);
    // An SVG names its format with this address. Nothing is loaded from it.
    const found = html.replaceAll("http://www.w3.org/2000/svg", "").match(/innerHTML|insertAdjacentHTML|https?:/);
    assert.equal(found?.[0], undefined);
    execFileSync("python3", [fileURLToPath(new URL("../app/build.py", import.meta.url)), "--check"]);  // the page is made from app/src
  },
  "both limits are kept apart, and a passed reset fills its own tank"() {
    const both = five => ({ windows: [{ window: "5h", used_pct: 98, resets_at: five }, { window: "week", used_pct: 49, resets_at: TUESDAY }] });
    assert.deepEqual(tanks(both(TODAY), NOW), { five: 2, week: 51, fiveReset: "3:20pm", weekReset: "Tue 2pm" });
    assert.deepEqual(tanks(both(NOW - 1), NOW), { five: 100, week: 51, fiveReset: "", weekReset: "Tue 2pm" });
    assert.deepEqual(tanks({ windows: [{ window: "week", used_pct: 91, resets_at: TUESDAY }] }, NOW), { five: null, week: 9, fiveReset: "", weekReset: "Tue 2pm" });
    assert.deepEqual(tanks(undefined, NOW), { five: null, week: null, fiveReset: "", weekReset: "" });
    // Another day is named, today's weekly reset is still named, midnight and noon read as 12, and seconds round.
    const five = text => tanks(both(at(text)), NOW).fiveReset;
    assert.deepEqual(["2026-12-27T01:00:00-06:00", "2026-12-27T00:05:00-06:00", "2026-12-26T16:29:59-06:00"].map(five), ["Sun 1am", "Sun 12:05am", "4:30pm"]);
    assert.equal(tanks(limits([10, TODAY]), at("2026-12-26T09:00:00-06:00")).weekReset, "");
    assert.equal(tanks({ windows: [{ window: "week", used_pct: 10, resets_at: at("2026-12-26T12:00:00-06:00") }] }, at("2026-12-26T09:00:00-06:00")).weekReset, "Sat 12pm");
    assert.equal(tanks({ windows: [{ window: "5h", used_pct: 10 }] }, NOW).fiveReset, "");
  },
  "durations"() {
    assert.deepEqual([5, 720, 3599, 3900, 90000].map(ago => duration(NOW - ago, NOW)), ["1m", "12m", "59m", "1h 05m", "25h 00m"]);
    assert.equal(duration(null, NOW), "");
  },
  "model names"() {
    assert.deepEqual(["claude-sonnet-5", "claude-sonnet-5-20260301"].map(modelName), ["Sonnet 5", "Sonnet 5"]);
    assert.deepEqual(["claude-opus-5-6", "claude-fable-5-2", "claude-haiku-5-5-20261001", "gpt-x", null].map(modelName),
                     ["Opus 5.6", "Fable 5.2", "Haiku 5.5", "gpt-x", ""]);
  },
  "only a clean session id becomes a link"() {
    assert.equal(sessionLink("local_ab-12"), "claude://claude.ai/epitaxy/local_ab-12");
    for (const bad of [null, "ab", "local_", "local_ab/../x", "local_ab\n", "xlocal_ab"]) assert.equal(sessionLink(bad), null);
  },
  "the list names every working session, and counts the idle ones"() {
    const session = (n, state = "working") => ({ id: "i" + n, account: "claude-ultra", name: "s" + n, model: "claude-opus-5-6", state, since: NOW - 720 });
    const show = count => view({ generated_at: NOW, accounts: {}, running: [...Array(count).keys()].map(n => session(n)).concat(session(9, "waiting")) }, NOW);
    assert.deepEqual(show(1).rows, [{ name: "s0", account: "Ultra", of: "claude-ultra", model: "Opus 5.6", time: "12m", id: "i0", link: null }]);
    assert.deepEqual([show(6).working, show(6).rows.length, show(6).idle, show(6).late], [6, 6, 1, ""]);
    assert.deepEqual(show(6).resting, [{ name: "s9", account: "Ultra", of: "claude-ultra", model: "Opus 5.6", time: "12m", id: "i9", link: null }]);
  },
  "the example file, then the same file gone old"() {
    const data = JSON.parse(readFileSync(new URL("../docs/usage-example.json", import.meta.url), "utf8"));
    const shown = view(data, data.generated_at + 300);
    assert.deepEqual(shown.accounts.map(a => [a.name, a.week, a.busy]),
                     [["Ultra", 9, true], ["Pro", 52, false], ["Work", null, false], ["Codex", 85, false], ["Muse", null, false], ["Gemini", null, false]]);
    assert.deepEqual([shown.idle, shown.late], [1, ""]);
    assert.equal(view(data, data.generated_at + 720).late, "Read 12m ago");
    assert.equal(view(data, data.generated_at + 4 * 3600 + 60 * 5).late, "Read 4h 5m ago");
  },
  "stale is passed on, and a wrong shape throws"() {
    const data = { generated_at: NOW, running: [], accounts: { codex: { limits: { status: "stale", ...limits([15, TUESDAY]) } } } };
    assert.deepEqual(view(data, NOW).accounts.map(a => a.stale), [false, false, false, true, false, false]);
    // Some tools say what is left only while they are used, so every number older than ten minutes says how old it is.
    const read = ago => { data.accounts.codex.limits.windows[0].read_at = NOW - ago; return view(data, NOW).accounts[3].read; };
    assert.deepEqual([read(0), read(500), read(720), read(4 * 3600 + 60), read(3 * 86400), view({ ...data, accounts: {} }, NOW).accounts[3].read], ["", "", "12m", "4h 1m", "3d", ""]);
    for (const bad of [null, {}, { running: [] }, { accounts: {} }]) assert.throws(() => view(bad, NOW));
  },
  "news: a refill, a low tank, and a session that stopped"() {
    const file = (used, running) => ({ generated_at: NOW, running, accounts: { codex: { limits: { windows: [{ window: "week", used_pct: used, resets_at: TUESDAY }] } } } });
    const job = (state, since = NOW - 600) => ({ id: "a", name: "Website redesign", state, since });
    const say = (a, b) => news(a, b, NOW);
    assert.deepEqual(say(file(80, []), file(0, [])), ["Codex's week refilled"]);
    assert.deepEqual(say(file(84, []), file(88, [])), ["Codex: 12% of its week left"]);
    assert.deepEqual(say(file(88, []), file(89, [])), []);
    assert.deepEqual(say(file(0, [job("working")]), file(0, [job("waiting")])), ["Your turn: Website redesign"]);
    assert.deepEqual(say(file(0, [job("working")]), file(0, [])), ["Done: Website redesign"]);
    assert.deepEqual(say(file(0, [job("working")]), file(0, [job("working")])), []);
    assert.deepEqual(say(file(0, [job("working", NOW - 60)]), file(0, [])), []);
  },
  "notes: only what is worth an interruption"() {
    const file = (week, five, ...running) => ({ generated_at: NOW, running, accounts: { "claude-pro": { limits: { windows: [
      { window: "week", used_pct: 100 - week, resets_at: TUESDAY }, { window: "5h", used_pct: 100 - five, resets_at: TODAY }] } } } });
    const job = (state, minutes) => ({ id: "a", account: "claude-pro", name: "Website redesign", state, since: NOW - minutes * 60 });
    const say = (a, b) => notes(a, b, NOW).map(note => note.text);
    assert.deepEqual(say(file(60, 60), file(48, 60)), []);
    assert.deepEqual(say(file(26, 60), file(25, 60)), ["Pro: 25% of its week left"]);
    assert.deepEqual(say(file(25, 60), file(24, 60)), []);
    assert.deepEqual(say(file(60, 30), file(60, 8)), ["Pro: 8% of its 5 hours left"]);
    assert.deepEqual(say(file(60, 20), file(60, 100)), ["Pro's 5 hours refilled"]);
    assert.deepEqual(say(file(60, 70), file(60, 100)), []);
    assert.deepEqual(say(file(60, 60, job("working", 5)), file(60, 60, job("waiting", 5))), ["Your turn: Website redesign"]);
    assert.deepEqual(say(file(60, 60, job("working", 4)), file(60, 60, job("waiting", 4))), []);
    assert.deepEqual(say(file(60, 60, job("working", 10)), file(60, 60)), ["Done: Website redesign"]);
    assert.deepEqual(say(file(60, 60, job("working", 9)), file(60, 60)), []);
    setPrefs('{"messages":{"low":{"text":"Hm"},"back":{"text":"Hm"},"turn":{"text":"Hm"},"done":{"text":"Hm"}}}');  // the words say nothing about the kind
    const said = [[file(60, 30), file(60, 8)], [file(60, 20), file(60, 100)], [file(60, 60, job("working", 5)), file(60, 60, job("waiting", 5))], [file(60, 60, job("working", 10)), file(60, 60)]].flatMap(([a, b]) => notes(a, b, NOW));
    assert.deepEqual(said, ["low", "back", "turn", "done"].map(kind => ({ text: "Hm", kind, account: "claude-pro" })));
    setPrefs(null);
  },
  "messages split into boards that fit, or scroll"() {
    assert.deepEqual(pages("Codex is back"), ["Codex is", "back"]);
    assert.deepEqual(pages("Your turn: Website redesign"), ["Your turn:", "Website", "redesign"]);
    assert.equal(pages("Done: internationalization"), null);
  },
  "the receipt names the day and the time"() {
    assert.deepEqual(["2026-12-30T01:12:00-06:00", "2026-12-26T12:00:59-06:00", "2026-12-27T00:05:00-06:00"].map(text => clock(at(text))),
                     ["12/30/26 1:12 AM", "12/26/26 12:00 PM", "12/27/26 12:05 AM"]);
  },
  "the strip: sixty hours, the newest on the right, and any writing shows"() {
    const hours = Array.from({ length: 65 }, (_, i) => i < 5 ? 9e9 : 0);  // older than the strip, so it must not set the scale
    hours[5] = 1; hours[40] = 5000; hours[64] = 10000;
    const heights = bars(hours);
    assert.equal(heights.length, 60);
    assert.deepEqual([heights[0], heights[35], heights[59], heights[58]], [1, 5, 10, 0]);
    assert.deepEqual(bars([4, 8]).slice(-3), [0, 5, 10]);
    for (const none of [undefined, [], Array(65).fill(0)]) assert.deepEqual(bars(none), Array(60).fill(0));
  },
  "every account together, hour by hour, lined up on the newest"() {
    const hours = { codex: { hours: [1, 2, 3] }, "claude-pro": { hours: [10, 20] }, muse: {}, "not-shown": { hours: [500] } };
    assert.deepEqual(together({ accounts: hours }).slice(-3), [1, 12, 23]);
    assert.deepEqual(together({ accounts: {} }), []);
  },
  "preferences: anything wrong falls back, anything unknown is dropped"() {
    for (const bad of [null, "", "{", "[]", "7", '{"show":5,"accounts":[],"messages":null,"paper":"cream","bars":7}']) {
      setPrefs(bad);
      assert.deepEqual([current().paper, current().bars, current().accounts.muse.name, amount(current().show)], ["white", "auto", "Muse", "regular"]);
    }
    setPrefs(JSON.stringify({ paper: "pink", nonsense: 1, show: { total: false }, accounts: { codex: { name: "  " }, muse: { name: "x".repeat(99) } } }));
    assert.deepEqual([current().paper, current().nonsense, current().show.total, current().show.five, amount(current().show)], ["pink", undefined, false, true, ""]);
    assert.deepEqual([current().accounts.codex.name, current().accounts.muse.name.length], ["Codex", 14]);
    setPrefs(null);
  },
  "a hidden account leaves the bars, the list, the total and the messages"() {
    const file = (used, state) => ({ generated_at: NOW, running: [{ id: "a", account: "codex", name: "Second look", state, since: NOW - 900 }],
      accounts: { codex: { hours: [5], limits: limits() , usage: { "7d": { output: 10, api_cost_usd: 2 } } }, muse: { hours: [7], usage: { "7d": { output: 1, api_cost_usd: 1 } } } } });
    assert.deepEqual([view(file(0, "working"), NOW).working, total(file(0), "7d"), together(file(0))], [1, { written: 11, cost: 3, more: false }, [12]]);
    setPrefs('{"accounts":{"codex":{"show":false},"muse":{"name":"Blue"}}}');
    const shown = view(file(0, "working"), NOW);
    assert.deepEqual(shown.accounts.map(a => a.name), ["Ultra", "Pro", "Work", "Blue", "Gemini"]);
    assert.deepEqual([shown.working, shown.rows, total(file(0), "7d"), total(file(0), "24h").written, together(file(0))], [0, [], { written: 1, cost: 1, more: false }, 7, [7]]);
    assert.deepEqual([news(file(0, "working"), file(0, "waiting"), NOW), notes(file(0, "working"), file(0, "waiting"), NOW)], [[], []]);
    setPrefs(null);
  },
  "messages take my words, and can be switched off one by one"() {
    const file = used => ({ generated_at: NOW, running: [], accounts: { codex: { limits: { windows: [{ window: "week", used_pct: used, resets_at: TUESDAY }] } } } });
    setPrefs('{"messages":{"low":{"text":"{name} is thirsty, {left} {odd}"},"back":{"on":false}}}');
    assert.deepEqual([news(file(80), file(90), NOW), news(file(80), file(0), NOW), notes(file(80), file(0), NOW)], [["Codex is thirsty, 10 {odd}"], [], []]);
    setPrefs(null);
  },
  "past six accounts the bars lie down whatever was chosen"() {
    assert.deepEqual([lies("auto", 6), lies("auto", 7), lies("upright", 6), lies("upright", 9), lies("lying", 1)], [false, true, false, true, true]);
    assert.deepEqual([lies("auto", 6, 7), lies("auto", 6, 12), lies("auto", 3, 12), lies("upright", 6, 12)], [false, true, false, false]);  // long names need the room too
  },
  "a receipt: who is on it, what it adds up to, and work stays off"() {
    const one = (written, sessions, bars, models) => ({ written, tokens: 0, api_cost_usd: written / 100, unpriced_tokens: 0, sessions, models, projects: { secret: written }, bars });
    const monday = at("2026-12-21T00:00:00-06:00"), data = { recaps: {
      last_week: { from: monday, to: monday + 7 * 86400, accounts: { codex: one(100, 2, [0, 100, 0, 0, 0, 0, 0], { "gpt-x": 100 }),
        "claude-ultra": one(300, 3, [0, 0, 300, 0, 0, 0, 0], { "claude-opus-5-6": 200, "claude-opus-5-6-20261001": 100 }), "claude-work": one(9000, 9, [9000, 0, 0, 0, 0, 0, 0], { hidden: 9000 }) } },
      yesterday: { from: at("2026-12-29T00:00:00-06:00"), to: at("2026-12-30T00:00:00-06:00"), accounts: {} } } };
    const { last_week, yesterday } = data.recaps;
    const r = receipt(last_week, "week", "Last week");
    assert.deepEqual([r.title, r.dates, r.written, r.sessions, r.cost, r.busiest, r.active, r.day], ["Last week", "12/21/26 to 12/27/26", 400, 5, 4, "Wednesday", 2, false]);
    assert.deepEqual(r.lines, [{ id: "claude-ultra", count: 3, name: "Claude Ultra", written: 300 }, { id: "codex", count: 2, name: "Codex", written: 100 }]);
    assert.deepEqual(r.models, [{ name: "Opus 5.6", share: 75 }, { name: "gpt-x", share: 25 }]);
    assert.ok(!/secret|hidden|Work|9000/.test(JSON.stringify(r)), "nothing of work, and no project name");
    assert.equal(receipt(last_week, "week", "Last week", "codex").written, 100);
    const own = receipt(last_week, "week", "Last week", "claude-work");  // a click on its bar does not get it printed either
    assert.deepEqual([own.written, own.lines, own.off, receipt(last_week, "week", "Last week", "codex").off], [0, [], true, false]);
    assert.deepEqual([receipt(yesterday, "day", "Yesterday").written, receipt(yesterday, "day", "Yesterday").dates, receipt(yesterday, "day", "Yesterday").busiest], [0, "Tuesday 12/29/26", ""]);
    assert.equal(receipt(null, "month", "This month"), null);
    setPrefs('{"accounts":{"claude-work":{"receipt":true},"claude-ultra":{"show":false}}}');
    assert.equal(receipt(last_week, "week", "Last week").written, 9100);
    setPrefs(null);
  },
  "a receipt of any time: its name, its edges and what is already there"() {
    const now = at("2026-12-30T14:30:00-06:00"), edge = (kind, back) => { const s = span(kind, back, now); return [s.from, s.to, s.day]; };
    assert.deepEqual(edge("day", 0), [at("2026-12-30T00:00:00-06:00"), now, "2026-12-30"]);
    assert.deepEqual(edge("day", 59), [at("2026-11-01T00:00:00-05:00"), at("2026-11-02T00:00:00-06:00"), "2026-11-01"]);  // the clocks change on it
    assert.deepEqual(edge("week", 1), [at("2026-12-21T00:00:00-06:00"), at("2026-12-28T00:00:00-06:00"), "2026-12-21"]);
    assert.deepEqual(edge("month", 12), [at("2025-12-01T00:00:00-06:00"), at("2026-01-01T00:00:00-06:00"), "2025-12-01"]);
    assert.deepEqual(edge("year", 0), [at("2026-01-01T00:00:00-06:00"), now, "2026-01-01"]);
    assert.equal(span("week", 0, at("2026-12-27T23:00:00-06:00")).day, "2026-12-21");  // a Sunday still belongs to its week
    assert.equal(span("month", 1, at("2026-12-31T12:00:00-06:00")).day, "2026-11-01");  // November has no 31st
    assert.deepEqual([["day", 0], ["day", 1], ["day", 2], ["week", 0], ["week", 1], ["week", 3], ["month", 0], ["month", 1], ["year", 0], ["year", 1]].map(([kind, back]) => spanName(kind, back, now)),
                     ["Today", "Yesterday", "Monday", "This week", "Last week", "3 weeks ago", "This month", "November", "This year", "2025"]);
    // From a bar of the chart to the receipt behind it, and back out again.
    for (const [kind, backs] of [["day", [0, 1, 59, 200]], ["week", [0, 1, 9, 30]], ["month", [0, 1, 12]], ["year", [0, 2]]]) for (const back of backs) assert.equal(stepsTo(kind, span(kind, back, now).from, now), back, kind + back);
    assert.equal(stepsTo("month", span("day", 59, now).from, now), 1);
    // The file already holds five of them. One that was made before midnight is not today's any more.
    const data = { recaps: { today: { from: at("2026-12-30T00:00:00-06:00") }, last_week: { from: at("2026-12-21T00:00:00-06:00") }, month: { from: at("2026-12-01T00:00:00-06:00") } } };
    assert.deepEqual([["day", 0], ["week", 1], ["month", 0]].map(([kind, back]) => ready(data, kind, back, now)), Object.values(data.recaps));
    assert.deepEqual([ready(data, "day", 0, now + 86400), ready(data, "day", 1, now), ready(data, "month", 1, now), ready(data, "year", 0, now), ready(null, "day", 0, now)], [null, null, null, null, null]);
  },
  "a receipt says from when it counts, and never whose first day that was"() {
    const now = at("2026-12-30T14:30:00-06:00"), own = { written: 5, tokens: 5, api_cost_usd: 0, unpriced_tokens: 0, sessions: 1, models: {}, projects: {}, bars: [0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 3] };
    const since = { codex: at("2026-09-03T09:00:00-05:00"), "claude-ultra": at("2026-11-08T09:00:00-06:00"), "claude-work": at("2026-02-01T09:00:00-06:00") }, data = { history: { since } };
    assert.deepEqual([oldest(data), oldest(data, "claude-ultra"), oldest(data, "claude-work")], [since.codex, since["claude-ultra"], null]);  // not even the day of work
    const year = { ...span("year", 0, now), accounts: { codex: own } }, r = receipt(year, "year", "This year", null, oldest(data));
    assert.deepEqual([r.dates, r.busiest, r.active, r.next], ["09/03/26 to 12/30/26", "December", 2, ""]);
    assert.equal(receipt(year, "year", "This year").dates, "01/01/26 to 12/30/26");
    assert.equal(receipt({ ...span("month", 0, now), accounts: { codex: own } }, "month", "This month", null, oldest(data)).dates, "12/01/26 to 12/30/26");
    const before = receipt({ ...span("month", 4, now), accounts: {} }, "month", "August", null, oldest(data));
    assert.deepEqual([before.dates, before.next], ["08/01/26 to 08/31/26", "Counted since 09/03/26"]);
    assert.deepEqual([oldest({}), oldest(null)], [null, null]);
    assert.equal(receipt({ ...span("day", 3, now), accounts: {} }, "day", "Sunday").dates, "12/27/26");  // the day is its title
  },
  "the walkthrough only stops at what is on the tab"() {
    setPrefs(null);
    assert.deepEqual(stops().map(s => s.id), ["icon", "bars", "sessions", "total", "more"]);
    setPrefs('{"show":{"sessions":false,"total":false,"hours":false}}');
    assert.deepEqual(stops().map(s => s.id), ["icon", "bars", "more"]);
    setPrefs('{"show":{"total":false}}');
    assert.deepEqual(stops().map(s => s.id), ["icon", "bars", "sessions", "total", "more"], "the graph alone is a stop too");
    setPrefs(null);
    for (const s of stops()) {
      assert.ok(s.name.length <= 12 && s.say.length <= 126, s.id + " is short: " + s.say.length);
      assert.doesNotMatch(s.say, /[;\u2013\u2014]/);
    }
    assert.match(stops()[0].say, /Press Control Option T, or open Bar Tab again\.$/, "ways in that need no icon");
    assert.match(stops("b")[0].say, /Control Option B/);
    assert.match(stops("off")[0].say, /No icon there\? Open Bar Tab again\.$/);
  },
  "the tips speak from the person's own numbers"() {
    const now = at("2026-12-30T14:00:00-06:00"), day = 86400;
    const plan = (used, days, five) => ({ limits: { status: "ok", windows: [...five === undefined ? [] : [{ window: "5h", used_pct: five, resets_at: now + 7200 }], { window: "week", used_pct: used, resets_at: now + days * day }] } });
    const data = { generated_at: now, running: [{ id: "a", account: "codex", state: "waiting", since: now - 7200, name: "x" }, { id: "b", account: "claude-work", state: "waiting", since: now - 9, name: "secret" }],
      accounts: { "claude-ultra": plan(80, 1), "claude-pro": plan(42, 2, 30), codex: plan(5, 6.8, 0), muse: plan(20, 1, 100), "claude-work": plan(0, .5) },
      closed: { codex: { weeks: [{ at: now - 2 * day, used_pct: 24 }] }, "claude-pro": { weeks: [{ at: now - 3 * day, used_pct: 90 }] }, "claude-work": { weeks: [{ at: now - day, used_pct: 1 }] } } };
    setPrefs('{"accounts":{"claude-work":{"show":false}}}');
    const got = tips(data, now);
    // Muse has more to spare, but its 5 hours are used up. Codex has more left, but nearly its whole week to go.
    assert.deepEqual([got.first.id, got.first.name, got.first.left], ["claude-pro", "Pro", 58]);
    assert.equal(got.read, 0, "nothing counted yet");
    data.accounts.codex.usage = { "7d": { output: 100, tokens: 20100 } }; data.accounts["claude-work"].usage = { "7d": { output: 1, tokens: 9e9 } };
    assert.equal(tips(data, now).read, 200);
    assert.deepEqual([got.over.id, got.over.left], ["codex", 76]);
    assert.ok(!/work|secret/.test(JSON.stringify(got)), "nothing of an account that is not shown");
    // Everybody ahead of their week: then whoever has the most left.
    assert.equal(tips({ generated_at: now, running: [], accounts: { "claude-ultra": plan(95, 3), codex: plan(70, 6) } }, now).first.id, "codex");
    // Nothing known, nothing claimed.
    assert.deepEqual(tips({ generated_at: now, running: [], accounts: {} }, now), { first: null, read: 0, over: null });
    assert.deepEqual(tips(null, now), { first: null, read: 0, over: null });
    assert.equal(tips({ generated_at: now, running: [], accounts: { muse: plan(100, 3) } }, now).first, null, "nobody to start with");
    setPrefs(null);
  },
  "pointing at the graph: the last 30 days, and who wrote how much on one of them"() {
    const now = at("2026-12-30T14:30:00-06:00"), day = (output, tokens = output * 200, cost = 1, unpriced = 0) => ({ output, tokens, api_cost_usd: cost, unpriced_tokens: unpriced, messages: 1 });
    const of = days => ({ usage: { "30d": { days } } });
    const data = { accounts: { "claude-ultra": of({ "2026-11-30": day(9e9), "2026-12-01": day(5), "2026-12-23": day(48405326, 12728220905, 4999.8), "2026-12-30": day(40) }), codex: of({ "2026-12-23": day(34549, 6804729, 7.5) }),
      muse: of({ "2026-12-23": day(865880, 209621097, 0, 5) }), "claude-work": of({ "2026-12-23": day(777) }), "claude-pro": { usage: { "30d": null } } } };
    assert.equal(lastDays(data, now)[22].who[3].name, "Work");  // the home screen shows whoever is shown there
    setPrefs('{"accounts":{"claude-work":{"show":false}}}');
    const days = lastDays(data, now), busy = days[22];
    assert.deepEqual([days.length, days[0].at, days[29].at, days[0].written, days[29].written], [30, at("2026-12-01T00:00:00-06:00"), at("2026-12-30T00:00:00-06:00"), 5, 40]);  // the day before is only half in the file
    assert.deepEqual([busy.at, busy.back, busy.written, Math.round(busy.cost), busy.more, busy.who.map(a => a.id)], [at("2026-12-23T00:00:00-06:00"), 7, 49305755, 5007, true, ["claude-ultra", "muse", "codex"]]);
    assert.ok(!/ork|777/.test(JSON.stringify(days)), "nothing of an account that is not shown");
    assert.deepEqual(daySays(busy, null, true), { head: ["Wed 12/23/26", "49.3M tokens"], lines: [["Ultra", "48.4M", "claude-ultra"], ["Muse", "866K", "muse"], ["Codex", "35K", "codex"], ["At API prices", "$5,007.30+", null]] });
    assert.deepEqual(daySays(busy, null, false).lines.length, 3);
    const own = lastDays(data, now, "claude-ultra")[22];
    assert.deepEqual(daySays(own, "claude-ultra", true), { head: ["Wed 12/23/26", "48.4M tokens"], lines: [["Read and written", "12.7B", null], ["At API prices", "$4,999.80", null]] });
    assert.deepEqual([daySays(days[29], null, false).head[0], daySays(days[28], null, true)], ["Today", { head: ["Yesterday", "Nothing"], lines: [] }]);
    // The clocks change on a day of 25 hours, and each day is there once.
    const autumn = lastDays({ accounts: {} }, at("2026-11-10T12:00:00-06:00")).map(d => new Date(d.at * 1000).toDateString());
    assert.equal(new Set(autumn).size, 30);
    assert.equal(lastDays(null, now).length, 30);
    setPrefs(null);
  },
  "a closed tab: what was left when a week ended, and nothing of work"() {
    const weekLong = 7 * 86400, noon = at("2026-12-29T12:00:00-06:00"), now = noon + 600;
    const week = (end, used, before = 480) => ({ at: end, used_pct: used, read_at: end - before });
    const data = { closed: { codex: { weeks: [week(noon, 29)], busiest: "2026-12-23" }, "claude-work": { weeks: [week(noon, 1)], busiest: null },
      "claude-pro": { weeks: [week(noon - 86400, 57.6, 4 * 3600), week(noon - 86400 - weekLong, 62)], busiest: "2026-12-27" } },
      accounts: { "claude-ultra": { limits: { windows: [{ window: "week", used_pct: 5, resets_at: noon + 2 * 86400 }] } } } };
    const all = closing(data, now);
    // A reading more than an hour old is an upper limit, because more may have been used after it.
    assert.deepEqual(all.lines, [{ id: "claude-pro", name: "Pro", left: 42, most: true }, { id: "codex", name: "Codex", left: 71, most: false }]);
    assert.deepEqual([all.title, all.dates, all.left, all.most, all.closing, all.off], ["Tabs closed", "The last week of each tab", 57, true, true, false]);
    const own = closing(data, now, "claude-pro");
    assert.deepEqual([own.title, own.dates, own.left, own.most, own.busiest, own.read, own.weeks], ["Tab closed", "12/21/26 to 12/28/26", 42, true, "Sunday", "4h before the end", [{ left: 38, most: false }, { left: 42, most: true }]]);
    assert.deepEqual([closing(data, now, "codex").read, closing(data, now, "codex").weeks.length], ["", 1]);  // a fresh reading needs no word
    assert.ok(!/ork/.test(JSON.stringify(all)) && closing(data, now, "claude-work").off, "nothing of work");
    // Before the first one: who closes next.
    assert.deepEqual([closing({ ...data, closed: {} }, now).lines, closing({ ...data, closed: {} }, now).next], [[], "Ultra closes first, Thu 12pm"]);
    assert.deepEqual([closing({ ...data, closed: {} }, now, "claude-ultra").next, closing({ ...data, closed: {} }, now).dates], ["Ultra closes Thu 12pm", ""]);
    const soon = { ...data, closed: {}, accounts: { ...data.accounts, "claude-work": { limits: { windows: [{ window: "week", used_pct: 5, resets_at: noon + 86400 }] } } } };
    assert.equal(closing(soon, now).next, "Ultra closes first, Thu 12pm", "not even the name of work");
    assert.equal(closing({ closed: { codex: { weeks: [week(noon, 104)] } } }, now).left, 0);  // some tools count past 100
    assert.deepEqual([closing({ accounts: {} }, now).next, closing(null, now)], ["", null]);
    // It is news once, for a week, until it was opened.
    assert.deepEqual(lastClosed(data, now), { id: "codex", name: "Codex", at: noon });
    assert.equal(lastClosed(data, noon + weekLong + 1), null);
    setPrefs(JSON.stringify({ closed: noon - 5 })); assert.equal(lastClosed(data, now).id, "codex");
    setPrefs(JSON.stringify({ closed: noon })); assert.equal(lastClosed(data, now), null);
    setPrefs(JSON.stringify({ closed: "x" })); assert.equal(current().closed, 0);
    setPrefs(null);
  },
  "the barcode is Code 39: nine marks and a gap for each sign, three of them wide"() {
    const code = barcode("1230");
    assert.equal(code.length, 6 * 10);
    for (let i = 0; i < code.length; i += 10) assert.deepEqual([code.slice(i, i + 9).filter(size => size > 1).length, code[i + 9]], [3, 1]);
  },
  "a receipt can count everything that was read and written"() {
    const own = { written: 100, tokens: 40000, api_cost_usd: 1, sessions: 2, models: { a: 90, b: 10 }, bars: [0, 100], models_all: { a: 10000, b: 30000 }, bars_all: [39000, 1000], projects: {} };
    const last = { from: NOW, to: NOW + 7 * 86400, accounts: { codex: own } };
    setPrefs('{"slip":{"count":"all"}}');
    const r = receipt(last, "week", "Last week");
    assert.deepEqual([r.written, r.lines[0].written, r.models, r.bars, r.all], [40000, 40000, [{ name: "b", share: 75 }, { name: "a", share: 25 }], [39000, 1000], true]);
    delete own.models_all; delete own.bars_all;  // a file from before
    assert.deepEqual([receipt(last, "week", "Last week").bars, receipt(last, "week", "Last week").models[0]], [[0, 100], { name: "a", share: 90 }]);
    setPrefs(null);
    assert.deepEqual([receipt(last, "week", "Last week").written, receipt(last, "week", "Last week").all], [100, false]);
  },
  "long numbers, short"() {
    assert.deepEqual([0, 7, 999, 1000, 20970, 999400, 999600, 6474791, 159768520, 40776354396, 2e12].map(n => short(n)),
                     ["0", "7", "999", "1K", "21K", "999K", "1M", "6.5M", "159.8M", "40.8B", "2T"]);
    assert.deepEqual([12, 20970, 159768520, 40776354396].map(n => short(n, true)), ["12", "21 thousand", "159.8 million", "40.8 billion"]);
  },
  "pace: ahead of even use or behind it, and when it runs out"() {
    const week = (used, days) => ({ windows: [{ window: "week", used_pct: used, resets_at: NOW + days * 86400 }] });
    assert.deepEqual(pace(week(20, 3.5), NOW), { ahead: 30, out: null });
    assert.deepEqual(pace(week(80, 3.5), NOW), { ahead: -30, out: NOW + Math.round(20 / (80 / 3.5) * 86400) });
    assert.deepEqual(pace(week(100, 3.5), NOW), { ahead: -50, out: NOW });
    assert.equal(pace(week(9, 6.9), NOW).out, null);  // the first hours of a week say nothing yet
    assert.deepEqual([pace(undefined, NOW), pace({ windows: [{ window: "week", used_pct: 5, resets_at: null }] }, NOW)], [null, null]);
  },
  "a new account, or another order, makes no false notes"() {
    const week = used => ({ limits: { windows: [{ window: "week", used_pct: used, resets_at: NOW + 86400 }] } });
    const one = { running: [], accounts: { a: { name: "A", ...week(90) } } }, two = { running: [], accounts: { b: { name: "B", ...week(5) }, a: { name: "A", ...week(90) } } };
    const said = notes(one, two, NOW).concat(notes(two, one, NOW)); setAccounts({ accounts: Object.fromEntries(SIX.map(a => [a.id, a])) });
    assert.deepEqual(said, []);
  },
  "how long until"() {
    assert.deepEqual([30, 3599, 5 * 3600 + 1200, 86400, 86400 + 13 * 3600].map(s => until(NOW + s, NOW)), ["1m", "59m", "5h 20m", "1d", "1d 13h"]);
    assert.deepEqual([until(null, NOW), until(NOW - 5, NOW)], ["", ""]);
  },
  "an account opened: its projects and models, largest first, and what else it read"() {
    const use = { tokens: 5000, output: 100, api_cost_usd: 2, projects: { a: { output: 10 }, b: { output: 60 }, c: { output: 0 }, d: { output: 30 } }, models: { "claude-opus-5-6": { output: 100 }, "claude-haiku-5-5": { output: .4 } } };  // under half a percent is not worth a line
    const data = { accounts: { codex: { usage: { "7d": use } } } };
    assert.deepEqual(detail(data, "codex", "7d", 2), { projects: [{ name: "b", share: 60, written: 60 }, { name: "d", share: 30, written: 30 }], models: [{ name: "Opus 5.6", share: 100, written: 100 }], all: 5000 });
    assert.deepEqual([detail(data, "codex", "24h", 2), detail(null, "muse", "24h", 2)], [{ projects: [], models: [], all: 0 }, { projects: [], models: [], all: 0 }]);
    use.unpriced_tokens = 1; assert.equal(total(data, "7d", "codex").more, true); use.unpriced_tokens = 0;  // a dollar sum that leaves something out says so
    assert.deepEqual([total(data, "7d", "codex"), total(data, "7d", "muse")], [{ written: 100, cost: 2, more: false }, { written: 0, cost: 0, more: false }]);
  },
  "accounts are whatever the file names, and preferences follow them"() {
    setPrefs('{"accounts":{"side":{"name":"Mine"},"office":{"show":true}}}');
    setAccounts({ accounts: { side: { name: "Side", label: "Claude Side" }, office: { name: "Office", private: true }, old: { label: "A very long old label" } } });
    assert.deepEqual(view({ generated_at: NOW, running: [], accounts: {} }, NOW).accounts.map(a => a.name), ["Mine", "Office", "A very long ol"]);
    assert.deepEqual([current().accounts.side.receipt, current().accounts.office.receipt, current().accounts["claude-ultra"]], [true, false, undefined]);
    const nobody = view({ generated_at: NOW, running: [], accounts: {} }, NOW);  // a reading without accounts keeps the ones that are known
    assert.equal(nobody.accounts.length, 3);
    setPrefs(null);
    setAccounts({ accounts: Object.fromEntries(SIX.map(a => [a.id, a])) });
  },
  "life: a line of three turns"() {
    const cells = Array(25).fill(0);
    for (const i of [11, 12, 13]) cells[i] = 1;
    const next = lifeStep(cells, 5, 5);
    assert.deepEqual([...next.keys()].filter(i => next[i]), [7, 12, 17]);
    assert.deepEqual(lifeStep(next, 5, 5), cells);
  },
  "letters are ten lights tall, centered, and the longest hour fits"() {
    const i = letters("I");
    assert.deepEqual(i[1], [0, 1, 1, 1, 1, 1, 1, 1, 1, 0]);
    assert.ok(letters("Done: Café 12% 🙂 left").every(column => column.length === 10));
    assert.ok(letters("12:00 AM").length <= 60);
  },
};

for (const [name, test] of Object.entries(tests)) {
  test();
  console.log("ok  " + name);
}
