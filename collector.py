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
import fcntl, fnmatch, functools, glob, json, os, re, shutil, sqlite3, sys, threading, time, urllib.request
from datetime import datetime, timedelta
from agents import AGENTS
from agents.base import HOME, TURN, account_path, event, home, installed, number, result, seconds, window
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
READERS = {ident: (tool.LOGS, tool.WORDS, tool.read) for ident, tool in AGENTS.items()}
SCHEMA = """
create table if not exists files(path text primary key, size integer, mtime real, offset integer, state text);
create table if not exists events(
  key text primary key, account text, ts integer, model text, folder text, session text,
  input integer, cache_read integer, cache_write integer, cache_write_1h integer, output integer);
create index if not exists events_ts on events(ts);
create table if not exists readings(
  account text, window text, resets_at integer, used_pct real, read_at integer, primary key(account, window, resets_at));
"""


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


# ---- accounts: accounts.json, finding agents, and putting a choice to work ----

def log_files(base, tool):
    """Log files of one tool under a folder. Symlinked folders inside are not followed."""
    top, _, name = AGENTS[tool].LOGS.rpartition("/**/")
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
    mod = AGENTS[tool]
    plain = os.path.basename(os.path.normpath(folder)).lstrip(".")
    known = re.fullmatch("(?:%s)(?:[-_](.*))?" % {"antigravity": "antigravity|agy"}.get(tool, tool), plain, re.S)
    rest = (known.group(1) or "") if known else plain
    if folder == home(mod.HOME) or plain == os.path.basename(mod.HOME).lstrip("."):
        rest = ""
    words = [w for w in re.split(r"[-_\s]+", rest) if w]
    human, base = " ".join(w[0].upper() + w[1:] for w in words), mod.NAME
    label = base + " " + human if human else mod.LABEL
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
        if not isinstance(tool, str) or tool not in AGENTS:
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
    found = []
    for tool, mod in AGENTS.items():
        found.append((tool, mod.HOME))
        found += [(tool, e) for e in entries if any(fnmatch.fnmatch(e, pattern) for pattern in mod.MORE)]
    return found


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
    order = [t for t in ("claude", "muse", "codex", "antigravity") if t in AGENTS] + [t for t in AGENTS if t not in ("claude", "muse", "codex", "antigravity")]
    place = next(filter(None, (add(tool, os.path.normpath(account_path(folder))) for tool in order)), None) if folder else None  # Muse before Codex, whose rule fits both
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
        mod = AGENTS.get(info["tool"])
        if mod is None:
            continue
        pattern, words, reader = mod.LOGS, mod.WORDS, mod.read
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


def price_of(prices, model, over=0):
    """What a model costs. `over` names the step, in thousands of tokens, from which a long request costs more."""
    rates = next((prices[k] for k in (model, "meta/" + model, "openai/" + model) if k in prices), None)
    if not rates or not over:
        return rates
    end = "_above_%dk_tokens" % over
    return dict(rates, **{k[:-len(end)]: v for k, v in rates.items() if k.endswith(end)})


def long_requests(db, prices):
    """Gives SQL a function: the price step a request of this size falls under, or 0."""
    steps = {}

    def over(model, size):
        if model not in steps:
            steps[model] = sorted(int(m.group(1)) for m in map(re.compile(r"input_cost_per_token_above_(\d+)k_tokens").fullmatch, price_of(prices, model) or ()) if m)
        return max((step for step in steps[model] if size > step * 1000), default=0)
    db.create_function("over", 2, over)


def cost(rates, input, cache_read, cache_write, cache_write_1h, output):
    base = rates["input_cost_per_token"]
    write = rates.get("cache_creation_input_token_cost", base)
    return (input * base + cache_read * rates.get("cache_read_input_token_cost", base) + cache_write * write
            + cache_write_1h * rates.get("cache_creation_input_token_cost_above_1hr", write)
            + output * rates.get("output_cost_per_token", 0))


# ---- limits ----

def build_limits():
    """For each account a pair: what its files say, and what its tool says when asked. Either can be missing."""
    built, seen = {}, set()
    for account, info in ACCOUNTS.items():
        tool = AGENTS.get(info["tool"])
        if tool is None:
            continue
        if getattr(tool, "ONE", False) and info["tool"] in seen:
            built[account] = (lambda tool=tool: result([], "only the first %s account can be asked" % tool.NAME), None)
            continue
        seen.add(info["tool"])
        built[account] = tool.limits(info)
    return built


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


def keep_readings(db, limits):
    """The last thing a tool said about each week and each 5 hours. It can't be asked for again once they are over."""
    for account, found in limits.items():
        for w in found["windows"] if found["status"] in ("ok", "stale") else []:
            if w["resets_at"] and w["used_pct"] is not None:
                at = round(w["resets_at"] / 600) * 600  # some tools move it by a few seconds
                db.execute("""insert into readings values(?,?,?,?,?) on conflict(account, window, resets_at) do update
                    set used_pct=excluded.used_pct, read_at=excluded.read_at where excluded.read_at > read_at""", (account, w["window"], at, w["used_pct"], w["read_at"]))
    db.commit()


# ---- output ----

COLUMNS = "input, cache_read, cache_write, cache_write_1h, output"


def totals(db, prices, since):
    """Groups history by account, project, model and day in one pass."""
    fresh = lambda: {"tokens": 0, "output": 0, "messages": 0, "api_cost_usd": 0.0, "unpriced_tokens": 0}
    out = {}
    long_requests(db, prices)
    rows = db.execute("""select account, folder, model, date(ts,'unixepoch','localtime'), over(model, input+cache_read+cache_write+cache_write_1h), count(*), %s from events
        where ts >= ? group by 1,2,3,4,5""" % ", ".join("sum(%s)" % c for c in COLUMNS.split(", ")), (since,))
    for account, folder, model, day, over, messages, *tokens in rows:
        project = project_name(folder)
        rates = price_of(prices, model, over)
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


def closed(db, now, zone=None):
    """Up to six weeks per account that are over, newest first, and the day the newest one wrote the most."""
    out, later = {}, {}
    for account, at, used, read_at in db.execute("select account, resets_at, used_pct, read_at from readings where window='week' order by read_at desc"):
        if abs(later.get(account, at + 7 * 86400) - at) < 6 * 86400:
            continue  # the tool moved this reset before it came, and the date it said last is the one that counts
        later[account] = at
        if at <= now and len(out.setdefault(account, [])) < 6:
            out[account].append({"at": at, "used_pct": used, "read_at": read_at})
    out = {account: {"weeks": weeks, "busiest": None} for account, weeks in out.items() if weeks}
    if not out:
        return out
    days, first = {}, min(found["weeks"][0]["at"] for found in out.values()) - 7 * 86400
    for account, quarter, output in db.execute("select account, ts/900, sum(output) from events where ts >= ? group by 1,2", (first,)):
        at = out[account]["weeks"][0]["at"] if account in out else 0
        if at - 7 * 86400 <= quarter * 900 < at:
            day = datetime.fromtimestamp(quarter * 900, zone).date().isoformat()  # every time zone starts its day on a quarter hour
            days.setdefault(account, {})[day] = days.get(account, {}).get(day, 0) + output
    for account, found in days.items():
        out[account]["busiest"] = max(found, key=found.get)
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
    long_requests(db, prices)
    rows = db.execute("""select account, model, folder, session, ts/900, over(model, input+cache_read+cache_write+cache_write_1h), %s from events
        where ts >= ? and ts < ? group by 1,2,3,4,5,6""" % ", ".join("sum(%s)" % c for c in COLUMNS.split(", ")),
                      (min(p[2] for p in periods), now))
    for account, model, folder, session, bucket, over, *tokens in rows:
        ts, when = bucket * 900, local(bucket * 900)
        rates = price_of(prices, model, over) if model else None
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
            keep_readings(db, limits)
            ranges = {"24h": totals(db, prices, now - 86400), "7d": totals(db, prices, now - 7 * 86400), "30d": totals(db, prices, now - 30 * 86400)}
            hours = by_hour(db, now)
            write_json(os.path.join(DATA, "usage.json"), {
                "version": 1, "generated_at": int(now), "seconds": round(time.time() - started, 1),
                "cost_note": "What these tokens would cost at public API prices. Not money spent.",
                "running": running.now(),
                "accounts": {a: {"name": i["name"], "label": i["label"], "tool": i["tool"], "private": i["private"],
                                   "limits": limits.get(a) or dict(result([]), asked_at=0), "hours": hours.get(a, []),
                                   "usage": {r: v.get(a) for r, v in ranges.items()}} for a, i in ACCOUNTS.items()},
                "recaps": recaps(db, prices, now), "closed": closed(db, now)})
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
    if {"-h", "--help"} & set(args):
        return print(__doc__)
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
