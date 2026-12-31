"""What is working or waiting right now on every account.

Claude sessions leave small status files; Muse and Codex only show in the process list.
A command line can hold a prompt, so it is matched and then dropped: never stored, never printed.
"""
import glob, json, os, re, shutil, subprocess, sys, time

from collector import ACCOUNTS, account_path, home, project_name

TOOLS = ("muse", "codex")
# The every-minute job runs with a short PATH that leaves out the folder macOS keeps lsof in.
LSOF = shutil.which("lsof") or "/usr/sbin/lsof"


def output(command):
    """A failed ps must be heard about. lsof also exits 1 when a process has just ended, which is normal."""
    return subprocess.run(command, capture_output=True, encoding="utf-8", errors="replace", timeout=5,
                          stdin=subprocess.DEVNULL, check=command[0] == "ps").stdout


def alive(pid):
    try:
        os.kill(pid, 0)
    except PermissionError:
        return True
    except (OSError, OverflowError):
        return False
    return True


def report(source, error):
    """Only the kind of error: its message can quote what was being read."""
    print("running: %s skipped: %s" % (source, type(error).__name__), file=sys.stderr)


def text(value):
    return value if isinstance(value, str) and value else None


def from_millis(*values):
    """The first usable timestamp, in seconds."""
    for value in values:
        try:
            millis = int(value)
        except (TypeError, ValueError, OverflowError):
            continue
        if millis > 0:
            return millis // 1000
    return None


def entry(account, name, cwd, model, working, since, id, app_session=None):
    project = project_name(cwd)
    if not name and project == "Temporary and system" and cwd:
        name = os.path.basename(cwd.rstrip(os.sep))
    return {"account": account, "name": name or project, "project": project, "model": model,
            "state": "working" if working else "waiting", "since": since, "id": id,
            "app_session": app_session}


# ---- status files ----

def from_files(folder, build):
    """Only <number>.json is opened: the same folder holds key files.

    A dead process leaves its file behind, and a file can be caught halfway through a write, so both pass quietly.
    """
    found = []
    for path in glob.glob(os.path.join(glob.escape(folder), "*.json")):
        if not re.fullmatch(r"[0-9]+\.json", os.path.basename(path)):
            continue
        try:
            with open(path, encoding="utf-8") as file:
                record = json.load(file)
            pid = int(record["pid"])
        except (OSError, ValueError, KeyError, TypeError, OverflowError):
            continue
        try:
            if pid > 0 and alive(pid):
                found.append(build(pid, record))
        except Exception as error:
            report("one status file", error)
    return found


def app_session_id(host_session):
    """Checked because it becomes part of a path here and of a link in the widget."""
    return host_session if re.fullmatch(r"local_[0-9a-f-]+", text(host_session) or "") else None


def app_model(app_session):
    """The desktop app knows which model its sessions use."""
    if not app_session:
        return None
    pattern = os.path.join(glob.escape(home("Library/Application Support")),
                           "Claude*", "claude-code-sessions", "*", "*", app_session + ".json")
    for path in glob.glob(pattern):
        try:
            with open(path, encoding="utf-8") as file:
                return text(json.load(file).get("model"))
        except (OSError, ValueError, AttributeError):
            continue
    return None


def claude_sessions(account):
    def build(pid, record):
        working = record.get("status") == "busy"
        stamps = ("promptedAt", "statusUpdatedAt", "startedAt") if working else ("statusUpdatedAt", "startedAt")
        name = None if record.get("nameSource") == "derived" else text(record.get("name"))
        app_session = app_session_id(record.get("hostSessionId"))
        return entry(account, name, text(record.get("cwd")), app_model(app_session), working,
                     from_millis(*(record.get(stamp) for stamp in stamps)), text(record.get("sessionId")) or str(pid),
                     app_session if ACCOUNTS[account].get("links") else None)
    return from_files(os.path.join(account_path(ACCOUNTS[account]["home"]), "sessions"), build)


def agy_jobs(account=None):
    """The agy worker writes one status file per job it is running."""
    if account is None:
        account = next((name for name, info in ACCOUNTS.items() if info["tool"] == "antigravity"), None)
        if account is None:
            return []
    def build(pid, record):
        return entry(account, text(record.get("name")), text(record.get("cwd")), text(record.get("model")), True,
                     from_millis(record.get("startedAt")), str(pid))
    return from_files(os.path.join(account_path(ACCOUNTS[account]["home"]), "running"), build)


# ---- processes ----

def elapsed(etime):
    """ps writes a running time as mm:ss, hh:mm:ss or d-hh:mm:ss."""
    days, _, clock = etime.rpartition("-")
    total = 0
    for part in clock.split(":"):
        total = total * 60 + int(part)
    return int(days or 0) * 86400 + total


def matching_processes(listing):
    """Keeps the tool, parent and running time of each `muse exec` or `codex exec`, and nothing of its command line."""
    found = {}
    for line in listing.splitlines():
        fields = line.split(None, 3)
        if len(fields) < 4:
            continue
        args = fields[3].split(None, 2)
        tool = os.path.basename(args[0])
        if tool not in TOOLS or args[1:2] != ["exec"]:
            continue
        try:
            found[int(fields[0])] = (tool, int(fields[1]), elapsed(fields[2]))
        except ValueError:
            continue
    return found


def folder_of(pid, run):
    try:
        listing = run([LSOF, "-a", "-p", str(pid), "-d", "cwd", "-Fn"])
    except (OSError, subprocess.SubprocessError) as error:
        report("a process folder", error)
        return None
    return next((line[1:] for line in listing.splitlines() if line.startswith("n")), None)


def exec_runs(run, now_seconds):
    found = matching_processes(run(["ps", "-axo", "pid=,ppid=,etime=,command="]))
    first = {}
    for account, info in ACCOUNTS.items():
        first.setdefault(info["tool"], account)
    out = []
    for pid, (tool, parent, age) in found.items():
        if tool not in first:
            continue
        # A tool that starts a copy of itself is still one job.
        if parent in found and found[parent][0] == tool:
            continue
        cwd = folder_of(pid, run)
        name = os.path.basename(cwd.rstrip(os.sep)) if cwd else None
        out.append(entry(first[tool], name, cwd, None, True, int(now_seconds - age), str(pid)))
    return out


# ---- all of it ----

def order(session):
    """Working first, longest running first; then waiting, most recent first. Unknown times go last."""
    working, since = session["state"] == "working", session["since"]
    return (not working, since is None, 0 if since is None else since if working else -since)


def now(run=output, clock=time.time):
    """One source failing never hides the others."""
    sources = []
    for account, info in ACCOUNTS.items():
        if info["tool"] == "claude":
            sources.append(("%s sessions" % info["label"], lambda account=account: claude_sessions(account)))
    sources.append(("Muse and Codex", lambda: exec_runs(run, clock())))
    for account, info in ACCOUNTS.items():
        if info["tool"] == "antigravity":
            sources.append(("%s jobs" % info["label"], lambda account=account: agy_jobs(account)))
    found = []
    for source, read in sources:
        try:
            found += read()
        except Exception as error:
            report(source, error)
    return sorted(found, key=order)
