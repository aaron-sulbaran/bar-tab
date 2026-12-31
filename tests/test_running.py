"""Made-up status files and process lists only. No real processes are listed, no accounts."""
import builtins, contextlib, io, json, os, shutil, subprocess, sys, tempfile, unittest
from unittest import mock
TMP = tempfile.mkdtemp()
os.environ["AGENT_USAGE_USER_HOME"], os.environ["AGENT_USAGE_DATA"] = TMP, os.path.join(TMP, "data")
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import collector as c
with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "accounts.json")) as file:
    SETUP = json.load(file)
c.use(SETUP)
import running as r

NOW = 1_800_000_000
HERE, DEAD = os.getpid(), 99_999_999
SITE = c.home("Personal Projects", "site")


def ms(ago):
    return (NOW - ago) * 1000


def put(path, value):
    path = c.home(path)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as f:
        f.write(value if isinstance(value, str) else json.dumps(value))


def session(number, home=".claude", **fields):
    put("%s/sessions/%d.json" % (home, number),
        dict({"pid": HERE, "sessionId": "s%d" % number, "cwd": SITE, "name": "n%d" % number, "status": "busy"}, **fields))


def fake(ps="", folders=None):
    def run(command):
        if command[0] == "ps":
            return ps
        pid = int(command[command.index("-p") + 1])
        return "p%d\nfcwd\nn%s\n" % (pid, folders[pid])
    return run


def read(**kwargs):
    return r.now(run=kwargs.pop("run", fake()), clock=lambda: NOW)


class Running(unittest.TestCase):
    def setUp(self):
        for folder in (".claude", ".claude-side", "Library"):
            shutil.rmtree(c.home(folder), ignore_errors=True)

    def test_busy_counts_from_the_prompt_and_idle_from_the_status_change(self):
        session(1, promptedAt=ms(600), statusUpdatedAt=ms(60), startedAt=ms(900))
        session(2, statusUpdatedAt=str(ms(500)), startedAt=ms(900))
        session(3, startedAt=ms(700))
        session(4, status="idle", promptedAt=ms(800), statusUpdatedAt=ms(30))
        session(5, ".claude-side", status="idle", startedAt=ms(40), pid=str(HERE))
        session(6)
        got = {s["id"]: (s["account"], s["state"], s["since"]) for s in read()}
        self.assertEqual(got, {"s1": ("claude-ultra", "working", NOW - 600), "s2": ("claude-ultra", "working", NOW - 500),
                               "s3": ("claude-ultra", "working", NOW - 700), "s4": ("claude-ultra", "waiting", NOW - 30),
                               "s5": ("claude-pro", "waiting", NOW - 40), "s6": ("claude-ultra", "working", None)})

    def test_working_longest_first_then_waiting_newest_first(self):
        session(1, status="idle", statusUpdatedAt=ms(500))
        session(2, promptedAt=ms(10))
        session(3, status="idle", statusUpdatedAt=ms(5))
        session(4, promptedAt=ms(900))
        session(5)
        self.assertEqual([s["id"] for s in read()], ["s4", "s2", "s5", "s3", "s1"])

    def test_dead_processes_are_ignored(self):
        session(1, pid=DEAD)
        session(2, pid=0)
        self.assertEqual(read(), [])

    def test_a_process_of_another_user_is_alive(self):
        with mock.patch("os.kill", side_effect=PermissionError):
            self.assertTrue(r.alive(1))

    def test_key_files_are_never_opened(self):
        session(1)
        for name in ("1.key", "%d.key" % HERE, "notes.json"):
            put(".claude/sessions/" + name, {"pid": HERE, "sessionId": "secret"})
        opened, real = [], builtins.open
        with mock.patch("builtins.open", side_effect=lambda path, *a, **k: opened.append(str(path)) or real(path, *a, **k)):
            self.assertEqual([s["id"] for s in read()], ["s1"])
        self.assertEqual([os.path.basename(p) for p in opened if "sessions" in p], ["1.json"])

    def test_derived_and_empty_names_become_the_project(self):
        session(1, name="quiet-otter", nameSource="derived")
        session(2, name="")
        session(3, name="Fix login", nameSource="user")
        self.assertEqual({s["id"]: (s["name"], s["project"]) for s in read()},
                         {"s1": ("site", "site"), "s2": ("site", "site"), "s3": ("Fix login", "site")})

    def test_model_and_app_session_come_from_the_app_and_may_be_missing(self):
        app = "Library/Application Support/Claude/claude-code-sessions/a/b/"
        put(app + "local_ab-12.json", {"model": "claude-x", "title": "ignored"})
        put(app + "sneaky.json", {"model": "wrong"})
        session(1, hostSessionId="local_ab-12")
        session(2, hostSessionId="local_ff")
        session(3, hostSessionId="sneaky")
        session(4)
        session(5, hostSessionId=7)
        session(6, hostSessionId="local_ab/../x")
        self.assertEqual({s["id"]: (s["model"], s["app_session"]) for s in read()},
                         {"s1": ("claude-x", "local_ab-12"), "s2": (None, "local_ff"), "s3": (None, None),
                          "s4": (None, None), "s5": (None, None), "s6": (None, None)})

    def test_any_set_of_accounts_is_read_and_a_private_one_gives_no_link(self):
        self.addCleanup(c.use, SETUP)
        c.use({"accounts": [dict(SETUP["accounts"][0], id="one"), dict(SETUP["accounts"][2], id="two", home=".claude-side"), dict(SETUP["accounts"][4], id="blue")]})
        session(1, hostSessionId="local_ab")
        session(2, home=".claude-side", hostSessionId="local_cd")
        got = read(run=fake("10 1 00:05 muse exec\n11 1 00:05 codex exec", {10: SITE, 11: SITE}))
        self.assertEqual({s["id"]: (s["account"], s["app_session"]) for s in got},
                         {"s1": ("one", "local_ab"), "s2": ("two", None), "10": ("blue", None)})  # codex is not one of the accounts

    def test_a_job_in_a_temporary_folder_is_named_after_it(self):
        self.assertEqual(r.entry("muse", None, "/private/tmp/review", None, True, 1, "1")["name"], "review")

    def test_elapsed_time_formats(self):
        for text, total in (("00:07", 7), ("12:05", 725), ("01:02:03", 3723), ("2-03:04:05", 183845)):
            self.assertEqual(r.elapsed(text), total)

    def test_muse_and_codex_runs_keep_nothing_of_the_command_line(self):
        ps = "\n".join((
            "  10   1    05:00 /opt/bin/muse exec SECRET prompt",
            "  11  10    04:59 /opt/bin/muse exec SECRET prompt",
            "  20   1 01:00:00 codex exec --full-auto SECRET",
            "  21   1    00:10 codex app-server",
            "  22   1    00:10 /bin/zsh -c codex exec",
            "  23   1    00:10 muse usage --json",
            "  24  20    00:20 muse exec",
            "garbage"))
        got = read(run=fake(ps, {10: "/x/alpha", 20: SITE, 24: "/x/beta"}))
        self.assertEqual([(s["account"], s["id"], s["name"], s["since"], s["state"]) for s in got],
                         [("codex", "20", "site", NOW - 3600, "working"), ("muse", "10", "alpha", NOW - 300, "working"),
                          ("muse", "24", "beta", NOW - 20, "working")])
        self.assertEqual({s["app_session"] for s in got}, {None})
        self.assertNotIn("SECRET", json.dumps(got))

    def test_an_unreadable_folder_does_not_hide_the_run(self):
        def run(command):
            if command[0] == "ps":
                return "10 1 00:05 muse exec"
            raise OSError("no lsof")
        with contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual([(s["name"], s["project"]) for s in read(run=run)], [("Unknown", "Unknown")])

    def test_one_broken_file_or_source_does_not_hide_the_others(self):
        session(1)
        put(".claude/sessions/2.json", "{half")
        put(".claude/sessions/3.json", "[1]")

        def run(command):
            raise RuntimeError("SECRET")
        errors = io.StringIO()
        with contextlib.redirect_stderr(errors):
            self.assertEqual([s["id"] for s in read(run=run)], ["s1"])
        self.assertEqual(errors.getvalue().splitlines(), ["running: Muse and Codex skipped: RuntimeError"])

    def test_a_running_agy_job_shows_as_working(self):
        folder = os.path.join(TMP, ".cache/agy-worker/running")
        os.makedirs(folder, exist_ok=True)
        path = os.path.join(folder, "%d.json" % os.getpid())
        with open(path, "w") as out:
            json.dump({"pid": os.getpid(), "name": "reading sweep", "cwd": "/x/site", "model": "m", "startedAt": 5000}, out)
        try:
            got = r.agy_jobs()
        finally:
            os.remove(path)
        self.assertEqual([(s["account"], s["name"], s["state"], s["since"]) for s in got],
                         [("antigravity", "reading sweep", "working", 5)])


class Wiring(unittest.TestCase):
    SESSIONS = [{"account": "claude-pro", "name": "review", "project": "site", "model": "m", "state": "working", "since": NOW - 3900, "id": "1"},
                {"account": "codex", "name": "site", "project": "site", "model": None, "state": "working", "since": NOW - 720, "id": "2"},
                {"account": "claude-ultra", "name": "parked", "project": "site", "model": None, "state": "waiting", "since": NOW, "id": "3"}]

    def printed(self, call):
        out = io.StringIO()
        with contextlib.redirect_stdout(out), mock.patch("time.time", return_value=NOW):
            call()
        return out.getvalue()

    def test_show_puts_running_before_the_accounts(self):
        got = self.printed(lambda: c.show({"generated_at": NOW, "running": self.SESSIONS, "accounts": {}}))
        lines = got.splitlines()
        self.assertEqual(lines[2], "Running now")
        self.assertEqual(lines[3].split(), ["review", "Claude", "Pro", "m", "1h", "05m"])
        self.assertEqual(lines[4].split(), ["site", "Codex", "-", "12m"])
        self.assertEqual(lines[5].strip(), "1 waiting")
        self.assertNotIn("parked", got)

    def test_run_as_a_program_it_knows_the_chosen_accounts(self):
        # Started this way the collector is called __main__, and running.py must not get a second, empty copy of it.
        session(1)
        os.makedirs(c.DATA, exist_ok=True)
        with open(c.CONFIG, "w") as out:
            json.dump(SETUP, out)
        self.addCleanup(os.remove, c.CONFIG)
        got = subprocess.run([sys.executable, c.__file__, "running"], capture_output=True, text=True, check=True).stdout
        self.assertEqual([(s["id"], s["account"]) for s in json.loads(got) if s["id"] == "s1"], [("s1", "claude-ultra")])

    def test_running_command_prints_only_the_list(self):
        with mock.patch.object(r, "now", return_value=self.SESSIONS):
            self.assertEqual(json.loads(self.printed(lambda: c.main(["running"]))), self.SESSIONS)

    def test_collect_saves_the_list(self):
        limits = {account: c.result([]) for account in c.ACCOUNTS}
        with mock.patch.object(r, "now", return_value=self.SESSIONS), mock.patch.object(c, "scan"), \
                mock.patch.object(c, "load_prices", return_value={}), mock.patch.object(c, "all_limits", return_value=limits):
            c.collect(1)
        self.assertEqual(c.read_last()["running"], self.SESSIONS)


if __name__ == "__main__":
    unittest.main()
