"""Claude Code: logs under projects/, limits saved in its files or from /usage."""
import json, os, re, subprocess, tempfile, time
from datetime import datetime
from zoneinfo import ZoneInfo
from . import base
from .base import account_path, home, number, seconds

ID = "claude"
NAME = "Claude"
LABEL = "Claude Code"
HOME = ".claude"
MORE = (".claude-*", ".claude_*")
LOGS = "projects/**/*.jsonl"
WORDS = (b'"usage"',)


def read(line, state):
    message = line.get("message")
    if line.get("type") != "assistant" or not isinstance(message, dict):
        return []
    usage, model, ts = message.get("usage"), message.get("model"), seconds(line.get("timestamp"))
    if not isinstance(usage, dict) or not message.get("id") or not model or model == "<synthetic>" or ts is None:
        return []

    def one(key, model, u):
        split = u.get("cache_creation") or {}
        long = number(split.get("ephemeral_1h_input_tokens"))
        written = max(number(u.get("cache_creation_input_tokens")), long + number(split.get("ephemeral_5m_input_tokens")))
        return base.event(key, ts, model, line.get("cwd"), line.get("sessionId"), number(u.get("input_tokens")),
                          number(u.get("cache_read_input_tokens")), written - long, long, number(u.get("output_tokens")))
    # One message is logged once per content block, and copied into forked sessions: count its id once.
    found = [one("claude:" + message["id"], model, usage)]
    for i, step in enumerate(usage.get("iterations") or []):
        # Calls to an advisor model are missing from the message's own totals.
        if isinstance(step, dict) and "advisor" in str(step.get("type")) and step.get("model"):
            found.append(one("%s:%d" % ("claude:" + message["id"], i), step["model"], step))
    return found


def limits(account):
    folder, mode = account_path(account["home"]), account.get("limits", "auto")
    return (None if mode == "ask" else lambda: saved(folder), None if mode == "saved" else lambda: ask(folder))


USAGE_LINE = re.compile(r"Current (session|week \(all models\)): (\d+(?:\.\d+)?)% used(?:[^\n]*?resets ([^\n(]+?) *\(([^)\n]+)\))?")


def reset_time(text, zone, now):
    """"4:30pm", "Dec 28 at 4:30pm" or "Jan 1, 2027 at 1pm" in the named zone, as epoch seconds."""
    found = re.fullmatch(r"(?:([A-Z][a-z]{2}) (\d+)(?:, (\d{4}))? at )?(\d+)(?::(\d+))?(am|pm)", text.strip())
    if not found:
        return None
    month, day, year, hour, minute, half = found.groups()
    today = datetime.fromtimestamp(now, ZoneInfo(zone))
    when = today.replace(hour=int(hour) % 12 + (12 if half == "pm" else 0), minute=int(minute or 0), second=0, microsecond=0)
    if month:
        when = when.replace(month=time.strptime(month, "%b").tm_mon, day=int(day), year=int(year or today.year))
        if not year and when.timestamp() < now - 180 * 86400:
            when = when.replace(year=today.year + 1)
    elif when.timestamp() < now:
        return int(when.timestamp()) + 86400
    return int(when.timestamp())


def usage_windows(text, now):
    found = [base.window("5h" if name == "session" else "week", float(used),
                         reset_time(resets, zone, now) if resets else None, now, now)
             for name, used, resets, zone in USAGE_LINE.findall(text or "")]
    return base.result(found, None if found else "Claude Code answered /usage in a shape this collector does not know yet")


def ask(folder):
    """Claude Code answers /usage itself: no model turn and no cost. It keeps the sign-in to itself."""
    folder = account_path(folder)
    claude = base.installed("claude")
    if not os.path.isfile(claude):
        return base.result([], "Claude Code is not installed")
    env = {k: v for k, v in os.environ.items()
           if k not in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDECODE", "CLAUDE_CONFIG_DIR")}
    if os.path.normpath(folder) != os.path.normpath(home(".claude")):
        env["CLAUDE_CONFIG_DIR"] = folder
    with tempfile.TemporaryDirectory() as empty:
        out = subprocess.run([claude, "-p", "/usage", "--output-format", "json", "--no-session-persistence", "--strict-mcp-config"],
                             capture_output=True, text=True, timeout=45, stdin=subprocess.DEVNULL, cwd=empty, env=env).stdout
    reply = json.loads(out)
    if reply.get("num_turns") or reply.get("total_cost_usd"):
        return base.result([], base.TURN)
    return usage_windows(reply.get("result"), time.time())


def _from_cache(path):
    """Claude Code saves the last limits it saw. Asking its server often gets the account refused."""
    cache = json.load(open(path)).get("cachedUsageUtilization") or {}
    saved, read_at = cache.get("utilization") or {}, cache.get("fetchedAtMs", 0) / 1000
    return [base.window(label, (saved.get(key) or {}).get("utilization"), seconds((saved.get(key) or {}).get("resets_at")), read_at)
            for key, label in (("five_hour", "5h"), ("seven_day", "week"))]


def _cache_path(folder):
    return home(".claude.json") if os.path.normpath(folder) == os.path.normpath(home(".claude")) else os.path.join(folder, ".claude.json")


def saved(folder):
    folder = account_path(folder)
    options = []
    try:
        got = json.load(open(os.path.join(folder, "limits.json")))
        options.append([base.window(label, got[key]["utilization"] * 100, got[key].get("resetsAt"), got["at"])
                        for key, label in (("five_hour", "5h"), ("seven_day", "week")) if key in got])
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        pass
    try:
        options.append(_from_cache(_cache_path(folder)))
    except (OSError, ValueError, TypeError, AttributeError):
        pass
    options = [[w for w in o if w] for o in options]
    return base.result(max((o for o in options if o), key=lambda o: o[0]["read_at"], default=[]))
