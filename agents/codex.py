"""Codex: logs under sessions/, limits from its own app server."""
import json, os, subprocess, tempfile, threading, time
from . import base
from .base import account_path, home, number, seconds

ID = "codex"
NAME = "Codex"
LABEL = "Codex"
HOME = ".codex"
MORE = (".codex-*",)
LOGS = ("sessions/**/*.jsonl", "archived_sessions/**/*.jsonl")
WORDS = (b'"session_meta"', b'"turn_context"', b'"token_usage_record"', b'"token_count"')


def read(line, state):
    kind, payload = line.get("type"), line.get("payload")
    if not isinstance(payload, dict):
        return []
    if kind == "session_meta":
        state.setdefault("session", payload.get("id"))
        state.setdefault("cwd", payload.get("cwd"))
    elif kind == "turn_context":
        state["model"], state["cwd"] = payload.get("model"), payload.get("cwd") or state.get("cwd")
    elif kind == "token_usage_record" and payload.get("response_id"):
        state["records"] = True
        return _event("codex:" + payload["response_id"], line, payload.get("usage"), state)
    elif kind == "event_msg" and payload.get("type") == "token_count":
        found = []
        if not state.get("records"):
            # Older logs have no per-request record. The running total tells repeats apart.
            info = payload.get("info") or {}
            total = (info.get("total_token_usage") or {}).get("total_tokens") if isinstance(info, dict) else None
            if total:
                found += _event("codex:%s:%s" % (state.get("session"), total), line, info.get("last_token_usage"), state)
        return found + _readings(payload, line)  # last, so that a reading nobody can store costs no answer
    return []


def _readings(payload, line):
    limits = payload.get("rate_limits")
    ts = seconds(line.get("timestamp"))
    if not isinstance(limits, dict) or limits.get("limit_id") not in (None, "codex") or ts is None:
        return []
    found = []
    for part in (limits.get("primary"), limits.get("secondary")):
        if isinstance(part, dict) and part.get("window_minutes") == 10080 and _is_number(part.get("resets_at")) and part["resets_at"] and _is_number(part.get("used_percent")):
            found.append(base.reading("week", part["resets_at"], part["used_percent"], ts))
    return found


def _is_number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _event(key, line, usage, state):
    ts = seconds(line.get("timestamp"))
    if not isinstance(usage, dict) or ts is None:
        return []
    total = number(usage.get("input_tokens"))
    read = min(total, number(usage.get("cached_input_tokens")))
    written = min(total - read, number(usage.get("cache_write_input_tokens")))
    output = number(usage.get("output_tokens"))
    if not total and not output:
        return []
    return [base.event(key, ts, state.get("model") or "unknown", state.get("cwd"), state.get("session"),
                       total - read - written, read, written, 0, output)]


def limits(account):
    folder = account_path(account["home"])
    return (None, lambda: ask(folder))


def windows(reply, now):
    found = []
    for part in (reply.get("primary"), reply.get("secondary")):
        if part:
            name = {300: "5h", 10080: "week"}.get(part.get("windowDurationMins"), "%s min" % part.get("windowDurationMins"))
            found.append(base.window(name, part.get("usedPercent"), part.get("resetsAt"), now, now))
    return base.result(found)


def ask(folder=None):
    """Asks Codex's own app server. This reads the account and starts no turn."""
    env = None
    if folder is not None:
        folder = account_path(folder)
        if os.path.normpath(folder) != os.path.normpath(home(".codex")):
            env = dict(os.environ, CODEX_HOME=folder)
    child = subprocess.Popen(["codex", "app-server"], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                             stderr=subprocess.DEVNULL, text=True, cwd=tempfile.gettempdir(), env=env)
    timer = threading.Timer(25, child.kill)
    timer.start()

    def send(message):
        child.stdin.write(json.dumps(message) + "\n")
        child.stdin.flush()
    try:
        send({"id": 1, "method": "initialize", "params": {"clientInfo": {"name": "agent-usage", "version": "0.1"}}})
        for raw in child.stdout:
            reply = json.loads(raw)
            if reply.get("id") == 1:
                send({"method": "initialized"})
                send({"id": 2, "method": "account/rateLimits/read"})
            elif reply.get("id") == 2:
                return windows((reply.get("result") or {}).get("rateLimits") or {}, time.time())
    finally:
        timer.cancel()
        child.kill()
        child.wait()
    return base.result([], "Codex gave no answer")
