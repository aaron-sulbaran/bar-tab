# Adding to Bar Tab

You're welcome here, also if this is your first pull request. These are the things that help most:

- **A tool that's missing.** One file is enough, and [the steps are below](#add-a-tool).
- **A number that's wrong.** Tell me with the [form for it](https://github.com/aaron-sulbaran/bar-tab/issues/new?template=wrong-number.yml), or [find out why](#check-the-numbers).
- **A better way to read a tool you use.** I can only try the plans I have myself. If yours shows a limit that Bar Tab doesn't, that's worth a lot.
- **A Mac I don't have.** The download is for Apple silicon. An Intel build, tried on an Intel Mac, would be new.

For a new view or a change in how it looks, open an issue first, so that you don't build something for nothing.

## Get it running

You need a Mac with Apple's command line tools (`xcode-select --install`), and Node if you change the panel. There's nothing else to install.

```
git clone https://github.com/aaron-sulbaran/bar-tab
cd bar-tab
python3 collector.py find      # the accounts on your Mac
python3 collector.py collect   # count them
python3 collector.py show      # a table
```

For the panel, open `app/widget.html` in a browser. It comes with made-up accounts. The source is in `app/src/`, and `python3 app/build.py` joins it together. `mac/build.sh` builds the app.

## Add a tool

Everything Bar Tab knows about a tool is in one file in `agents/`. The panel and the Mac app don't know any tool by name, so a new one shows up in them by itself. The one thing that needs more is the list of who's working right now, which is in `running.py`.

**1. Look at what it writes.** Most agents keep a log for each session, somewhere in your home folder. You need lines that say when an answer came, which model gave it, and how many tokens it read and wrote.

**2. Copy `agents/muse.py`,** the shortest one, and change these:

| Name | What it is |
| --- | --- |
| `ID` | One word in small letters. It never changes, because the history is kept under it. Every event's key starts with it, since all tools share one history |
| `NAME`, `LABEL` | What it's called in the panel, and in full on a receipt |
| `HOME` | Its folder in your home folder, like `.codex` |
| `MORE` | Patterns for second accounts, like `.codex-*`, or `()`. They must not match `HOME` itself |
| `LOGS` | Where the logs are in that folder: `sessions/**/*.jsonl`, the name of a single file, or several of these in a tuple |
| `WORDS` | A few bytes that every useful line has. Other lines are never parsed, which keeps it fast and leaves your prompts alone |
| `read(line, state)` | Gets one parsed line and gives back a list of `event(...)`, or an empty one. `state` is a dict that's kept for each file, for things like the current model |
| `limits(account)` | Two functions, or `None` in a place: one that reads what's left from the tool's files, and one that asks the tool. Both give back `result(...)` |

**3. Add it** to the list in `agents/__init__.py`.

**4. Write a test** with a made-up line, next to the others in `tests/test_collector.py`.

### What usually goes wrong

- **The same answer twice.** Tools write an answer in several lines and copy old lines into a new session. The `key` of an event has to be the same for the same answer, so use the id the server gave it. Bar Tab keeps the largest count it saw for each key.
- **Cache counted twice.** In some logs "input" already contains what came from the cache, in others it doesn't. Bar Tab wants them apart.
- **Running totals.** Some logs only have a sum so far. Take the difference from the last line, and skip lines that repeat it.

### What it must never do

- Open a saved login, a token or a key. If a tool can't say what's left without that, leave `limits` empty.
- Start a model just to learn a number, or ask a company's server directly. Run the tool's own command, and let it ask.
- Keep or print anything from a prompt or an answer.

## Check the numbers

```
python3 accuracy/check.py --fresh
```

It counts your last three days twice: once with the code in your folder, and once with a second counter that was written by a different AI model, from the shape of the logs alone. Then it shows where the two disagree. It prints sums and model names, never your account names, so you can paste it into an issue.

The second counter only works as a check while it's independent. If you change `accuracy/second_count.py`, work it out from the logs and not from `agents/`.

Better still is a number from the tool itself. Claude Code says exactly what a run took with `claude -p "hi" --output-format json`, Codex keeps a running total in its logs, and Muse Code reports each run.

Prices come from [LiteLLM's list](https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json). If a model has none, the dollars get a plus sign, and the place to add it is there.

## Before you send it

```
python3 tests/test_collector.py
python3 tests/test_running.py
python3 tests/test_gemini.py
python3 tests/test_check.py
node tests/widget.test.mjs
mac/tests/run.sh
```

GitHub runs the same ones for you. It has to work with Python 3.9, because that's what comes with a Mac, and without any packages.

Please never put a real log line in a test, an issue or a picture. Logs hold your prompts, your folder names and sometimes your keys. Make one up that has the same shape.
