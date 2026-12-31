"""The accuracy check, on made-up logs that hold what makes counting hard. No network, no accounts."""
import contextlib, io, json, os, sqlite3, sys, tempfile, time, unittest
TMP = os.environ.setdefault("BAR_TAB_TEST_HOME", tempfile.mkdtemp())  # the check starts processes, and they read this file again
os.environ["AGENT_USAGE_USER_HOME"], os.environ["AGENT_USAGE_DATA"] = TMP, os.path.join(TMP, "data")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path[:0] = [ROOT, os.path.join(ROOT, "accuracy")]
import check, collector as c

NOON = time.time() - time.time() % 86400 - 86400 + 43200 + time.timezone  # yesterday
AT = time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(NOON))


def write(path, *lines, end="\n"):
    path = os.path.join(TMP, path)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as file:
        file.write("\n".join(json.dumps(line) for line in lines) + end)


def claude(id, output, model="claude-x"):
    return {"type": "assistant", "timestamp": AT, "cwd": "/x", "sessionId": "s", "message": {"id": id, "model": model, "stop_reason": "end_turn", "usage": {
        "input_tokens": 3, "cache_read_input_tokens": 1000, "cache_creation_input_tokens": 50, "output_tokens": output,
        "cache_creation": {"ephemeral_5m_input_tokens": 20, "ephemeral_1h_input_tokens": 30}}}}


def codex(id, output):
    use = {"input_tokens": 500, "cached_input_tokens": 400, "cache_write_input_tokens": 0, "output_tokens": output, "reasoning_output_tokens": 1, "total_tokens": 500 + output}
    return {"timestamp": AT, "type": "token_usage_record", "payload": {"thread_id": "t", "session_id": "t", "response_id": id, "usage": use, "thread_token_usage": use}}


class Check(unittest.TestCase):
    def setUp(self):
        # An answer over several lines, copied into another session, a made-up answer, and a line that is still being written.
        write(".claude/projects/a/1.jsonl", claude("m1", 5), claude("m1", 90), claude("m2", 7), claude("m3", 99, "<synthetic>"))
        write(".claude/projects/a/2.jsonl", claude("m1", 90), claude("m4", 11), end='\n{"type":"assistant","usage"')
        write(".codex/sessions/1.jsonl", {"timestamp": AT, "type": "session_meta", "payload": {"id": "t", "cwd": "/x"}},
              {"timestamp": AT, "type": "turn_context", "payload": {"model": "gpt-x", "cwd": "/x"}}, codex("r1", 20), codex("r1", 20), codex("r2", 30))
        c.use({"accounts": [{"id": "claude", "tool": "claude", "home": ".claude", "name": "Secret name", "label": "Secret label"}, {"id": "codex", "tool": "codex", "home": ".codex", "name": "Codex", "label": "Codex"}]})

    def run_check(self, *args):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = check.main(list(args))
        return code, out.getvalue()

    def test_both_counters_agree_and_no_name_is_printed(self):
        code, said = self.run_check("--fresh", "--days", "2")
        self.assertEqual(code, 0, said)
        self.assertIn("Claude Code 1", said)
        self.assertIn("108 written", said)  # 90 + 7 + 11, each answer once
        self.assertIn("50 written", said)
        self.assertNotIn("Secret", said)

    def test_a_wrong_count_is_found(self):
        os.makedirs(c.DATA, exist_ok=True)
        db = sqlite3.connect(os.path.join(c.DATA, "usage.db"))
        self.addCleanup(db.close)
        db.executescript(c.SCHEMA)
        c.scan(db, 3)
        self.assertEqual(self.run_check("--days", "2")[0], 0)
        db.executemany("insert into history values(?,0)", [("claude",), ("codex",)])
        c.roll(db, {}, time.time() + 20 * 86400)  # old answers become sums, and the check still agrees
        self.assertEqual(self.run_check("--days", "2")[0], 0)
        db.execute("update sums set output=output+40 where account=(select id from names where text='codex')")
        db.commit()
        code, said = self.run_check("--days", "2")
        self.assertEqual(code, 1)
        self.assertIn("gpt-x", said)

    def test_a_line_nobody_can_read_is_reported_without_a_path(self):
        write(".claude/projects/a/3.jsonl", dict(claude("m9", 1), timestamp=5))
        self.addCleanup(os.remove, os.path.join(TMP, ".claude/projects/a/3.jsonl"))
        code, said = self.run_check("--fresh", "--days", "2")
        self.assertEqual(code, 1)
        self.assertIn("Claude Code 1  could not be counted: TypeError", said)
        self.assertNotIn(TMP, said)


if __name__ == "__main__":
    unittest.main()
