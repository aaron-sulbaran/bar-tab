"""Made-up logs only. No network, no accounts."""
import contextlib, fcntl, io, json, os, shutil, sqlite3, sys, tempfile, time, types, unittest
from datetime import datetime
from unittest import mock
from zoneinfo import ZoneInfo
TMP = tempfile.mkdtemp()
os.environ["AGENT_USAGE_USER_HOME"], os.environ["AGENT_USAGE_DATA"] = TMP, os.path.join(TMP, "data")
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import collector as c
from agents import base, claude as claude_code, codex, gemini, muse
with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "accounts.json")) as file:
    SETUP = json.load(file)
c.use(SETUP)

AT = "2026-12-26T10:00:00.000Z"


def claude(id, output, cwd=TMP + "/Personal Projects/site", model="m", **usage):
    return {"type": "assistant", "timestamp": AT, "cwd": cwd, "sessionId": "s",
            "message": {"id": id, "model": model, "usage": dict({"input_tokens": 10, "output_tokens": output}, **usage)}}


class Collector(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.db.executescript(c.SCHEMA)
        self.path = os.path.join(tempfile.mkdtemp(dir=TMP), "log.jsonl")

    def add(self, *lines, end="\n"):
        with open(self.path, "a") as f:
            f.write("\n".join(json.dumps(l) for l in lines) + end)

    def scan(self, tool="claude"):
        _, words, reader = c.READERS[tool]
        c.scan_file(self.db, "a", self.path, words, reader)
        return self.db.execute("select count(*), sum(input), sum(cache_read), sum(cache_write), sum(cache_write_1h), sum(output) from events").fetchone()

    def test_claude_message_counts_once_at_its_final_size(self):
        self.add(claude("x", 1), claude("x", 50), claude("x", 50), claude("y", 5))
        self.assertEqual(self.scan(), (2, 20, 0, 0, 0, 55))

    def test_claude_splits_cache_writes_and_skips_placeholders(self):
        self.add(claude("x", 1, cache_creation_input_tokens=30, cache_creation={"ephemeral_1h_input_tokens": 20, "ephemeral_5m_input_tokens": 10}),
                 claude("z", 9, model="<synthetic>"))
        self.assertEqual(self.scan(), (1, 10, 0, 10, 20, 1))

    def test_only_new_lines_are_read_and_half_lines_wait(self):
        self.add(claude("x", 1))
        self.scan()
        whole = json.dumps(claude("y", 2))
        with open(self.path, "a") as f:
            f.write(whole[:40])
        self.assertEqual(self.scan()[0], 1)
        with open(self.path, "a") as f:
            f.write(whole[40:] + "\n")
        self.assertEqual(self.scan(), (2, 20, 0, 0, 0, 3))

    def test_codex_uses_request_records_over_running_totals(self):
        use = {"input_tokens": 100, "cached_input_tokens": 60, "output_tokens": 7, "total_tokens": 107}
        self.add({"type": "session_meta", "payload": {"id": "s", "cwd": TMP}}, {"type": "turn_context", "payload": {"model": "g", "cwd": TMP}},
                 {"type": "token_usage_record", "timestamp": AT, "payload": {"response_id": "r", "usage": use}},
                 {"type": "event_msg", "timestamp": AT, "payload": {"type": "token_count", "info": {"total_token_usage": use, "last_token_usage": use}}})
        self.assertEqual(self.scan("codex"), (1, 40, 60, 0, 0, 7))

    def test_codex_old_logs_ignore_repeated_totals(self):
        use = {"input_tokens": 100, "output_tokens": 7, "total_tokens": 107}
        count = {"type": "event_msg", "timestamp": AT, "payload": {"type": "token_count", "info": {"total_token_usage": use, "last_token_usage": use}}}
        self.add({"type": "session_meta", "payload": {"id": "s", "cwd": TMP}}, count, count)
        self.assertEqual(self.scan("codex"), (1, 100, 0, 0, 0, 7))

    def test_codex_logs_say_what_was_left_of_past_weeks(self):
        week = 1_798_000_200
        def said(at, used, resets, **more):
            return {"type": "event_msg", "timestamp": datetime.fromtimestamp(at, ZoneInfo("UTC")).isoformat(), "payload": {"type": "token_count", "info": None, "rate_limits": dict({
                "limit_id": "codex", "primary": {"used_percent": 77.0, "window_minutes": 300, "resets_at": at + 100}, "secondary": {"used_percent": used, "window_minutes": 10080, "resets_at": resets}}, **more)}}
        self.add({"type": "session_meta", "payload": {"id": "s", "cwd": TMP}}, said(week - 9000, 20.0, week), said(week - 60, 58.0, week + 7), said(week - 5000, 40.0, week),
                 said(week + 600, 3.0, week + 7 * 86400), said(week - 10, 99.0, week, limit_id="codex_other"), {"type": "event_msg", "timestamp": AT, "payload": {"type": "token_count", "rate_limits": None}})
        self.assertEqual(self.scan("codex")[0], 0)
        odd = said(week - 1, 1.0, 10 ** 20)  # a reading nobody can store, on the line of an answer
        odd["payload"]["info"] = {"total_token_usage": {"total_tokens": 23}, "last_token_usage": {"input_tokens": 1, "output_tokens": 22, "total_tokens": 23}}
        self.add(odd)
        with contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(self.scan("codex")[5], 22)
        self.assertEqual(self.db.execute("select account, window, used_pct, read_at from readings order by resets_at").fetchall(), [("a", "week", 58, week - 60), ("a", "week", 3, week + 600)])

    def test_muse_counts_a_copied_record_once(self):
        def line(id):
            return {"id": id, "recorded_at": 1795196414394441, "stream": {"id": "s"}, "payload": {"source_run_record_id": "r", "event": {
                "kind": "model_completed", "model": "w", "usage": {"input_tokens": 100, "output_tokens": 4, "cache_read_tokens": 30}}}}
        self.add({"payload": {"record": {"cwd": TMP}}}, line("1"), line("2"))
        self.assertEqual(self.scan("muse"), (1, 70, 30, 0, 0, 4))

    def test_project_names(self):
        p = TMP + "/Personal Projects/"
        for folder, name in ((p + "My Site/blog", "My Site"), (p + "a:B/web/.claude/worktrees/x", "a:B"), (p + "corner", "Corner"),
                             (TMP + "/.corner-a", "Corner"), (p + "shop-worktrees/a", "The shop"), ("/private/tmp/x", "Temporary and system"), (None, "Unknown"),
                             (TMP + "/Library/Mobile Documents/iCloud~md~obsidian/Documents/V", "Notes"), (TMP + "/code/shop/src", "shop"),
                             (TMP + "/Documents/shop", "shop"), (TMP + "/shop/src", "shop"), (TMP + "/Developer", "Developer")):
            self.assertEqual(c.project_name(folder), name)

    def test_worktree_counts_toward_its_repo(self):
        tree = TMP + "/Personal Projects/.worktrees/look"
        os.makedirs(tree)
        with open(tree + "/.git", "w") as f:
            f.write("gitdir: %s/Personal Projects/site/.git/worktrees/look\n" % TMP)
        self.assertEqual(c.project_name(tree + "/src"), "site")
        self.assertEqual(c.project_name(TMP + "/Personal Projects/.worktrees/gone"), "Worktree: gone")

    def test_a_worktree_that_points_into_itself_ends(self):
        tree = TMP + "/Personal Projects/.worktrees/odd"
        os.makedirs(tree)
        with open(tree + "/.git", "w") as f:
            f.write("gitdir: %s/.bare" % tree)
        self.assertEqual(c.project_name(tree), "Worktree: odd")

    def test_cost(self):
        rates = {"input_cost_per_token": 4, "cache_read_input_token_cost": 1, "cache_creation_input_token_cost": 5,
                 "cache_creation_input_token_cost_above_1hr": 8, "output_cost_per_token": 20}
        self.assertEqual(c.cost(rates, 1, 1, 1, 1, 1), 38)

    def test_a_long_request_costs_what_long_requests_cost(self):
        prices = {"m": {"input_cost_per_token": 1, "output_cost_per_token": 2, "cache_read_input_token_cost": .5,
                        "input_cost_per_token_above_100k_tokens": 5, "output_cost_per_token_above_100k_tokens": 10, "cache_read_input_token_cost_above_100k_tokens": 3}}
        db, now = sqlite3.connect(":memory:"), int(time.time())
        db.executescript(c.SCHEMA)
        for key, read in (("short", 99_000), ("long", 100_001)):  # the size of each request decides, not their sum
            db.execute("insert into events values(?,'codex',?,'m','','s',1000,?,0,0,10)", (key, now - 60, read - 1000))
        want = (1000 + 98_000 * .5 + 20) + (5000 + 99_001 * 3 + 100)
        self.assertEqual(c.totals(db, prices, now - 3600)["codex"]["api_cost_usd"], want)
        month = c.recaps(db, prices, now)["month"]["accounts"]["codex"]
        self.assertEqual((month["api_cost_usd"], month["sessions"]), (want, 1))

    def test_the_last_reading_before_each_reset_is_kept(self):
        def read(used, resets, at, status="ok", window="week"):
            c.keep_readings(self.db, {"codex": {"status": status, "windows": [base.window(window, used, resets, at, 1)]}})
        week = 1_800_000_000
        read(20, week, week - 9000)
        read(58, week + 7, week - 60)            # the same week: tools move the reset by some seconds
        read(40, week, week - 5000)              # an older reading never replaces a newer one
        read(3, week + 7 * 86400, week + 600)    # the next week is a new line
        read(99, week, week - 1, status="unknown")
        read(12, None, week + 700)               # without a reset nobody knows which week it was
        self.assertEqual(self.db.execute("select account, window, used_pct, read_at from readings order by resets_at").fetchall(),
                         [("codex", "week", 58, week - 60), ("codex", "week", 3, week + 600)])

    def test_hours_end_with_the_current_one(self):
        self.add(claude("x", 7), claude("y", 5))
        self.scan()
        at = c.seconds(AT)
        self.assertEqual(c.by_hour(self.db, at + 60, 3), {"a": [0, 0, 12]})
        self.assertEqual(c.by_hour(self.db, at + 2 * 3600, 3), {"a": [12, 0, 0]})
        self.assertEqual(c.by_hour(self.db, at + 3 * 3600, 3), {})

    def test_recaps_cut_history_at_local_midnights_and_mondays(self):
        zone = ZoneInfo("America/Chicago")
        at = lambda *when: int(datetime(2026, *when, tzinfo=zone).timestamp())
        now = at(12, 30, 14, 30)  # a Wednesday
        rows = [("a", at(12, 30, 0, 0), "m", "s1", 100), ("a", at(12, 30, 14, 29), "n", "s1", 10), ("a", at(12, 29, 23, 59), "m", "s2", 1),
                ("a", at(12, 28, 0, 0), "m", "s3", 1000), ("a", at(12, 27, 23, 59), "m", "s4", 5), ("b", at(12, 21, 0, 0), "m", "s5", 7),
                ("a", at(12, 1, 0, 0), "m", "s6", 2), ("a", at(11, 30, 23, 59), "m", "s7", 9999), ("a", now + 60, "m", "s8", 9999)]
        for i, (account, ts, model, session, output) in enumerate(rows):
            self.db.execute("insert into events values(?,?,?,?,?,?,?,?,?,?,?)", (str(i), account, ts, model, TMP + "/Personal Projects/site", session, 1, 2, 3, 0, output))
        got = c.recaps(self.db, {"m": {"input_cost_per_token": 1, "output_cost_per_token": 1}}, now, zone)
        self.assertEqual(list(got), ["today", "yesterday", "week", "last_week", "month"])
        self.assertEqual([(r["from"], r["to"]) for r in got.values()],
                         [(at(12, 30), now), (at(12, 29), at(12, 30)), (at(12, 28), now), (at(12, 21), at(12, 28)), (at(12, 1), now)])
        today = got["today"]["accounts"]["a"]
        self.assertEqual([today[k] for k in ("written", "tokens", "sessions", "unpriced_tokens")], [110, 122, 1, 16])
        self.assertEqual((today["models"], today["projects"]), ({"m": 100, "n": 10}, {"site": 110}))
        self.assertEqual((today["models_all"], today["bars_all"][0], today["bars_all"][14], sum(today["bars_all"])), ({"m": 106, "n": 16}, 106, 16, 122))
        self.assertEqual((len(today["bars"]), today["bars"][0], today["bars"][14], sum(today["bars"])), (24, 100, 10, 110))
        self.assertGreater(today["api_cost_usd"], 0)
        self.assertEqual(got["yesterday"]["accounts"]["a"]["bars"], [0] * 23 + [1])
        self.assertEqual(got["week"]["accounts"]["a"]["bars"], [1000, 1, 110, 0, 0, 0, 0])
        self.assertEqual(got["week"]["accounts"]["a"]["sessions"], 3)
        self.assertEqual((got["last_week"]["accounts"]["a"]["bars"], got["last_week"]["accounts"]["b"]["bars"]), ([0] * 6 + [5], [7] + [0] * 6))
        self.assertNotIn("b", got["week"]["accounts"])
        month = got["month"]["accounts"]["a"]["bars"]
        self.assertEqual((len(month), month[0], month[29], sum(month)), (31, 2, 110, 1118))

    def here(self, *accounts):
        """These accounts are chosen, and their folders are there."""
        chosen = mock.patch.dict(c.ACCOUNTS, {account: {"home": "", "tool": "claude", "name": account, "label": account, "private": False} for account in accounts})
        chosen.start()
        self.addCleanup(chosen.stop)

    def many(self, now):
        """Answers of 300 days: two accounts, models and folders, long and short requests, sessions that run over days."""
        for i in range(600):
            self.db.execute("insert into events values(?,?,?,?,?,?,?,?,?,?,?)",
                            ("k%d" % i, "codex" if i % 3 else "claude-pro", now - 60 - i * 43_201, "mno"[i % 3], TMP + "/code/" + "ab"[i // 7 % 2], "s%d" % (i // 5),
                             1000 + i, 99_000 * (i % 2) + i, i % 11, i % 13, i))
        return {"m": {"input_cost_per_token": 1e-6, "output_cost_per_token": 2e-6, "input_cost_per_token_above_50k_tokens": 3e-6}, "n": {"input_cost_per_token": 5e-6}}

    def test_old_answers_become_sums_and_no_number_changes(self):
        zone, now = ZoneInfo("America/Chicago"), c.seconds("2026-12-30T14:33:20-06:00")
        prices = self.many(now)
        self.here("codex", "claude-pro")
        months = ["2026-%02d-15" % month for month in range(3, 13)]
        def numbers(at):
            return json.dumps([c.recaps(self.db, prices, at, zone), c.totals(self.db, prices, now - 5 * 86400), c.by_hour(self.db, at)]
                              + [c.receipt(self.db, prices, kind, day, at, zone) for kind in ("day", "week", "month", "year") for day in months], sort_keys=True)
        before = numbers(now)
        self.db.execute("insert into history values('codex',0)")
        c.roll(self.db, prices, now)
        self.assertEqual(numbers(now), before)
        kept = dict(self.db.execute("select account, min(ts) from events where model != 'o' group by 1").fetchall())  # o has no price yet, and waits
        self.assertLess(kept["claude-pro"], now - 290 * 86400)  # its old logs have not all been read, so its answers still have to tell copies apart
        self.assertEqual(c.KEEP, 3)
        self.assertTrue(now - (c.KEEP + 1) * 86400 <= kept["codex"] <= now - (c.KEEP - 1) * 86400)
        self.db.execute("insert into history values('claude-pro',0)")
        for days in (0, 0, 1, 4, 30):  # again on the same day, the days after, and after a holiday
            c.roll(self.db, prices, now + days * 86400)
            self.assertEqual(numbers(now), before, days)
        self.assertEqual(self.db.execute("select count(*) from events").fetchone()[0], 0)

    def test_a_copy_of_an_answer_that_was_summed_is_not_counted_again(self):
        now = c.seconds(AT) + 20 * 86400
        self.here("a")
        self.add(claude("x", 50))
        self.scan()
        self.db.execute("insert into history values('a',0)")
        c.roll(self.db, {}, now)
        with open(self.path, "w") as copy:  # an old session is taken up again: its past is copied into the new log
            copy.write("\n".join(json.dumps(line) for line in (claude("x", 50), dict(claude("y", 7), timestamp="2027-01-15T09:00:00.000Z"))) + "\n")
        self.db.execute("delete from files")
        self.scan()
        year = c.receipt(self.db, {}, "year", "2026-07-01", now, ZoneInfo("America/Chicago"))["accounts"]["a"]
        self.assertEqual((year["written"], c.receipt(self.db, {}, "month", "2027-01-01", now)["accounts"]["a"]["written"]), (50, 7))

    def test_an_answer_that_comes_again_with_a_later_date_is_the_same_answer(self):
        # Its blocks have times of their own, and one of them may be on the other side of the border.
        now = c.seconds(AT) + 20 * 86400
        self.here("a")
        self.add(claude("x", 50), dict(claude("x", 98), timestamp="2026-12-27T10:00:00.000Z"))
        self.scan()
        self.db.execute("insert into history values('a',0)")
        c.roll(self.db, {}, now)
        with open(self.path, "w") as copy:
            copy.write("\n".join(json.dumps(line) for line in (claude("x", 50), dict(claude("x", 98), timestamp="2027-01-14T10:00:00.000Z"))) + "\n")
        self.db.execute("delete from files")
        self.scan()
        self.assertEqual(self.db.execute("select sum(output) from events").fetchone()[0], None)
        self.assertEqual(self.db.execute("select sum(output) from sums").fetchone()[0], 98)

    def test_an_answer_found_late_is_still_counted(self):
        now = c.seconds(AT) + 20 * 86400
        self.here("a")
        self.db.execute("insert into history values('a',0)")
        self.add(claude("x", 50))
        self.scan()
        c.roll(self.db, {}, now)
        self.add(claude("late", 7))  # an older day than what was summed, but nobody has seen it
        self.scan()
        written = lambda at: c.receipt(self.db, {}, "month", "2026-12-26", at)["accounts"]["a"]["written"]
        self.assertEqual(written(now), 57)
        c.roll(self.db, {}, now + 2 * 86400)
        self.assertEqual((written(now + 2 * 86400), self.db.execute("select count(*) from events").fetchone()[0]), (57, 0))

    def test_a_model_without_a_price_yet_waits_two_weeks(self):
        now, prices = c.seconds(AT) + 10 * 86400, {"known": {"input_cost_per_token": 1}}
        self.here("a")
        self.db.execute("insert into history values('a',0)")
        self.add(claude("x", 1, model="known"), claude("y", 2, model="brand-new"))
        self.scan()
        c.roll(self.db, prices, now)
        self.assertEqual(self.db.execute("select model from events").fetchall(), [("brand-new",)])
        prices["brand-new"] = {"input_cost_per_token": 1, "input_cost_per_token_above_1k_tokens": 5}
        c.roll(self.db, prices, now + 86400)
        self.assertEqual(self.db.execute("select count(*) from events").fetchone()[0], 0)

    def test_an_everyday_run_does_not_get_slower_with_the_years(self):
        now = c.seconds(AT)
        prices = self.many(now)
        def work():
            steps = [0]
            def step():
                steps[0] += 1
            self.db.set_progress_handler(step, 100)
            c.recaps(self.db, prices, now), c.closed(self.db, now), c.by_hour(self.db, now), c.since(self.db)
            for days in (1, 7, 30):
                c.totals(self.db, prices, now - days * 86400)
            self.db.set_progress_handler(None, 0)
            return steps[0]
        self.db.executemany("insert into readings values(?,'week',?,50,?)", [("codex", now - 86400, now - 90000), ("gone", now - 900 * 86400, now - 901 * 86400)])
        before = work()
        self.db.executemany("insert into names(id,text) values(?,?)", [(i, "s%d" % i) for i in range(1000, 1100)] + [(1, "codex"), (2, "m"), (3, "/a")])
        self.db.executemany("insert into sums values(?,1,?,3,2,0,1,1,1,1,1,1)", [((now - 60 * 86400) // 900 - i // 5, 1000 + i % 100) for i in range(60_000)])
        self.assertLess(work(), before * 1.5)

    def test_a_receipt_for_any_day_week_month_or_year(self):
        zone = ZoneInfo("America/Chicago")
        at = lambda *when: int(datetime(*when, tzinfo=zone).timestamp())
        now = at(2026, 12, 30, 14, 30)
        for i, (ts, output) in enumerate(((at(2025, 12, 31, 23, 59), 1), (at(2026, 1, 1, 0, 0), 2), (at(2026, 11, 1, 1, 30), 4), (at(2026, 11, 30, 23, 59), 8), (at(2026, 12, 1, 0, 0), 16), (now - 60, 32))):
            self.db.execute("insert into events values(?,'a',?,'m','','s',0,0,0,0,?)", (str(i), ts, output))
        def ask(kind, day):
            got = c.receipt(self.db, {}, kind, day, now, zone)
            return got["from"], got["to"], got["accounts"]["a"]["bars"] if got["accounts"] else None
        self.assertEqual(ask("month", "2026-11-17"), (at(2026, 11, 1), at(2026, 12, 1), [4] + [0] * 28 + [8]))
        self.assertEqual(ask("year", "2026-05-05"), (at(2026, 1, 1), now, [2] + [0] * 9 + [12, 48]))
        self.assertEqual(ask("year", "2025-05-05"), (at(2025, 1, 1), at(2026, 1, 1), [0] * 11 + [1]))
        self.assertEqual(ask("week", "2026-11-01"), (at(2026, 10, 26), at(2026, 11, 2), [0] * 6 + [4]))  # a Sunday, and the clocks change
        self.assertEqual(ask("day", "2026-11-01"), (at(2026, 11, 1), at(2026, 11, 2), [0, 4] + [0] * 22))
        self.assertEqual(ask("day", "2026-06-01"), (at(2026, 6, 1), at(2026, 6, 2), None))
        self.assertEqual(ask("month", "2026-12-01")[1], now)
        for kind, name in (("day", "today"), ("week", "week"), ("month", "month")):  # the same counting, asked in two ways
            self.assertEqual(c.receipt(self.db, {}, kind, "2026-12-30", now, zone), c.recaps(self.db, {}, now, zone)[name])

    def test_a_closed_week_is_the_last_reading_before_its_reset(self):
        zone, week, noon = ZoneInfo("America/Chicago"), 7 * 86400, c.seconds("2026-12-29T12:00:00-06:00")
        rows = [("codex", "week", noon - n * week, 10 * n + 8, noon - n * week - 480) for n in range(8)]  # eight weeks, 8% used in the newest
        rows += [("codex", "week", noon + week, 3, noon + 60), ("codex", "5h", noon - 3600, 99, noon - 3700),  # still open, and not a week
                 # The tool moved this reset two days before it came, so that week never closed on the 27th.
                 ("claude-pro", "week", noon - 2 * 86400, 20, noon - 4 * 86400), ("claude-pro", "week", noon - 86400, 58, noon - 86400 - 7200),
                 # And this one it moved forward: the later date was given up, the earlier one came.
                 ("muse", "week", noon + 3 * 86400, 30, noon - 4 * 86400), ("muse", "week", noon - 3600, 44, noon - 4000), ("muse", "week", noon - 3600 - week, 70, noon - week - 4000)]
        self.db.executemany("insert into readings(account, window, resets_at, used_pct, read_at) values(?,?,?,?,?)", rows)
        for key, day, output in (("a", "2026-12-22T09:00:00-06:00", 500), ("b", "2026-12-23T23:30:00-06:00", 90), ("c", "2026-12-23T08:00:00-06:00", 30), ("d", "2026-12-24T00:30:00-06:00", 100)):
            self.db.execute("insert into events values(?,'codex',?,'m','','s',0,0,0,0,?)", (key, c.seconds(day), output))  # "a" is before the week began
        got = c.closed(self.db, noon + 600, zone)
        self.assertEqual(sorted(got), ["claude-pro", "codex", "muse"])
        self.assertEqual([w["used_pct"] for w in got["muse"]["weeks"]], [44, 70])
        self.assertEqual(got["codex"]["weeks"], [{"at": noon - n * week, "used_pct": 10 * n + 8, "read_at": noon - n * week - 480} for n in range(6)])
        self.assertEqual(got["codex"]["busiest"], "2026-12-23")
        self.assertEqual(got["claude-pro"], {"weeks": [{"at": noon - 86400, "used_pct": 58, "read_at": noon - 86400 - 7200}], "busiest": None})
        self.assertEqual(c.closed(self.db, noon - 20 * week, zone), {})

    def test_recaps_keep_every_token_when_the_clocks_change(self):
        zone = ZoneInfo("America/Chicago")
        at = lambda *when: int(datetime(2026, *when, tzinfo=zone).timestamp())
        first = at(11, 1, 1, 30)  # 1:30 happens twice on this Sunday
        for i, ts in enumerate([first, first + 3600, at(11, 1, 23, 59)]):
            self.db.execute("insert into events values(?,?,?,?,?,?,?,?,?,?,?)", (str(i), "a", ts, "m", TMP, "s", 0, 0, 0, 0, 10))
        got = c.recaps(self.db, {}, at(11, 2, 9, 0), zone)
        self.assertEqual((len(got["yesterday"]["accounts"]["a"]["bars"]), got["yesterday"]["accounts"]["a"]["bars"][1]), (24, 20))
        self.assertEqual(got["last_week"]["accounts"]["a"]["bars"], [0] * 6 + [30])

    def test_expired_window_is_empty(self):
        self.assertEqual(c.window("5h", 104, 1000, 900, now=1001)["used_pct"], 0)
        self.assertEqual(c.window("5h", 104, 1000, 900, now=999)["used_pct"], 104)

    def test_limit_replies(self):
        got = codex.windows({"primary": {"usedPercent": 3, "windowDurationMins": 300, "resetsAt": 99}, "secondary": None}, 50)
        self.assertEqual([(w["window"], w["used_pct"]) for w in got["windows"]], [("5h", 3)])
        self.assertEqual(muse.windows({"allowance": None, "hint": "none"}, 50)["status"], "unknown")
        got = muse.windows({"allowance": {"window": {"usedPercent": 9, "resetsAtMs": 99000}, "weekly": {"usedPercent": 40}}}, 50)
        self.assertEqual([w["used_pct"] for w in got["windows"]], [9, 40])

    def test_failed_tool_keeps_its_last_reading(self):
        old = {"accounts": {"x": {"limits": {"windows": [{"window": "week", "used_pct": 40, "resets_at": 9999999999, "read_at": 1}]}}}}
        saved, c.LIMITS = c.LIMITS, {"x": (None, lambda: 1 / 0)}
        try:
            got = c.all_limits(old)["x"]
        finally:
            c.LIMITS = saved
        self.assertEqual((got["status"], got["windows"][0]["used_pct"]), ("stale", 40))


class Asking(unittest.TestCase):
    def test_codex_is_asked_only_every_five_minutes(self):
        calls, saved = [], c.LIMITS
        c.LIMITS = {"codex": (None, lambda: calls.append(1) or c.result([c.window("week", 5, 9999999999, 1)]))}
        try:
            first = c.all_limits({})
            again = c.all_limits({"accounts": {"codex": {"limits": first["codex"]}}})
            first["codex"]["asked_at"] -= 400
            c.all_limits({"accounts": {"codex": {"limits": first["codex"]}}})
        finally:
            c.LIMITS = saved
        self.assertEqual((len(calls), again["codex"]["windows"][0]["used_pct"]), (2, 5))

    def test_antigravity_is_asked_only_every_five_minutes_and_uses_the_installed_agy(self):
        calls = []
        def fake(path, now=None):
            calls.append(path)
            return c.result([c.window("week", 5, 9999999999, 1)])
        saved, c.LIMITS = c.LIMITS, {"antigravity": (None, gemini.limits({"home": ".cache/agy-worker", "limits": "auto"})[1])}
        os.makedirs(TMP + "/.local/bin", exist_ok=True)
        open(TMP + "/.local/bin/agy", "w").close()
        try:
            with mock.patch.object(gemini, "quota", fake):
                first = c.all_limits({})
                c.all_limits({"accounts": {"antigravity": {"limits": first["antigravity"]}}})
        finally:
            c.LIMITS = saved
        self.assertEqual(calls, [os.path.join(TMP, ".local/bin/agy")])


    def test_a_tool_that_started_a_model_turn_is_not_asked_again_that_day(self):
        calls, saved = [], c.LIMITS
        c.LIMITS = {"claude": (None, lambda: calls.append(1) or c.result([], base.TURN))}
        try:
            first = c.all_limits({})
            first["claude"]["asked_at"] -= 3600
            again = c.all_limits({"accounts": {"claude": {"limits": first["claude"]}}})
            again["claude"]["asked_at"] -= 86400
            c.all_limits({"accounts": {"claude": {"limits": again["claude"]}}})
        finally:
            c.LIMITS = saved
        self.assertEqual(len(calls), 2)


class Usage(unittest.TestCase):
    def test_usage_text_gives_both_windows_and_their_resets(self):
        now = c.seconds("2026-12-28T20:00:00+00:00")
        got = claude_code.usage_windows("Current session: 16% used \u00b7 2h of 5h \u00b7 resets Dec 28 at 4:30pm (America/Chicago)\n"
                                     "Current week (all models): 4% used \u00b7 day 4 of 7 \u00b7 resets Jan 1, 2027 at 1pm (America/Chicago)\n", now)
        self.assertEqual([(w["window"], w["used_pct"], w["resets_at"]) for w in got["windows"]],
                         [("5h", 16.0, c.seconds("2026-12-28T16:30:00-06:00")), ("week", 4.0, c.seconds("2027-01-01T13:00:00-06:00"))])
        self.assertEqual(claude_code.reset_time("1pm", "America/Chicago", now), c.seconds("2026-12-29T13:00:00-06:00"))
        self.assertEqual(claude_code.usage_windows("nothing here", now)["status"], "unknown")


class Agy(unittest.TestCase):
    def test_a_job_counts_once_with_cached_reads_beside_input(self):
        db = sqlite3.connect(":memory:")
        db.executescript(c.SCHEMA)
        path = os.path.join(tempfile.mkdtemp(dir=TMP), "ledger.jsonl")
        line = {"job": "j1", "at": AT, "model": "", "repo": None, "input_tokens": 100, "output_tokens": 20,
                "thinking_tokens": 15, "cache_read_tokens": 300, "total_tokens": 120}
        with open(path, "w") as out:
            out.write(json.dumps(line) + "\n" + json.dumps(line) + "\n")
        _, words, reader = c.READERS["antigravity"]
        c.scan_file(db, "antigravity", path, words, reader)
        self.assertEqual(db.execute("select count(*), sum(input), sum(cache_read), sum(output) from events").fetchone(),
                         (1, 100, 300, 20))


class NewTool(unittest.TestCase):
    """The shape every file in agents/ has. A tool that nobody here has heard of is found, counted, asked and kept."""
    def setUp(self):
        self.tool = types.ModuleType("agents.example")
        def read(line, state):
            return [base.event("example:" + line["id"], base.seconds(line["at"]), line["model"], line.get("cwd"), "s", 5, 0, 0, 0, line["out"])]
        def limits(account):
            return (None, lambda: base.result([base.window("week", 30, 9999999999, 1)], account["home"]))
        vars(self.tool).update(ID="example", NAME="Example", LABEL="Example Code", HOME=".example", MORE=(".example-*",), LOGS="logs/**/*.jsonl", WORDS=(b'"out"',), read=read, limits=limits)
        c.AGENTS["example"] = self.tool
        self.addCleanup(c.use, SETUP)
        self.addCleanup(c.AGENTS.pop, "example")
        for name in (".example", ".example-work"):
            os.makedirs(os.path.join(TMP, name, "logs/a"))
            self.addCleanup(shutil.rmtree, os.path.join(TMP, name))
            with open(os.path.join(TMP, name, "logs/a/1.jsonl"), "w") as log:
                log.write(json.dumps({"id": name, "at": datetime.fromtimestamp(time.time()).astimezone().isoformat(), "model": "m-1", "out": 7}) + "\n")

    def test_one_file_is_all_a_new_tool_needs(self):
        found = [a for a in c.find() if a["tool"] == "example"]
        self.assertEqual([(a["id"], a["name"], a["label"], a["home"], a["private"], a["links"]) for a in found],
                         [("example", "Example", "Example Code", ".example", False, False), ("example-work", "Work", "Example Work", ".example-work", True, False)])
        c.use({"accounts": found})
        db = sqlite3.connect(":memory:")
        db.executescript(c.SCHEMA)
        c.scan(db, 30)
        self.assertEqual(sorted(db.execute("select account, input, output from events")), [("example", 5, 7), ("example-work", 5, 7)])
        got = c.all_limits({})
        self.assertEqual((got["example"]["windows"][0]["used_pct"], got["example-work"]["note"]), (30, ".example-work"))

    def test_every_real_one_has_the_same_shape(self):
        self.assertEqual([a for a in c.AGENTS if a != "example"], ["claude", "codex", "muse", "antigravity"])
        for id, tool in c.AGENTS.items():
            self.assertEqual(tool.ID, id)
            for name, kind in (("NAME", str), ("LABEL", str), ("HOME", str), ("MORE", tuple), ("LOGS", (str, tuple)), ("WORDS", tuple)):
                self.assertIsInstance(getattr(tool, name), kind, id + " " + name)
            file, ask = tool.limits({"home": tool.HOME, "limits": "auto"})
            self.assertTrue(callable(tool.read) and (file or ask), id)


class Setup(unittest.TestCase):
    """Finding the agents on a Mac nobody described, and keeping what was chosen."""
    def setUp(self):
        for name in os.listdir(TMP):
            if name.startswith((".claude", ".codex", ".local", ".cache", "data")):
                path = os.path.join(TMP, name)
                shutil.rmtree(path) if os.path.isdir(path) else os.remove(path)
        self.addCleanup(c.use, SETUP)

    def log(self, path, when=1000):
        path = os.path.join(TMP, path)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        open(path, "w").close()
        os.utime(path, (when, when))

    def test_agents_are_found_by_the_logs_they_keep(self):
        self.log(".claude/projects/a/1.jsonl", 1000)
        self.log(".claude/projects/b/2.jsonl", 3000)
        self.log(".claude-side/projects/a/1.jsonl")
        self.log(".claude-work/projects/a/1.jsonl")
        self.log(".codex/sessions/2026/12/1.jsonl", 500)
        os.makedirs(TMP + "/.claude-empty")
        got = c.find()
        self.assertEqual([(a["id"], a["name"], a["label"], a["tool"], a["home"], a["private"], a["links"], a["logs"], a["last"]) for a in got],
                         [("claude", "Claude", "Claude Code", "claude", ".claude", False, True, 2, 3000),
                          ("claude-side", "Side", "Claude Side", "claude", ".claude-side", False, True, 1, 1000),
                          ("claude-work", "Work", "Claude Work", "claude", ".claude-work", True, False, 1, 1000),
                          ("codex", "Codex", "Codex", "codex", ".codex", False, False, 1, 500)])
        self.assertEqual({a["limits"] for a in got if a["tool"] == "claude"}, {"auto"})
        self.log(".local/share/muse/sessions/x/session.jsonl")
        self.log(".cache/agy-worker/ledger.jsonl")
        self.assertEqual([(a["id"], a["name"], a["label"]) for a in c.find()][-2:], [("muse", "Muse", "Muse Code"), ("antigravity", "Gemini", "Gemini")])

    def test_without_a_file_the_found_ones_are_used_and_with_one_the_chosen_ones(self):
        self.log(".claude/projects/a/1.jsonl")
        self.log(".codex/sessions/1.jsonl")
        c.use(c.load_config())
        self.assertEqual(list(c.ACCOUNTS), ["claude", "codex"])
        self.assertFalse(os.path.exists(c.CONFIG))  # looking changes nothing
        c.save_accounts([dict(c.find()[1], name="  Second look  ", surprise=1)])
        self.assertEqual(list(c.ACCOUNTS), ["codex"])  # in use at once
        saved = json.load(open(c.CONFIG))["accounts"]
        self.assertEqual(saved, [{"id": "codex", "name": "Second look", "label": "Codex", "tool": "codex", "home": ".codex", "private": False, "links": False, "limits": "auto"}])
        self.assertEqual(os.stat(c.CONFIG).st_mode & 0o777, 0o600)
        self.assertEqual([(a["id"], a["name"], a["chosen"]) for a in c.find()], [("codex", "Second look", True), ("claude", "Claude", False)])  # what is in use comes first, by its own name

    def test_a_folder_anywhere_is_recognized_by_what_is_in_it(self):
        self.log("odd place/one/projects/a/1.jsonl")
        self.log("odd place/two/sessions/2026/1.jsonl")
        self.log("odd place/three/sessions/a/session.jsonl")
        os.makedirs(TMP + "/odd place/none", exist_ok=True)
        got = [c.find(os.path.join(TMP, "odd place", name)) for name in ("one", "two", "three", "none", "gone")]
        self.assertEqual([[(a["id"], a["name"], a["tool"], a["home"]) for a in found] for found in got],
                         [[("claude-one", "One", "claude", "odd place/one")], [("codex-two", "Two", "codex", "odd place/two")], [("muse-three", "Three", "muse", "odd place/three")], [], []])
        shutil.rmtree(TMP + "/odd place")

    def test_a_wrong_choice_is_refused_and_the_old_one_stays(self):
        self.log(".codex/sessions/1.jsonl")
        good = c.find()[0]
        c.save_accounts([good])
        before = open(c.CONFIG).read()
        for bad in ([], None, {}, [5], [good, good], [dict(good, id="../x")], [dict(good, id="")], [dict(good, tool="other")], [dict(good, tool=["claude"])], [dict(good, home=".gone")],
                    [dict(good, name=" ")], [dict(good, name="x" * 15)], [dict(good, label="x" * 25)], [dict(good, limits="often")]):
            with self.assertRaises(ValueError, msg=str(bad)):
                c.save_accounts(bad)
        self.assertEqual(open(c.CONFIG).read(), before)

    def test_other_settings_survive_a_new_choice(self):
        self.log(".codex/sessions/1.jsonl")
        os.makedirs(c.DATA, exist_ok=True)
        json.dump({"accounts": c.find(), "aliases": {"shop": "The shop"}, "containers": ["Stuff"]}, open(c.CONFIG, "w"))
        c.use(c.load_config())
        c.save_accounts(c.find())
        self.assertEqual((c.project_name(TMP + "/Stuff/shop/x"), json.load(open(c.CONFIG))["containers"]), ("The shop", ["Stuff"]))

    def test_a_chosen_agent_stays_when_its_folder_is_gone(self):
        self.log(".codex/sessions/1.jsonl")
        self.log(".claude/projects/a/1.jsonl")
        c.save_accounts(c.find())
        shutil.rmtree(TMP + "/.codex")
        self.assertEqual([a["id"] for a in c.load_config()["accounts"]], ["claude", "codex"])
        self.assertEqual([a["id"] for a in c.find()], ["claude", "codex"])  # and setting up again still offers it

    def test_saving_again_works_when_a_chosen_folder_is_gone(self):
        self.log(".codex/sessions/1.jsonl")
        self.log(".claude/projects/a/1.jsonl")
        c.save_accounts(c.find())
        shutil.rmtree(TMP + "/.codex")
        c.save_accounts(c.find())
        self.assertEqual(list(c.ACCOUNTS), ["claude", "codex"])
        with self.assertRaises(ValueError):
            c.save_accounts(c.find() + [dict(c.find()[0], id="new", home=".never")])

    def test_a_run_with_a_broken_file_counts_nothing(self):
        # Counting under made-up accounts would split the history for good, and forget who is private.
        self.log(".claude/projects/a/1.jsonl", time.time())
        c.save_accounts([dict(c.find()[0], id="mine", private=True)])
        for text in ("{", json.dumps({"accounts": [dict(c.find()[0], name="x" * 15)]})):
            with open(c.CONFIG, "w") as out:
                out.write(text)
            c.ACCOUNTS.clear()
            with self.assertRaises(SystemExit) as stopped, mock.patch.object(c, "collect") as collect:
                c.main(["collect"])
            self.assertTrue(stopped.exception.code)
            collect.assert_not_called()
        c.save_accounts([dict(c.find()[0])])  # choosing again repairs it, and keeps the broken one
        self.assertTrue(os.path.exists(c.CONFIG + ".broken"))

    def test_a_run_that_had_to_wait_says_so(self):
        self.log(".codex/sessions/1.jsonl")
        with mock.patch.object(c, "collect", return_value=False), self.assertRaises(SystemExit) as stopped:
            c.main(["collect"])
        self.assertEqual(stopped.exception.code, 3)

    def test_a_private_account_never_has_links(self):
        self.log(".claude/projects/a/1.jsonl")
        c.save_accounts([dict(c.find()[0], private=True, links=True)])
        self.assertFalse(c.ACCOUNTS["claude"]["links"])
        c.use({"accounts": [dict(c.find()[0], private=True, links=True)]})
        self.assertFalse(c.ACCOUNTS["claude"]["links"])

    def test_every_account_has_an_id_of_its_own(self):
        for folder in (".claude", ".claude-side", ".claude-side-2", ".claude_side", "odd place/.claude", "odd place/.claude-side"):
            self.log(folder + "/projects/a/1.jsonl")
        self.addCleanup(shutil.rmtree, TMP + "/odd place")
        got = c.find()
        self.assertEqual(len({a["id"] for a in got}), 4)
        self.assertNotIn(c.find(TMP + "/odd place/.claude")[0]["id"], {a["id"] for a in got})
        c.save_accounts(c.find(TMP + "/odd place/.claude-side"))
        self.assertEqual(len({a["id"] for a in c.find()}), 5)  # a chosen folder elsewhere hides none of them

    def test_an_account_taken_out_and_chosen_again_has_its_history(self):
        self.log(".claude/projects/a/1.jsonl")
        self.log(".codex/sessions/1.jsonl")
        claude, codex = c.find()
        c.save_accounts([dict(claude, id="mine"), codex])
        c.save_accounts([codex])
        self.assertEqual([a["id"] for a in c.find()], ["codex", "mine"])
        c.save_accounts([codex])
        self.assertEqual([a["id"] for a in c.find()], ["codex", "mine"])

    def test_an_id_stays_with_its_folder_even_when_the_file_is_lost(self):
        self.log(".claude/projects/a/1.jsonl", time.time())
        self.log(".codex/sessions/1.jsonl")
        claude, codex = c.find()
        os.makedirs(c.DATA, exist_ok=True)
        with open(c.CONFIG, "w") as out:  # written by hand, like the first one was
            json.dump({"accounts": [dict(claude, id="mine", private=True), codex]}, out)
        c.ACCOUNTS.clear()
        with mock.patch.object(c, "collect", return_value=True):
            c.main(["collect"])
        for lost in ("{", None):
            os.remove(c.CONFIG) if lost is None else open(c.CONFIG, "w").write(lost)
            self.assertEqual([(a["id"], a["private"], a["links"]) for a in c.find()], [("mine", True, False), ("codex", False, False)])
        c.save_accounts(c.find())
        for wrong in ([dict(claude, id="other")], [dict(codex, id="mine")]):
            with self.assertRaises(ValueError):
                c.save_accounts(wrong)

    def test_a_folder_name_is_not_a_pattern(self):
        for folder, day in (("odd place/a*b", 1), ("odd place/aXXb", 2), ("odd place/[old] claude ", 3)):
            self.log(folder + "/projects/p/%d.jsonl" % day, time.time())
        self.addCleanup(shutil.rmtree, TMP + "/odd place")
        for folder in ("a*b", "[old] claude "):
            c.save_accounts(c.find(TMP + "/odd place/" + folder))
            told, db = [], sqlite3.connect(":memory:")
            db.executescript(c.SCHEMA)
            c.scan(db, 30, lambda done, total: told.append(total))
            self.assertEqual(told[-1], 1, folder)

    def test_a_broken_file_is_not_an_empty_one(self):
        self.log(".codex/sessions/1.jsonl")
        os.makedirs(c.DATA, exist_ok=True)
        for text in ("{", "[]", '{"accounts": 5}', '{"accounts": [{"id": "x"}]}'):
            with open(c.CONFIG, "w") as out:
                out.write(text)
            self.assertEqual(list(c.load_config()["accounts"][0].items())[0], ("id", "codex"), text)

    def test_claude_limits_come_from_its_file_and_only_else_from_asking(self):
        asked = []
        reading = {"cachedUsageUtilization": {"fetchedAtMs": 5000, "utilization": {"seven_day": {"utilization": 30, "resets_at": "2099-01-01T00:00:00Z"}}}}
        self.log(".claude/projects/a/1.jsonl")
        self.log(".claude-side/projects/a/1.jsonl")
        json.dump(reading, open(TMP + "/.claude.json", "w"))  # the first one keeps its file beside its folder, every other one inside
        json.dump(reading, open(TMP + "/.claude-side/.claude.json", "w"))
        with mock.patch.object(claude_code, "ask", side_effect=lambda folder: asked.append(folder) or c.result([c.window("week", 9, 9999999999, 1)])):
            c.use({"accounts": c.find()})
            first = c.all_limits({})
            self.assertEqual(([v["windows"][0]["used_pct"] for v in first.values()], asked), ([30, 30], []))
            os.remove(TMP + "/.claude-side/.claude.json")
            second = c.all_limits({})
            self.assertEqual((second["claude-side"]["windows"][0]["used_pct"], asked), (9, [TMP + "/.claude-side"]))
            c.all_limits({"accounts": {name: {"limits": value} for name, value in second.items()}})
            self.assertEqual(len(asked), 1)  # not again within five minutes
            c.use({"accounts": [dict(a, limits="saved") for a in c.find()]})
            self.assertEqual((c.all_limits({})["claude-side"]["status"], len(asked)), ("unknown", 1))

    def test_reading_tells_how_far_it_is(self):
        for i in range(3):
            self.log(".codex/sessions/%d.jsonl" % i, time.time())
        c.use(c.load_config())
        db, told = sqlite3.connect(":memory:"), []
        db.executescript(c.SCHEMA)
        c.scan(db, 30, lambda done, total: told.append((done, total)))
        self.assertEqual(told, [(0, 3), (1, 3), (2, 3), (3, 3)])
        told.clear()
        c.scan(db, 30, lambda done, total: told.append((done, total)))
        self.assertEqual(told, [(0, 0)])  # nothing is new

    def old(self, path, days, id, output):
        """A Codex log that was last written so many days ago."""
        when, path = time.time() - days * 86400, os.path.join(TMP, path)
        at = datetime.fromtimestamp(when, ZoneInfo("UTC")).isoformat()
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w") as file:
            for line in ({"type": "session_meta", "timestamp": at, "payload": {"id": id, "cwd": TMP}}, {"type": "token_usage_record", "timestamp": at, "payload": {"response_id": id, "usage": {"input_tokens": 1, "output_tokens": output}}}):
                file.write(json.dumps(line) + "\n")
        os.utime(path, (when, when))

    def test_older_logs_are_read_bit_by_bit_and_only_then_summed(self):
        for days, folder, output in ((2, "sessions", 1), (40, "sessions", 10), (100, "archived_sessions", 100), (300, "sessions", 1000)):
            self.old(".codex/%s/%d.jsonl" % (folder, days), days, str(days), output)
        c.use(c.load_config())
        db = sqlite3.connect(os.path.join(tempfile.mkdtemp(dir=TMP), "usage.db"))
        self.addCleanup(db.close)
        db.executescript(c.SCHEMA)
        written = lambda: db.execute("select coalesce(sum(output),0) from events").fetchone()[0]
        c.scan(db, 30)
        self.assertEqual(written(), 1)
        self.assertFalse(c.older(db, 0))   # the time is up at once, but every call gets one log further, the newest first
        self.assertEqual(written(), 11)
        c.roll(db, {}, time.time())
        self.assertEqual(written(), 11)    # too early to sum
        self.assertTrue(c.older(db, 60))
        self.assertEqual(written(), 1111)  # an archived session counts too
        c.roll(db, {}, time.time())
        self.assertEqual((written(), db.execute("select sum(output) from sums").fetchone()[0]), (1, 1110))
        self.assertEqual(db.execute("select count(*) from files").fetchone()[0], 1)  # old logs need no bookmark any more
        told = []
        c.scan(db, 30, lambda done, total: told.append(total))
        self.assertEqual((told, c.older(db, 60), written()), ([0], True, 1))
        os.rename(os.path.join(TMP, ".codex/sessions/2.jsonl"), os.path.join(TMP, ".codex/archived_sessions/2.jsonl"))
        c.scan(db, 30)
        self.assertEqual(written(), 1)     # archived later, still counted once

    def test_an_account_whose_folder_is_away_is_not_summed(self):
        self.old(".codex/sessions/1.jsonl", 20, "1", 5)
        c.use(c.load_config())
        db = sqlite3.connect(":memory:")
        db.executescript(c.SCHEMA)
        c.scan(db, 30)
        self.assertTrue(c.older(db, 60))
        os.rename(os.path.join(TMP, ".codex"), os.path.join(TMP, ".codex-away"))
        c.roll(db, {}, time.time())  # its logs may come back with answers of days that would be closed by then
        self.assertEqual(db.execute("select count(*) from events").fetchone()[0], 1)
        os.rename(os.path.join(TMP, ".codex-away"), os.path.join(TMP, ".codex"))
        with mock.patch.dict(c.ACCOUNTS, clear=True):  # taken out for a while, the same
            c.roll(db, {}, time.time())
        self.assertEqual(db.execute("select count(*) from events").fetchone()[0], 1)
        c.roll(db, {}, time.time())
        self.assertEqual(db.execute("select count(*) from events").fetchone()[0], 0)

    def fresh(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript(c.SCHEMA)
        return db

    def test_a_strange_line_costs_only_itself(self):
        for days in (1, 40):
            self.old(".codex/sessions/%d.jsonl" % days, days, str(days), 5)
            path = os.path.join(TMP, ".codex/sessions/%d.jsonl" % days)
            when, whole = os.path.getmtime(path), open(path).read().splitlines()
            limits = {"type": "event_msg", "timestamp": AT, "payload": {"type": "token_count", "rate_limits": {"secondary": {"used_percent": 5.0, "window_minutes": 10080, "resets_at": "2026-12-28T00:00:00Z"}}}}
            with open(path, "w") as file:
                file.write("\n".join([whole[0], json.dumps(limits), json.dumps({"type": "token_usage_record", "timestamp": AT, "payload": {"response_id": ["odd"], "usage": {"input_tokens": 1}}}), whole[1]]) + "\n")
            os.utime(path, (when, when))
        c.use(c.load_config())
        db = self.fresh()
        with contextlib.redirect_stderr(io.StringIO()) as said:
            c.scan(db, 30)
            self.assertTrue(c.older(db, 60))
        self.assertEqual(db.execute("select sum(output) from events").fetchone()[0], 10)
        self.assertEqual([said.getvalue().count("%d.jsonl" % days) for days in (1, 40)], [1, 1])
        with contextlib.redirect_stderr(io.StringIO()) as said:
            c.scan(db, 30)
        self.assertEqual(said.getvalue(), "")  # and it is not read again

    def test_an_account_without_logs_waits_and_does_not_hold_up_the_rest(self):
        self.old(".codex/sessions/1.jsonl", 40, "1", 5)
        self.log(".claude/projects/a/1.jsonl", time.time() - 40 * 86400)
        self.log(".claude-side/projects/a/1.jsonl", time.time() - 40 * 86400)
        c.use(c.load_config())
        os.rename(os.path.join(TMP, ".claude"), os.path.join(TMP, ".claude-gone"))                              # uninstalled
        os.rename(os.path.join(TMP, ".claude-side/projects"), os.path.join(TMP, ".claude-side/not-there-now"))  # on a disk that is not plugged in
        db = self.fresh()
        self.assertTrue(c.older(db, 60))
        self.assertEqual(db.execute("select account from history").fetchall(), [("codex",)])

    def test_a_second_account_with_the_same_answers_adds_nothing(self):
        for home in (".codex", ".codex-side"):
            self.old(home + "/sessions/1.jsonl", 40, "1", 5)
        self.old(".codex-side/sessions/2.jsonl", 41, "2", 7)
        c.use(c.load_config())
        db, both = self.fresh(), dict(c.ACCOUNTS)
        self.assertEqual(len(both), 2)
        c.ACCOUNTS.pop(sorted(both)[1])
        c.scan(db, 30)
        self.assertTrue(c.older(db, 60))
        c.roll(db, {}, time.time())
        c.ACCOUNTS.update(both)  # chosen after the first one was summed
        self.assertTrue(c.older(db, 60))
        c.roll(db, {}, time.time())
        self.assertEqual(db.execute("select sum(output) from sums").fetchone()[0], 12)

    def test_answers_an_older_version_brought_back_are_dropped_at_the_next_run(self):
        self.old(".codex/sessions/1.jsonl", 20, "1", 5)
        c.use(c.load_config())
        db, now = sqlite3.connect(":memory:"), time.time()
        self.addCleanup(db.close)
        db.executescript(c.SCHEMA)
        self.assertTrue(c.older(db, 60))
        c.roll(db, {}, now)
        db.execute("insert into events values('codex:1','codex',?,null,null,'1',1,0,0,0,5)", (int(now) - 20 * 86400,))
        c.roll(db, {}, now + 60)
        self.assertEqual(c.receipt(db, {}, "year", time.strftime("%Y-%m-%d", time.localtime(now - 20 * 86400)), now)["accounts"]["codex"]["written"], 5)

    def test_nothing_is_summed_while_prices_are_unknown(self):
        # Which price step a request falls under is written into the sum, for good.
        self.old(".codex/sessions/1.jsonl", 20, "1", 5)
        c.use(c.load_config())
        os.makedirs(c.DATA, exist_ok=True)
        left = []
        for prices in ({}, {"m": {"input_cost_per_token": 1}}):
            with mock.patch.multiple(c, load_prices=lambda: prices, all_limits=lambda old: {"codex": c.result([])}), mock.patch("running.now", return_value=[]):
                self.assertTrue(c.collect(30))
            with contextlib.closing(sqlite3.connect(os.path.join(c.DATA, "usage.db"))) as db:
                left.append(db.execute("select count(*) from events").fetchone()[0])
        self.assertEqual(left, [1, 0])

    def test_a_receipt_only_reads(self):
        os.makedirs(c.DATA, exist_ok=True)
        with contextlib.closing(sqlite3.connect(os.path.join(c.DATA, "usage.db"))) as db:
            db.executescript(c.SCHEMA)
        with mock.patch("urllib.request.urlopen", side_effect=AssertionError("asked the network")), contextlib.redirect_stdout(io.StringIO()):
            c.main(["receipt", "month", "2020-02-10"])
        self.assertNotIn("prices.json", os.listdir(c.DATA))

    def test_a_receipt_before_anything_was_counted_is_empty(self):
        with contextlib.redirect_stdout(io.StringIO()) as said:
            c.main(["receipt", "month", "2020-02-10"])
        got = json.loads(said.getvalue())
        self.assertEqual((got["accounts"], got["to"] - got["from"], os.path.exists(os.path.join(c.DATA, "usage.db"))), ({}, 29 * 86400, False))

    def test_a_finished_history_takes_little_room_and_can_be_asked_for(self):
        self.old(".codex/sessions/1.jsonl", 70, "1", 5)
        c.use(c.load_config())
        os.makedirs(c.DATA, exist_ok=True)
        path = os.path.join(c.DATA, "usage.db")
        with contextlib.closing(sqlite3.connect(path)) as db:
            db.executescript(c.SCHEMA)
            db.executemany("insert into events values(?,'codex',?,'gpt-x','/a/folder/with/a/long/name','a-session-with-a-long-name',1,1,1,1,1)",
                           [("a-key-as-long-as-real-ones-are-%d" % i, int(time.time()) - 60 * 86400 + i) for i in range(20000)])
            db.commit()
        before = os.path.getsize(path)
        with mock.patch.multiple(c, load_prices=lambda: {"m": {"input_cost_per_token": 1}}, all_limits=lambda old: {"codex": c.result([])}), mock.patch("running.now", return_value=[]):
            self.assertTrue(c.collect(30))
        self.assertLess(os.path.getsize(path), before / 7)  # what is left of each answer is 14 bytes
        history = c.read_last()["history"]
        self.assertFalse(history["reading"])
        self.assertAlmostEqual(history["size"], os.path.getsize(path), delta=before / 20)
        self.assertAlmostEqual(history["since"]["codex"], time.time() - 70 * 86400, delta=900)
        day, said = time.strftime("%Y-%m-%d", time.localtime(time.time() - 70 * 86400)), io.StringIO()
        with mock.patch.object(c, "load_prices", lambda: {}), contextlib.redirect_stdout(said):
            c.main(["receipt", "year", day])
        self.assertGreaterEqual(json.loads(said.getvalue())["accounts"]["codex"]["written"], 5)
        for wrong in (["receipt"], ["receipt", "month"], ["receipt", "decade", day], ["receipt", "day", "2026-13-01"], ["receipt", "day", "yesterday"], ["receipt", "day", "9999-12-31"]):
            with self.assertRaises(SystemExit) as stopped, contextlib.redirect_stdout(io.StringIO()):
                c.main(wrong)
            self.assertEqual(stopped.exception.code, 2, wrong)

    def test_the_price_list_keeps_only_what_is_used(self):
        os.makedirs(c.DATA, exist_ok=True)
        table = {"m": {"input_cost_per_token": 1, "output_cost_per_token": 2, "input_cost_per_token_above_200k_tokens": 3, "cache_read_input_token_cost": 4, "cache_creation_input_token_cost_above_1hr": 5, "supports_vision": True,
                       "source": "https://example.com", "max_tokens": 9}, "picture": {"output_cost_per_image": 1}}
        with mock.patch("urllib.request.urlopen", return_value=contextlib.closing(io.BytesIO(json.dumps(table).encode()))):
            self.assertEqual(c.load_prices(), {"m": {k: v for k, v in table["m"].items() if "cost" in k}})

    def test_two_runs_never_overlap_and_the_file_names_every_account(self):
        self.log(".codex/sessions/1.jsonl", time.time())
        c.use(c.load_config())
        quiet = mock.patch.multiple(c, load_prices=lambda: {}, all_limits=lambda old: {name: c.result([]) for name in c.ACCOUNTS})
        os.makedirs(c.DATA, exist_ok=True)
        with quiet, mock.patch("running.now", return_value=[]):
            with open(os.path.join(c.DATA, "collect.lock"), "w") as other:
                fcntl.flock(other, fcntl.LOCK_EX)
                self.assertFalse(c.collect(30))
                self.assertEqual(c.read_last(), {})
            self.assertTrue(c.collect(30))
        self.assertEqual({k: v for k, v in c.read_last()["accounts"]["codex"].items() if k in ("name", "label", "tool", "private")},
                         {"name": "Codex", "label": "Codex", "tool": "codex", "private": False})
        self.assertEqual(json.load(open(os.path.join(c.DATA, "progress.json"))), {"done": 1, "total": 1})


if __name__ == "__main__":
    unittest.main()
