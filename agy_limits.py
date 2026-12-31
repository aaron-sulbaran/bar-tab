"""Reads Antigravity's quota from `agy usage --json`.

Named agy_limits because Python's standard library has an `antigravity` module that opens a browser.
"""
from datetime import datetime, timezone
import json, math, os, subprocess, tempfile, time

TIMEOUT = 25
DROP_ENV = ("GEMINI_API_KEY", "GOOGLE_API_KEY", "AGY_ADC_AUTH")
WINDOW_NAMES = {"5h": "5h", "weekly": "week"}
UNKNOWN_SHAPE = "Antigravity answered in an unknown shape"


def _unknown(note):
    return {"status": "unknown", "windows": [], "note": note}


def _seconds(stamp):
    if not isinstance(stamp, str):
        return None
    try:
        parsed = datetime.fromisoformat(stamp[:-1] + "+00:00" if stamp.endswith(("Z", "z")) else stamp)
    except ValueError:
        return None
    return int((parsed if parsed.tzinfo is not None else parsed.replace(tzinfo=timezone.utc)).timestamp())


def windows(reply, now):
    if not isinstance(reply, dict) or reply.get("status") != "SUCCESS":
        return _unknown(UNKNOWN_SHAPE)
    command = reply.get("command")
    data = command.get("data") if isinstance(command, dict) else None
    groups = data.get("groups") if isinstance(data, dict) else None
    group = next((g for g in groups if isinstance(g, dict) and g.get("name") == "Gemini Models"), None) if isinstance(groups, list) else None
    buckets = group.get("buckets") if group is not None else None
    if not isinstance(buckets, list):
        return _unknown(UNKNOWN_SHAPE)
    found = {}
    for bucket in buckets:
        if not isinstance(bucket, dict):
            continue
        raw_window = bucket.get("window")
        name = WINDOW_NAMES.get(raw_window) if isinstance(raw_window, str) else None
        left = bucket.get("remaining_fraction")
        if not name or name in found or not isinstance(left, (int, float)) or isinstance(left, bool) or not math.isfinite(left):
            continue
        resets_at = _seconds(bucket.get("reset_time"))
        expired = resets_at is not None and resets_at <= now
        found[name] = {"window": name, "used_pct": 0 if expired else round((1 - left) * 100, 1),
                       "resets_at": None if expired else resets_at, "read_at": int(now)}
    ordered = [found[name] for name in ("5h", "week") if name in found]
    return {"status": "ok", "windows": ordered, "note": None} if ordered else _unknown(UNKNOWN_SHAPE)


def _run(agy_path, *args):
    env = {k: v for k, v in os.environ.items() if k not in DROP_ENV}
    env["AGY_CLI_DISABLE_AUTO_UPDATE"] = "true"
    with tempfile.TemporaryDirectory() as cwd:
        return subprocess.run([agy_path, *args], stdin=subprocess.DEVNULL, capture_output=True,
                              text=True, timeout=TIMEOUT, cwd=cwd, env=env)


def limits(agy_path, now=None):
    if not agy_path or not os.path.isfile(agy_path):
        return _unknown("not set up yet")
    if _run(agy_path, "login", "--status").returncode != 0:
        return _unknown("signed out of Antigravity")
    reply = json.loads(_run(agy_path, "usage", "--json").stdout)
    return windows(reply, time.time() if now is None else now)
