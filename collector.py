#!/usr/bin/env python3
"""Collects usage from every AI agent account on this Mac into one file.

  collector.py collect [--days N]   read what is new, write usage.json
  collector.py show                 print the last result as a table
  collector.py limits               refresh only the limits, print them as JSON
  collector.py running              print what is working or waiting right now, as JSON
  collector.py find [--folder PATH] print the accounts found on this Mac, as JSON
  collector.py accounts             read a JSON list of accounts from stdin and save it

It never reads saved logins and never starts a model turn. History comes from the logs the
tools already write; limits come from the tools' own commands or files. Reading rules for the
logs follow T3 Code (pingdotgg/t3code, MIT) and CodexBar (steipete/CodexBar, MIT).
"""
import fcntl, fnmatch, functools, glob, json, os, re, shutil, sqlite3, subprocess, sys, tempfile, threading, time, urllib.request
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
import agy_limits

HOME = os.environ.get("AGENT_USAGE_USER_HOME") or os.path.expanduser("~")
DATA = os.environ.get("AGENT_USAGE_DATA") or os.path.join(HOME, ".local/share/agent-usage")
CONFIG = os.path.join(DATA, "accounts.json")
PLACES = os.path.join(DATA, "places.json")
PRICES_URL = "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json"
ACCOUNTS = {}
LIMITS = {}
ALIASES = {}
MARKERS = {}
BUILTIN_CONTAINERS = ("Desktop", "Documents", "Developer", "Projects", "projects", "Code", "code", "src", "dev",
                      "repos", "Repos", "GitHub", "github", "workspace")
CONTAINERS = list(BUILTIN_CONTAINERS)
TOOLS = ("claude", "codex", "muse", "antigravity")
DEFAULT_HOMES = {"claude": ".claude", "codex": ".codex", "muse": ".local/share/muse", "antigravity": ".cache/agy-worker"}
BASE_NAMES = {"claude": "Claude", "codex": "Codex", "muse": "Muse", "antigravity": "Gemini"}
SCHEMA = """
create table if not exists files(path text primary key, size integer, mtime real, offset integer, state text);
create table if not exists events(
  key text primary key, account text, ts integer, model text, folder text, session text,
  input integer, cache_read integer, cache_write integer, cache_write_1h integer, output integer);
create index if not exists events_ts on events(ts);
"""


def home(*parts):
    return os.path.join(HOME, *parts)


def number(value):
    return value if isinstance(value, int) and not isinstance(value, bool) and value > 0 else 0


def seconds(stamp):
    try:
        return int(datetime.fromisoformat(stamp.replace("Z", "+00:00")).timestamp())
    except (AttributeError, ValueError):
        return None


def account_path(value):
    return value if os.path.isabs(value) else home(value)


def relative_home(path):
    try:
        rel = os.path.relpath(path, HOME)
    except (ValueError, TypeError):
        return path
    return path if rel == ".." or rel.startswith(".." + os.sep) else rel


def alias_of(name):
    return ALIASES.get(name.lower(), ALIASES.get(name, name))


@functools.lru_cache(maxsize=None)
def project_name(cwd):
    """The project a folder belongs to. Worked out when reporting, so a new alias needs no new read of the logs."""
    if not cwd or not isinstance(cwd, str):
        return "Unknown"
    rel = os.path.relpath(cwd, HOME)
    for marker, name in MARKERS.items():
        if marker and (marker in cwd or marker in "/" + rel):
            return name
    parts = rel.split(os.sep)
    if parts == ["."]:
        return "Home"
    if parts[0] == ".." or parts[0].startswith("."):
        return "Temporary and system"
    if parts[0] in CONTAINERS:
        if len(parts) == 1:
            return alias_of(parts[0])
        if parts[1] == ".worktrees" and len(parts) > 2:
            return worktree_owner(home(*parts[:3])) or "Worktree: " + parts[2]
        return alias_of(parts[1])
    return alias_of(parts[0])


def worktree_owner(folder):
    """A git worktree names its repo in a one-line .git file."""
    try:
        target = open(os.path.join(folder, ".git")).read().split("gitdir:", 1)[1].strip()
    except (OSError, IndexError):
        return None
    return None if target.startswith(folder + os.sep) else project_name(target)


# ---- log readers: each takes one parsed line plus a small per-file state, and returns events ----

def event(key, ts, model, cwd, session, uncached, cache_read, cache_write, cache_write_1h, output):
    return {"key": key, "ts": ts, "model": model, "folder": cwd or "", "session": session or "",
            "input": uncached, "cache_read": cache_read, "cache_write": cache_write,
            "cache_write_1h": cache_write_1h, "output": output}


def read_claude(line, state):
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
        return event(key, ts, model, line.get("cwd"), line.get("sessionId"), number(u.get("input_tokens")),
                     number(u.get("cache_read_input_tokens")), written - long, long, number(u.get("output_tokens")))
    # One message is logged once per content block, and copied into forked sessions: count its id once.
    base = "claude:" + message["id"]
    found = [one(base, model, usage)]
    for i, step in enumerate(usage.get("iterations") or []):
        # Calls to an advisor model are missing from the message's own totals.
        if isinstance(step, dict) and "advisor" in str(step.get("type")) and step.get("model"):
            found.append(one("%s:%d" % (base, i), step["model"], step))
    return found


def read_codex(line, state):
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
        return codex_event("codex:" + payload["response_id"], line, payload.get("usage"), state)
    elif kind == "event_msg" and payload.get("type") == "token_count" and not state.get("records"):
        # Older logs have no per-request record. The running total tells repeats apart.
        info = payload.get("info") or {}
        total = (info.get("total_token_usage") or {}).get("total_tokens")
        if total:
            return codex_event("codex:%s:%s" % (state.get("session"), total), line, info.get("last_token_usage"), state)
    return []


def codex_event(key, line, usage, state):
    ts = seconds(line.get("timestamp"))
    if not isinstance(usage, dict) or ts is None:
        return []
    total = number(usage.get("input_tokens"))
    read = min(total, number(usage.get("cached_input_tokens")))
    written = min(total - read, number(usage.get("cache_write_input_tokens")))
    output = number(usage.get("output_tokens"))
    if not total and not output:
        return []
    return [event(key, ts, state.get("model") or "unknown", state.get("cwd"), state.get("session"),
                  total - read - written, read, written, 0, output)]


def read_muse(line, state):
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
    return [event(key, at // 1_000_000, model or "unknown", state.get("cwd"), (line.get("stream") or {}).get("id"),
                  total - read - written, read, written, 0, number(usage.get("output_tokens")))]


def read_agy(line, state):
    """One line per job the agy worker ran. Output already counts thinking; cached reads are not part of input."""
    job, ts = line.get("job"), seconds(line.get("at"))
    uncached, cached = number(line.get("input_tokens")), number(line.get("cache_read_tokens"))
    output = number(line.get("output_tokens"))
    if not job or ts is None or not (uncached or output):
        return []
    return [event("agy:%s" % job, ts, line.get("model") or "Antigravity default", line.get("repo"),
                  line.get("conversation") or job, uncached, cached, 0, 0, output)]


READERS = {
    # account tool: (log pattern under its home, words a useful line must contain, reader)
    "claude": ("projects/**/*.jsonl", (b'"usage"',), read_claude),
    "codex": ("sessions/**/*.jsonl", (b'"session_meta"', b'"turn_context"', b'"token_usage_record"', b'"token_count"'), read_codex),
    "muse": ("sessions/**/session.jsonl", (b'_completed"', b'"cwd"'), read_muse),
    "antigravity": ("ledger.jsonl", (b'"total_tokens"',), read_agy),
}


# ---- accounts: accounts.json, finding agents, and putting a choice to work ----

def log_files(base, tool):
    """Log files of one tool under a folder. Symlinked folders inside are not followed."""
    top, _, name = READERS[tool][0].rpartition("/**/")
    if not top:
        return [path for path in [os.path.join(base, name)] if os.path.isfile(path)]
    return [os.path.join(root, file) for root, _, files in os.walk(os.path.join(base, top)) for file in files if fnmatch.fnmatch(file, name)]


def log_info(base, tool):
    files, last = log_files(base, tool), 0
    for path in files:
        try:
            last = max(last, int(os.path.getmtime(path)))
        except OSError:
            continue
    return len(files), last


def _found_account(tool, folder):
    """What a folder with logs is called: .claude-side is Claude Side. Only a guess, the person can change it."""
    plain = os.path.basename(os.path.normpath(folder)).lstrip(".")
    known = re.fullmatch("(?:%s)(?:[-_](.*))?" % {"antigravity": "antigravity|agy"}.get(tool, tool), plain, re.S)
    rest = (known.group(1) or "") if known else plain
    if folder == home(DEFAULT_HOMES[tool]) or plain == "agy-worker":
        rest = ""
    words = [w for w in re.split(r"[-_\s]+", rest) if w]
    human, base = " ".join(w[0].upper() + w[1:] for w in words), BASE_NAMES[tool]
    label = base + " " + human if human else {"claude": "Claude Code", "muse": "Muse Code"}.get(tool, base)
    private = bool({w.lower() for w in words} & {"work", "corp", "company", "office", "client", "job"})
    logs, last = log_info(folder, tool)
    return {"id": re.sub(r"[^a-z0-9]+", "-", (tool + "-" + rest).lower()).strip("-")[:36].rstrip("-"),
            "name": (human or base)[:14].rstrip(), "label": label[:24].rstrip(), "tool": tool, "home": relative_home(folder),
            "private": private, "links": tool == "claude" and not private, "limits": "auto", "logs": logs, "last": last, "chosen": False}


def _clean_accounts(accounts, there=None):
    """Normalized accounts, or a ValueError with a short plain reason. With `there`, a folder that is not in it has to exist."""
    if not isinstance(accounts, list) or not accounts:
        raise ValueError("accounts must be a non-empty list")
    cleaned, ids = [], set()
    for account in accounts:
        if not isinstance(account, dict):
            raise ValueError("each account must be an object")
        ident = account.get("id")
        if not isinstance(ident, str) or not re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", ident) or len(ident) > 40:
            raise ValueError("an account id is missing or not valid")
        if ident in ids:
            raise ValueError("two accounts have the same id")
        ids.add(ident)
        name, label = account.get("name"), account.get("label")
        if not isinstance(name, str) or not name.strip() or len(name.strip()) > 14:
            raise ValueError("an account name is missing or too long")
        if not isinstance(label, str) or not label.strip() or len(label.strip()) > 24:
            raise ValueError("an account label is missing or too long")
        tool = account.get("tool")
        if tool not in TOOLS:
            raise ValueError("an account tool is not known")
        folder = account.get("home")
        if not isinstance(folder, str) or not folder.strip():
            raise ValueError("an account home is missing")
        if there is not None and folder not in there and not os.path.isdir(account_path(folder)):
            raise ValueError("the folder of %s is gone" % label.strip())
        private, limits = account.get("private", False), account.get("limits", "auto")
        if not isinstance(private, bool):
            raise ValueError("private must be true or false")
        links = account.get("links", tool == "claude" and not private)
        if not isinstance(links, bool):
            raise ValueError("links must be true or false")
        if limits not in ("saved", "ask", "auto"):
            raise ValueError("limits must be saved, ask or auto")
        cleaned.append({"id": ident, "name": name.strip(), "label": label.strip(), "tool": tool, "home": folder,
                          "private": private, "links": links and not private, "limits": limits})
    return cleaned


def _read_config_file(path=None):
    try:
        with open(path or CONFIG) as file:
            value = json.load(file)
    except (OSError, ValueError):
        return None
    return value if isinstance(value, dict) else None


def _saved_accounts():
    """The chosen accounts, or none when there is no usable accounts.json."""
    try:
        return _clean_accounts((_read_config_file() or {}).get("accounts"))
    except ValueError:
        return []


def _place(account):
    return account["tool"] + ":" + os.path.normpath(account_path(account["home"]))


def _known():
    """Which id every folder ever had, and whether it was private. One that is chosen again finds its history under it."""
    return dict(_read_config_file(PLACES) or {}, **{_place(a): {"id": a["id"], "private": a["private"]} for a in _saved_accounts()})


def remember():
    known = _known()
    if known and known != _read_config_file(PLACES):
        write_json(PLACES, known)


def _around():
    """The usual places on this Mac, those of the tools themselves first."""
    try:
        entries = sorted(os.listdir(HOME))
    except OSError:
        entries = []
    return ([("claude", ".claude")] + [("claude", e) for e in entries if e.startswith((".claude-", ".claude_"))]
            + [("codex", ".codex")] + [("codex", e) for e in entries if e.startswith(".codex-")]
            + [(tool, DEFAULT_HOMES[tool]) for tool in ("muse", "antigravity")])


def find(folder=None):
    """The accounts on this Mac: the chosen ones first, then what else keeps logs. Or the one in a folder somebody points at."""
    known = _known()
    saved = [dict(a, chosen=True, **dict(zip(("logs", "last"), log_info(account_path(a["home"]), a["tool"])))) for a in _saved_accounts()]
    chosen, fresh = {_place(a) for a in saved}, []

    def add(tool, place):
        account = _found_account(tool, place)
        if account["logs"] and _place(account) not in chosen:
            base, count, taken = account["id"], 1, {k["id"] for k in known.values()}
            while account["id"] in taken:
                count += 1
                account["id"] = "%s-%d" % (base, count)
            account.update(known.setdefault(_place(account), {"id": account["id"], "private": account["private"]}))
            account["links"] = account["links"] and not account["private"]
            fresh.append(account)
        return account["logs"] and _place(account)
    for tool, place in _around():
        add(tool, home(place))
    if folder is None:
        return saved + fresh
    place = next(filter(None, (add(tool, os.path.normpath(account_path(folder))) for tool in ("claude", "muse", "codex", "antigravity"))), None) if folder else None  # Muse before Codex, whose rule fits both
    return [a for a in saved + fresh if _place(a) == place]


def load_config():
    raw = _read_config_file() or {}
    return raw if _saved_accounts() else dict(raw, accounts=find())


def save_accounts(accounts):
    saved = _saved_accounts()
    cleaned, known, now = _clean_accounts(accounts, {a["home"] for a in saved}), _known(), {_place(a): a["id"] for a in saved}
    for a in cleaned:
        place = _place(a)
        if now.get(place) != a["id"] and (known.get(place, a)["id"] != a["id"] or any(k["id"] == a["id"] for other, k in known.items() if other != place)):
            raise ValueError("the id %s has the history of another folder" % a["id"])
    config = dict(_read_config_file() or {}, accounts=cleaned)
    if os.path.exists(CONFIG) and not saved:
        shutil.copy2(CONFIG, CONFIG + ".broken")
    remember()
    write_json(CONFIG, config)
    remember()
    use(config)


def _str_map(value):
    if not isinstance(value, dict):
        return {}
    return {k: v for k, v in value.items() if isinstance(k, str) and isinstance(v, str)}


def use(config):
    """Puts a config to work: accounts, aliases, containers, markers and limits."""
    ACCOUNTS.clear()
    for account in _clean_accounts(config["accounts"]) if config.get("accounts") else []:
        ACCOUNTS[account.pop("id")] = account
    ALIASES.clear()
    ALIASES.update({k.lower(): v for k, v in _str_map(config.get("aliases")).items()})
    MARKERS.clear()
    MARKERS.update(_str_map(config.get("markers")))
    del CONTAINERS[:]
    CONTAINERS.extend(BUILTIN_CONTAINERS)
    extra = config.get("containers")
    if isinstance(extra, list):
        for name in extra:
            if isinstance(name, str) and name and name not in CONTAINERS:
                CONTAINERS.append(name)
    LIMITS.clear()
    LIMITS.update(build_limits())
    project_name.cache_clear()


# ---- history ----

UPSERT = """insert into events values(:key,:account,:ts,:model,:folder,:session,:input,:cache_read,:cache_write,:cache_write_1h,:output)
on conflict(key) do update set input=max(input,excluded.input), cache_read=max(cache_read,excluded.cache_read),
cache_write=max(cache_write,excluded.cache_write), cache_write_1h=max(cache_write_1h,excluded.cache_write_1h),
output=max(output,excluded.output)"""


def scan_file(db, account, path, words, reader):
    """Reads only what was added since last time. A half-written last line waits for the next run."""
    stat = os.stat(path)
    known = db.execute("select size, mtime, offset, state from files where path=?", (path,)).fetchone()
    if known and known[0] == stat.st_size and known[1] == stat.st_mtime:
        return 0
    offset, state = (known[2], json.loads(known[3])) if known and stat.st_size >= known[2] else (0, {})
    count = 0
    with open(path, "rb") as log:
        log.seek(offset)
        for raw in log:
            if not raw.endswith(b"\n"):
                break
            offset += len(raw)
            if not any(word in raw for word in words):
                continue
            try:
                line = json.loads(raw)
            except ValueError:
                continue
            for found in reader(line, state) if isinstance(line, dict) else ():
                db.execute(UPSERT, dict(found, account=account))
                count += 1
    db.execute("insert or replace into files values(?,?,?,?,?)", (path, stat.st_size, stat.st_mtime, offset, json.dumps(state)))
    return count


def _changed(db, path):
    stat = os.stat(path)
    known = db.execute("select size, mtime from files where path=?", (path,)).fetchone()
    return not (known and known[0] == stat.st_size and known[1] == stat.st_mtime)


def scan(db, days, tell=None):
    cutoff = time.time() - days * 86400
    todo = []
    for account, info in ACCOUNTS.items():
        if info["tool"] not in READERS:
            continue
        pattern, words, reader = READERS[info["tool"]]
        for path in glob.glob(os.path.join(glob.escape(account_path(info["home"])), pattern), recursive=True):
            try:
                if os.path.getmtime(path) >= cutoff and _changed(db, path):
                    todo.append((account, path, words, reader))
            except OSError as error:
                print("skipped %s: %s" % (path, error), file=sys.stderr)
    if tell:
        tell(0, len(todo))
    for done, (account, path, words, reader) in enumerate(todo, 1):
        try:
            scan_file(db, account, path, words, reader)
            db.commit()
        except OSError as error:
            print("skipped %s: %s" % (path, error), file=sys.stderr)
        if tell:
            tell(done, len(todo))


# ---- prices: what the same tokens would cost at public API rates, never money actually spent ----

def load_prices():
    path = os.path.join(DATA, "prices.json")
    if not os.path.exists(path) or time.time() - os.path.getmtime(path) > 7 * 86400:
        try:
            with urllib.request.urlopen(PRICES_URL, timeout=20) as reply:
                table = json.load(reply)
            write_json(path, {k: v for k, v in table.items() if isinstance(v, dict) and "input_cost_per_token" in v})
        except (OSError, ValueError) as error:
            print("prices not refreshed: %s" % error, file=sys.stderr)
    try:
        return json.load(open(path))
    except (OSError, ValueError):
        return {}


def price_of(prices, model):
    return next((prices[k] for k in (model, "meta/" + model, "openai/" + model) if k in prices), None)


def cost(rates, input, cache_read, cache_write, cache_write_1h, output):
    base = rates["input_cost_per_token"]
    write = rates.get("cache_creation_input_token_cost", base)
    return (input * base + cache_read * rates.get("cache_read_input_token_cost", base) + cache_write * write
            + cache_write_1h * rates.get("cache_creation_input_token_cost_above_1hr", write)
            + output * rates.get("output_cost_per_token", 0))


# ---- limits ----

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


def from_claude_cache(path):
    """Claude Code saves the last limits it saw. Asking its server often gets the account refused."""
    cache = json.load(open(path)).get("cachedUsageUtilization") or {}
    limits, read_at = cache.get("utilization") or {}, cache.get("fetchedAtMs", 0) / 1000
    return [window(label, (limits.get(key) or {}).get("utilization"), seconds((limits.get(key) or {}).get("resets_at")), read_at)
            for key, label in (("five_hour", "5h"), ("seven_day", "week"))]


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


def claude_usage_windows(text, now):
    found = []
    for name, used, resets, zone in USAGE_LINE.findall(text or ""):
        found.append(window("5h" if name == "session" else "week", float(used),
                            reset_time(resets, zone, now) if resets else None, now, now))
    return result(found, None if found else "Claude Code answered /usage in a shape this collector does not know yet")


def installed(name):
    own = home(".local/bin", name)
    return own if os.path.isfile(own) else shutil.which(name) or own


def ask_claude(folder):
    """Claude Code answers /usage itself: no model turn and no cost. It keeps the sign-in to itself."""
    folder = account_path(folder)
    claude = installed("claude")
    if not os.path.isfile(claude):
        return result([], "Claude Code is not installed")
    env = {k: v for k, v in os.environ.items()
           if k not in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDECODE", "CLAUDE_CONFIG_DIR")}
    if os.path.normpath(folder) != os.path.normpath(home(".claude")):
        env["CLAUDE_CONFIG_DIR"] = folder
    with tempfile.TemporaryDirectory() as empty:
        out = subprocess.run([claude, "-p", "/usage", "--output-format", "json", "--no-session-persistence", "--strict-mcp-config"],
                             capture_output=True, text=True, timeout=45, stdin=subprocess.DEVNULL, cwd=empty, env=env).stdout
    reply = json.loads(out)
    if reply.get("num_turns") or reply.get("total_cost_usd"):
        return result([], TURN)
    return claude_usage_windows(reply.get("result"), time.time())


def claude_cache_path(folder):
    folder = account_path(folder)
    return home(".claude.json") if os.path.normpath(folder) == os.path.normpath(home(".claude")) else os.path.join(folder, ".claude.json")


def saved_claude_limits(folder):
    folder = account_path(folder)
    options = []
    try:
        saved = json.load(open(os.path.join(folder, "limits.json")))
        options.append([window(label, saved[key]["utilization"] * 100, saved[key].get("resetsAt"), saved["at"])
                        for key, label in (("five_hour", "5h"), ("seven_day", "week")) if key in saved])
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        pass
    try:
        options.append(from_claude_cache(claude_cache_path(folder)))
    except (OSError, ValueError, TypeError, AttributeError):
        pass
    options = [[w for w in o if w] for o in options]
    best = max((o for o in options if o), key=lambda o: o[0]["read_at"], default=[])
    return result(best)


def limits_codex(folder=None):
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
                return codex_windows((reply.get("result") or {}).get("rateLimits") or {}, time.time())
    finally:
        timer.cancel()
        child.kill()
        child.wait()
    return result([], "Codex gave no answer")


def codex_windows(limits, now):
    found = []
    for part in (limits.get("primary"), limits.get("secondary")):
        if part:
            name = {300: "5h", 10080: "week"}.get(part.get("windowDurationMins"), "%s min" % part.get("windowDurationMins"))
            found.append(window(name, part.get("usedPercent"), part.get("resetsAt"), now, now))
    return result(found)


def limits_muse():
    out = subprocess.run(["muse", "usage", "--json"], capture_output=True, text=True, timeout=25, stdin=subprocess.DEVNULL,
                         env=dict(os.environ, MUSE_NO_AUTO_UPDATE="1"), cwd=tempfile.gettempdir()).stdout
    return muse_windows(json.loads(out), time.time())


def muse_windows(reply, now):
    allowance = reply.get("allowance")
    if not allowance:
        return result([], reply.get("hint") or "Muse sent no numbers")
    found = []
    for key, name in (("window", "5h"), ("weekly", "week")):
        part = allowance.get(key) or {}
        resets = part.get("resetsAtMs")
        found.append(window(name, part.get("usedPercent"), resets / 1000 if resets else None, now, now))
    return result(found, None if any(found) else "Muse answered in a shape this collector does not know yet")


def limits_antigravity():
    return agy_limits.limits(installed("agy"))


def build_limits():
    """For each account a pair: what its files say, and what its tool says when asked. Either can be missing."""
    built, asked_muse = {}, False
    for account, info in ACCOUNTS.items():
        tool, folder = info["tool"], account_path(info["home"])
        if tool == "claude":
            built[account] = (None if info["limits"] == "ask" else functools.partial(saved_claude_limits, folder),
                              None if info["limits"] == "saved" else functools.partial(ask_claude, folder))
        elif tool == "muse" and asked_muse:
            built[account] = (lambda: result([], "only the first Muse account can be asked"), None)
        else:
            built[account] = (None, {"codex": functools.partial(limits_codex, folder), "muse": limits_muse, "antigravity": limits_antigravity}[tool])
            asked_muse = asked_muse or tool == "muse"
    return built


TURN = "asking for usage started a model turn, so it is not asked again today"
ASK_EVERY = 5 * 60  # tools that have to be asked are asked at most this often; files can be read on every run


def all_limits(previous):
    """One tool failing never hides the others. Its last good reading stays, marked stale."""
    previous = previous if isinstance(previous, dict) else {}
    found = {}

    def kept(old):
        return [window(w["window"], w["used_pct"], w["resets_at"], w["read_at"]) for w in old.get("windows") or []]

    def read(account, saved, ask):
        old = ((previous.get("accounts") or {}).get(account) or {}).get("limits") or {}
        try:
            now = saved() if saved else result([])
            if now["windows"] or not ask:
                found[account] = dict(now, asked_at=old.get("asked_at", 0))
            elif old and time.time() - old.get("asked_at", 0) < (86400 if old.get("note") == TURN else ASK_EVERY - 10):
                found[account] = dict(old, windows=kept(old))
            else:
                found[account] = dict(ask(), asked_at=int(time.time()))
        except Exception as error:
            found[account] = dict(result([], "%s: %s" % (type(error).__name__, error)), asked_at=int(time.time()))
    threads = [threading.Thread(target=read, args=(account,) + pair) for account, pair in LIMITS.items()]
    [t.start() for t in threads]
    [t.join() for t in threads]
    for account, now in found.items():
        old = ((previous.get("accounts") or {}).get(account) or {}).get("limits") or {}
        if now["status"] == "unknown" and old.get("windows"):
            found[account] = {"status": "stale", "windows": kept(old), "note": now["note"], "asked_at": now.get("asked_at", 0)}
    return found


# ---- output ----

COLUMNS = "input, cache_read, cache_write, cache_write_1h, output"


def totals(db, prices, since):
    """Groups history by account, project, model and day in one pass."""
    fresh = lambda: {"tokens": 0, "output": 0, "messages": 0, "api_cost_usd": 0.0, "unpriced_tokens": 0}
    out = {}
    rows = db.execute("""select account, folder, model, date(ts,'unixepoch','localtime'), count(*), %s from events
        where ts >= ? group by 1,2,3,4""" % ", ".join("sum(%s)" % c for c in COLUMNS.split(", ")), (since,))
    for account, folder, model, day, messages, *tokens in rows:
        project = project_name(folder)
        rates = price_of(prices, model)
        spent = cost(rates, *tokens) if rates else 0
        entry = out.setdefault(account, dict(fresh(), projects={}, models={}, days={}))
        for bucket in (entry, entry["projects"].setdefault(project, fresh()), entry["models"].setdefault(model, fresh()),
                       entry["days"].setdefault(day, fresh())):
            bucket["tokens"] += sum(tokens)
            bucket["output"] += tokens[-1]
            bucket["messages"] += messages
            bucket["api_cost_usd"] += spent
            bucket["unpriced_tokens"] += 0 if rates else sum(tokens)
    return json.loads(json.dumps(out), parse_float=lambda x: round(float(x), 2))


def by_hour(db, now, count=65):
    """Tokens written per account in each of the last clock hours, oldest first. 65 is one per column of the widget."""
    this = int(now // 3600)
    out = {}
    for account, hour, output in db.execute("select account, ts/3600, sum(output) from events where ts >= ? group by 1,2", ((this - count + 1) * 3600,)):
        if hour <= this:
            out.setdefault(account, [0] * count)[hour - this + count - 1] = output
    return out


def recaps(db, prices, now, zone=None):
    """Day, week and month receipts, cut at local midnights and Mondays."""
    @functools.lru_cache(maxsize=None)  # a month has 3,000 quarter hours and 30,000 rows
    def local(ts):
        return datetime.fromtimestamp(ts, zone) if zone else datetime.fromtimestamp(ts).astimezone()

    def midnight(day):
        start = datetime(day.year, day.month, day.day, tzinfo=zone) if zone else datetime(day.year, day.month, day.day).astimezone()
        return int(start.timestamp())

    today = local(now).date()
    yesterday = today - timedelta(days=1)
    monday = today - timedelta(days=today.weekday())
    last_monday = monday - timedelta(days=7)
    first = today.replace(day=1)
    next_month = first.replace(year=first.year + 1, month=1) if first.month == 12 else first.replace(month=first.month + 1)
    # name, first local date, from, to, end (exclusive when counting), bar count, bars are hours
    periods = [("today", today, midnight(today), int(now), now, 24, True),
               ("yesterday", yesterday, midnight(yesterday), midnight(today), midnight(today), 24, True),
               ("week", monday, midnight(monday), int(now), now, 7, False),
               ("last_week", last_monday, midnight(last_monday), midnight(monday), midnight(monday), 7, False),
               ("month", first, midnight(first), int(now), now, (next_month - first).days, False)]
    out = {name: {"from": start, "to": end, "accounts": {}} for name, _, start, end, _, _, _ in periods}
    sessions = {name: {} for name, *_ in periods}
    rows = db.execute("""select account, model, folder, session, ts/900, %s from events
        where ts >= ? and ts < ? group by 1,2,3,4,5""" % ", ".join("sum(%s)" % c for c in COLUMNS.split(", ")),
                      (min(p[2] for p in periods), now))
    for account, model, folder, session, bucket, *tokens in rows:
        ts, when = bucket * 900, local(bucket * 900)
        rates = price_of(prices, model) if model else None
        spent, total, output = cost(rates, *tokens) if rates else 0, sum(tokens), tokens[-1]
        project = project_name(folder)
        for name, first_day, start, _, end, count, hourly in periods:
            if not start <= ts < end:
                continue
            entry = out[name]["accounts"].setdefault(account, {"written": 0, "tokens": 0, "api_cost_usd": 0.0,
                                                                "unpriced_tokens": 0, "sessions": 0, "models": {}, "models_all": {},
                                                                "projects": {}, "bars": [0] * count, "bars_all": [0] * count})
            entry["written"] += output
            entry["tokens"] += total
            entry["api_cost_usd"] += spent
            entry["unpriced_tokens"] += 0 if rates else total
            sessions[name].setdefault(account, set()).add(session)
            if model is not None:
                entry["models"][model] = entry["models"].get(model, 0) + output
                entry["models_all"][model] = entry["models_all"].get(model, 0) + total
            entry["projects"][project] = entry["projects"].get(project, 0) + output
            index = when.hour if hourly else (when.date() - first_day).days
            if 0 <= index < count:
                entry["bars"][index] += output
                entry["bars_all"][index] += total
    for name, *_ in periods:
        for account, entry in out[name]["accounts"].items():
            entry["sessions"] = len(sessions[name].get(account, ()))
            entry["api_cost_usd"] = round(entry["api_cost_usd"], 2)
    return out


def write_json(path, value):
    os.makedirs(os.path.dirname(path), mode=0o700, exist_ok=True)
    temp = "%s.%d" % (path, os.getpid())
    with open(temp, "w") as out:
        json.dump(value, out, indent=1)
    os.chmod(temp, 0o600)
    os.replace(temp, path)


def read_last():
    try:
        return json.load(open(os.path.join(DATA, "usage.json")))
    except (OSError, ValueError):
        return {}


def collect(days):
    import running  # not at the top: running.py imports this file
    started = time.time()
    os.makedirs(DATA, mode=0o700, exist_ok=True)
    lock = open(os.path.join(DATA, "collect.lock"), "a+")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        lock.close()
        return False
    try:
        db = sqlite3.connect(os.path.join(DATA, "usage.db"), timeout=60)
        try:
            os.chmod(os.path.join(DATA, "usage.db"), 0o600)
            db.execute("pragma journal_mode=wal")
            db.execute("pragma temp_store=memory")  # sorting on disk wrote 32 MB on every run
            db.executescript(SCHEMA)
            last = [0.0]

            def tell(done, total):
                at = time.time()
                if done == 0 or done == total or at - last[0] >= 0.5:
                    last[0] = at
                    write_json(os.path.join(DATA, "progress.json"), {"done": done, "total": total})
            scan(db, days, tell)
            prices, now = load_prices(), time.time()
            limits = all_limits(read_last())
            ranges = {"24h": totals(db, prices, now - 86400), "7d": totals(db, prices, now - 7 * 86400), "30d": totals(db, prices, now - 30 * 86400)}
            hours = by_hour(db, now)
            write_json(os.path.join(DATA, "usage.json"), {
                "version": 1, "generated_at": int(now), "seconds": round(time.time() - started, 1),
                "cost_note": "What these tokens would cost at public API prices. Not money spent.",
                "running": running.now(),
                "accounts": {a: {"name": i["name"], "label": i["label"], "tool": i["tool"], "private": i["private"],
                                   "limits": limits.get(a) or dict(result([]), asked_at=0), "hours": hours.get(a, []),
                                   "usage": {r: v.get(a) for r, v in ranges.items()}} for a, i in ACCOUNTS.items()},
                "recaps": recaps(db, prices, now)})
        finally:
            db.close()
        return True
    finally:
        lock.close()


def duration(elapsed):
    minutes = max(0, int(elapsed)) // 60
    return "%dh %02dm" % divmod(minutes, 60) if minutes >= 60 else "%dm" % minutes


def show_running(sessions):
    working = [s for s in sessions if s["state"] == "working"]
    print("\nRunning now")
    for s in working:
        took = "?" if s["since"] is None else duration(time.time() - s["since"])
        print("  %-32s %-20s %-24s %s" % (s["name"][:32], (ACCOUNTS.get(s["account"]) or {}).get("label", s["account"]), s["model"] or "-", took))
    if not working:
        print("  nothing is working")
    print("  %d waiting" % (len(sessions) - len(working)))


def show(data):
    if not data:
        return print("nothing collected yet, run: collector.py collect")
    age = (time.time() - data["generated_at"]) / 60
    print("collected %d min ago" % age)
    if "running" in data:  # a file written before this list existed has none
        show_running(data["running"])
    for account in data["accounts"].values():
        limits = account["limits"]
        parts = ["%s %g%%%s" % (w["window"], w["used_pct"], time.strftime(" (resets %a %H:%M)", time.localtime(w["resets_at"])) if w["resets_at"] else "")
                 for w in limits["windows"]] or [limits["note"] or "unknown"]
        print("\n%-20s %s%s" % (account["label"], ", ".join(parts), "  [stale]" if limits["status"] == "stale" else ""))
        for name, use in account["usage"].items():
            if use:
                top = sorted(use["projects"].items(), key=lambda p: -p[1]["tokens"])[:3]
                print("  %-4s %8.1fM tokens  ~$%-9s %s" % (name, use["tokens"] / 1e6, format(use["api_cost_usd"], ",.0f"),
                                                       ", ".join("%s %d%%" % (p, 100 * v["tokens"] / use["tokens"]) for p, v in top)
                                                       + ("  (%.0fM without a public price)" % (use["unpriced_tokens"] / 1e6) if use["unpriced_tokens"] > 5e5 else "")))


def main(args):
    if not ACCOUNTS:
        use(load_config())
    command = args[0] if args else "show"
    if command == "collect":
        if os.path.exists(CONFIG) and not _saved_accounts():
            sys.exit("accounts.json cannot be used, so nothing was counted. Choose the accounts again, or repair it.")
        remember()
        if not collect(int(args[args.index("--days") + 1]) if "--days" in args else 30):
            sys.exit(3)  # another run is at it
    elif command == "limits":
        print(json.dumps(all_limits(read_last()), indent=1))
    elif command == "running":
        import running
        print(json.dumps(running.now(), indent=1))
    elif command == "find":
        if "--folder" in args:
            at = args.index("--folder")
            print(json.dumps({"accounts": find(args[at + 1] if at + 1 < len(args) else "")}, indent=1))
        else:
            print(json.dumps({"accounts": find()}, indent=1))
    elif command == "accounts":
        try:
            save_accounts(json.load(sys.stdin))
        except ValueError as error:
            print(json.dumps({"error": str(error)}))
            sys.exit(2)
        print(json.dumps({"ok": True}))
    elif command == "show":
        show(read_last())
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    sys.modules["collector"] = sys.modules["__main__"]  # running.py imports this file, and must get this copy of it
    main(sys.argv[1:])
