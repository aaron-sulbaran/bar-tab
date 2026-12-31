"""Muse Code: logs under sessions/, limits from `muse usage --json`."""
import json, os, subprocess, tempfile, time
from . import base
from .base import number

ID = "muse"
NAME = "Muse"
LABEL = "Muse Code"
HOME = ".local/share/muse"
MORE = ()
LOGS = "sessions/**/session.jsonl"
WORDS = (b'_completed"', b'"cwd"')
ONE = True  # asking has no account choice, so only the first account is asked


def read(line, state):
    payload = line.get("payload")
    if not isinstance(payload, dict):
        return []
    if not state.get("cwd"):
        record = payload.get("record")
        for part in (payload, record if isinstance(record, dict) else {}):
            if isinstance(part.get("cwd"), str):
                state["cwd"] = part["cwd"]
    inner = payload.get("event")
    if not isinstance(inner, dict) or inner.get("kind") not in ("model_completed", "automated_review_completed"):
        return []
    usage, model, at = inner.get("usage"), inner.get("model"), line.get("recorded_at")
    if not isinstance(usage, dict) or not isinstance(at, int):
        return []
    model = model.get("model_id") if isinstance(model, dict) else model
    total = number(usage.get("input_tokens"))
    cached = next((usage[k] for k in ("cache_read_tokens", "cached_input_tokens", "cached_tokens") if usage.get(k) is not None), 0)
    read = min(total, number(cached))
    written = min(total - read, number(usage.get("cache_write_tokens")))
    key = "muse:" + str(payload.get("source_run_record_id") or line.get("id"))
    return [base.event(key, at // 1_000_000, model or "unknown", state.get("cwd"), (line.get("stream") or {}).get("id"),
                       total - read - written, read, written, 0, number(usage.get("output_tokens")))]


def limits(account):
    return (None, lambda: ask())


def windows(reply, now):
    allowance = reply.get("allowance")
    if not allowance:
        return base.result([], reply.get("hint") or "Muse sent no numbers")
    found = []
    for key, name in (("window", "5h"), ("weekly", "week")):
        part = allowance.get(key) or {}
        resets = part.get("resetsAtMs")
        found.append(base.window(name, part.get("usedPercent"), resets / 1000 if resets else None, now, now))
    return base.result(found, None if any(found) else "Muse answered in a shape this collector does not know yet")


def ask():
    out = subprocess.run(["muse", "usage", "--json"], capture_output=True, text=True, timeout=25, stdin=subprocess.DEVNULL,
                         env=dict(os.environ, MUSE_NO_AUTO_UPDATE="1"), cwd=tempfile.gettempdir()).stdout
    return windows(json.loads(out), time.time())
