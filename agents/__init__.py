"""One file per tool. To add one, copy muse.py, change it, and name it below. CONTRIBUTING.md walks through it.

  ID      one word that never changes; accounts and history are kept under it
  NAME    what the panel calls it, such as "Claude"
  LABEL   its full name, such as "Claude Code"
  HOME    its folder in the user's home
  MORE    patterns for folders of further accounts; they must not match HOME itself
  LOGS    where the logs are in that folder: "folder/**/*.jsonl", the name of a single file, or a tuple of such patterns
  WORDS   bytes that a useful line contains; other lines are never parsed
  read(line, state)   one parsed line into a list of base.event(...), and of base.reading(...) when a log says what was
                      left of a limit window. An event's key starts with the ID, because all tools
                      share one history. `state` is a small dict kept for each file, for lines that set up later ones
  limits(account)     two functions, or None in a place: what the tool's files say, and what it says when asked.
                      Both give back base.result(...). `account` has at least "home" and "limits"
  ONE     True when only the first account can be asked

Never open a saved login, and never start a model to learn a number. Who is working right now is in running.py.
"""
from . import claude, codex, gemini, muse

AGENTS = {tool.ID: tool for tool in (claude, codex, muse, gemini)}
