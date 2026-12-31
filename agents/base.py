"""What every tool file shares."""
import os, shutil, time
from datetime import datetime

HOME = os.environ.get("AGENT_USAGE_USER_HOME") or os.path.expanduser("~")


def home(*parts):
    return os.path.join(HOME, *parts)


def account_path(value):
    return value if os.path.isabs(value) else home(value)


def installed(name):
    own = home(".local/bin", name)
    return own if os.path.isfile(own) else shutil.which(name) or own


def number(value):
    return value if isinstance(value, int) and not isinstance(value, bool) and value > 0 else 0


def seconds(stamp):
    try:
        return int(datetime.fromisoformat(stamp.replace("Z", "+00:00")).timestamp())
    except (AttributeError, ValueError):
        return None


def event(key, ts, model, cwd, session, uncached, cache_read, cache_write, cache_write_1h, output):
    return {"key": key, "ts": ts, "model": model, "folder": cwd or "", "session": session or "",
            "input": uncached, "cache_read": cache_read, "cache_write": cache_write,
            "cache_write_1h": cache_write_1h, "output": output}


def reading(window, resets_at, used_pct, read_at):
    """What a log said was left of a limit window. Kept beside the readings from asks."""
    return {"window": window, "resets_at": resets_at, "used_pct": used_pct, "read_at": read_at}


def window(name, used, resets_at, read_at, now=None):
    """A window whose reset time has passed is empty again, whatever was read before."""
    now = now or time.time()
    if used is None:
        return None
    expired = bool(resets_at) and resets_at <= now
    return {"window": name, "used_pct": 0 if expired else round(used, 1), "resets_at": None if expired else resets_at,
            "read_at": int(read_at)}


def result(windows, note=None):
    windows = [w for w in windows if w]
    return {"status": "ok" if windows else "unknown", "windows": windows, "note": note}


TURN = "asking for usage started a model turn, so it is not asked again today"
