"""Made-up replies and a fake agy. No network, no accounts."""
import json, os, stat, sys, tempfile, unittest
from unittest import mock
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from agents import gemini as a

WEEK, FIVE = 1799031924, 1798445124  # 2027-01-04T03:05:24Z and 2026-12-28T08:05:24Z
NOW = 1798400000


def reply(status="SUCCESS", group="Gemini Models", week=0.75, five=1):
    return {"status": status, "command": {"name": "usage", "data": {"groups": [{"name": group, "buckets": [
        {"id": "gemini-weekly", "window": "weekly", "remaining_fraction": week, "reset_time": "2027-01-04T03:05:24Z"},
        {"id": "gemini-5h", "window": "5h", "remaining_fraction": five, "reset_time": "2026-12-28T08:05:24Z"}]}]}}}


class Windows(unittest.TestCase):
    def test_five_hours_comes_first_and_used_is_what_is_gone(self):
        got = a.windows(reply(), NOW)
        self.assertEqual(got, {"status": "ok", "note": None, "windows": [
            {"window": "5h", "used_pct": 0, "resets_at": FIVE, "read_at": NOW},
            {"window": "week", "used_pct": 25, "resets_at": WEEK, "read_at": NOW}]})

    def test_a_window_past_its_reset_is_empty(self):
        got = a.windows(reply(five=0.1), FIVE + 1)["windows"][0]
        self.assertEqual((got["used_pct"], got["resets_at"]), (0, None))

    def test_anything_else_is_unknown_and_says_so(self):
        for bad in ({}, reply(status="ERROR"), reply(group="Other Models"), reply(week=None, five="1")):
            got = a.windows(bad, NOW)
            self.assertEqual((got["status"], got["windows"]), ("unknown", []))
            self.assertTrue(got["note"])


FAKE = """#!%s
import json, os, sys
with open(%r, "a") as log:
    log.write(json.dumps({"args": sys.argv[1:], "cwd": os.getcwd(), "files": os.listdir("."),
                          "env": {k: os.environ.get(k) for k in
                                  ("AGY_CLI_DISABLE_AUTO_UPDATE", "GEMINI_API_KEY", "GOOGLE_API_KEY", "AGY_ADC_AUTH")}}) + "\\n")
if sys.argv[1:] == ["login", "--status"]:
    sys.exit(%d)
print(%r)
"""


class Asking(unittest.TestCase):
    def fake(self, signed_in=True):
        folder = tempfile.mkdtemp()
        path, self.log = os.path.join(folder, "agy"), os.path.join(folder, "calls")
        with open(path, "w") as out:
            out.write(FAKE % (sys.executable, self.log, 0 if signed_in else 1, json.dumps(reply())))
        os.chmod(path, stat.S_IRWXU)
        return path

    def calls(self):
        with open(self.log) as log:
            return [json.loads(line) for line in log]

    def test_not_installed(self):
        got = a.quota(os.path.join(tempfile.mkdtemp(), "agy"), NOW)
        self.assertEqual((got["status"], got["note"]), ("unknown", "not set up yet"))

    def test_signed_out_is_never_asked_for_usage(self):
        got = a.quota(self.fake(signed_in=False), NOW)
        self.assertEqual((got["status"], got["note"]), ("unknown", "signed out of Antigravity"))
        self.assertEqual([c["args"] for c in self.calls()], [["login", "--status"]])

    def test_signed_in_reads_the_windows_and_cannot_be_billed_or_see_files(self):
        with mock.patch.dict(os.environ, {"GEMINI_API_KEY": "x", "GOOGLE_API_KEY": "x", "AGY_ADC_AUTH": "1"}):
            got = a.quota(self.fake(), NOW)
        self.assertEqual([w["used_pct"] for w in got["windows"]], [0, 25])
        calls = self.calls()
        self.assertEqual([c["args"] for c in calls], [["login", "--status"], ["usage", "--json"]])
        for call in calls:
            self.assertEqual(call["env"], {"AGY_CLI_DISABLE_AUTO_UPDATE": "true", "GEMINI_API_KEY": None,
                                           "GOOGLE_API_KEY": None, "AGY_ADC_AUTH": None})
            self.assertEqual(call["files"], [])
            self.assertFalse(os.path.exists(call["cwd"]), "the folder agy ran in should be gone")


if __name__ == "__main__":
    unittest.main()
