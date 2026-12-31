#!/bin/bash
# Builds the app and checks it. With --window it also opens it on the desktop for a few seconds, with example data.
set -euo pipefail
cd "$(dirname "$0")/.."
export CLANG_MODULE_CACHE_PATH="${CLANG_MODULE_CACHE_PATH:-$PWD/build/modules}"
temp="$(mktemp -d "${TMPDIR:-/tmp}/bt.XXXXXX")"; trap 'rm -rf "$temp"' EXIT
swiftc -module-cache-path "$CLANG_MODULE_CACHE_PATH" -o "$temp/logic" Sources/Logic.swift tests/main.swift
"$temp/logic"
./build.sh
app="build/Bar Tab.app"
codesign --verify --strict "$app"
cmp ../app/widget.html "$app/Contents/Resources/widget.html"
cmp ../app/type/BarTab-Narrow.ttf "$app/Contents/Resources/BarTab-Narrow.ttf"
[ "$(plutil -extract LSUIElement raw "$app/Contents/Info.plist")" = true ]
[ "$(plutil -extract CFBundleIdentifier raw "$app/Contents/Info.plist")" = com.aaronsulbaran.bar-tab ]
for part in collector.py running.py agents/{__init__,base,claude,codex,muse,gemini}.py; do cmp "../$part" "$app/Contents/Resources/$part"; done
[ -z "$(find "$app" -name __pycache__)" ]
echo "ok  bundle"
# The app's own copy finds agents and saves a choice in a made-up home, and leaves the bundle as it was signed.
mkdir -p "$temp/home/.codex/sessions"; touch "$temp/home/.codex/sessions/1.jsonl"
made=(env AGENT_USAGE_USER_HOME="$temp/home" AGENT_USAGE_DATA="$temp/data" BAR_TAB_SUITE="bt-test-$$" "$app/Contents/MacOS/"*)
[ "$("${made[@]}" --find | python3 -c 'import json, sys; got = json.load(sys.stdin); print(got["python"], [a["id"] for a in got["accounts"]])')" = "True ['codex']" ]
codesign --verify --strict "$app"
echo "ok  finds agents"
[ "${1:-}" = --window ] || exit 0
python3 - ../docs/usage-example.json > "$temp/usage.json" <<'P'
import json, sys, time  # the example file moved to now, resets included
data = json.load(open(sys.argv[1])); shift = int(time.time()) - data["generated_at"]; data["generated_at"] += shift
for account in data["accounts"].values():
    for window in account["limits"]["windows"]:
        if window["resets_at"]: window["resets_at"] += shift
print(json.dumps(data))
P
defaults write "bt-test-$$" prefs -string '{"accounts":{"claude-work":{"show":false}},"paper":"pink","edge":"torn","light":"light","test":"kept"}'  # preferences reach the page and the icon
BAR_TAB_USAGE="$temp/usage.json" BAR_TAB_SUITE="bt-test-$$" "$app/Contents/MacOS/"* --probe > "$temp/dropped.json" &
mkdir -p "$temp/data"; cp "$temp/usage.json" "$temp/data/"  # an older receipt is asked of the app's own collector, about a made-up home
AGENT_USAGE_USER_HOME="$temp/home" AGENT_USAGE_DATA="$temp/data" BAR_TAB_USAGE="$temp/usage.json" BAR_TAB_SUITE="bt-test-$$" "$app/Contents/MacOS/"* --probe --pinned > "$temp/probe.json" & wait
BAR_TAB_USAGE="$temp/usage.json" BAR_TAB_SUITE="bt-test-$$" "$app/Contents/MacOS/"* & closed=$!
sleep 4; before="$(ps -o time= -p $closed)"; sleep 5; after="$(ps -o time= -p $closed)"; kill $closed
python3 - "$before" "$after" <<'P'
import sys
seconds = lambda text: sum(float(part) * 60 ** i for i, part in enumerate(reversed(text.strip().split(":"))))
used = seconds(sys.argv[2]) - seconds(sys.argv[1])
assert used < 0.25, f"closed, but it used {used:.2f} s of processor time in 5 s"
print(f"ok  rests while closed ({used:.2f} s in 5 s)")
P
defaults delete "bt-test-$$" 2>/dev/null || true
python3 - "$temp/probe.json" "$temp/dropped.json" <<'P'
import json, sys
got = json.loads(open(sys.argv[1]).read().strip().splitlines()[-1])
page = got["page"] if isinstance(got["page"], dict) else json.loads(got["page"])
desktop_icons = -2147483603
assert desktop_icons < got["level"] < 0, got
assert got["behavior"] & 1 and got["behavior"] & 16 and got["behavior"] & 64, got  # every space, stationary, not in the window cycle
assert got["policy"] == 1 and got["canBecomeKey"] is False, got
assert got["width"] == 460 and got["height"] == page["height"], (got["height"], page["height"])  # the window is as tall as its page
assert page["names"] == ["Ultra", "Pro", "Codex", "Muse", "Gemini"] and page["weeks"] == [9, 52, 85, None, None], page
assert page["prefs"] == "kept", page
assert page["receipt"]["to"] - page["receipt"]["from"] == 29 * 86400 and page["receipt"]["accounts"] == {} and page["refused"], page  # February 2020
assert page["note"]["paper"] == "#f5b8c8" and page["note"]["torn"] is True and got["type"] == "BarTab Narrow", got  # what a note is printed on, and in
assert got["bars"] == [9, 52, 85, None, None] and got["low"] is True and got["icon"] is True and got["sharing"] == 0, got
down = json.loads(open(sys.argv[2]).read().strip().splitlines()[-1])
assert down["height"] == json.loads(down["page"])["height"], down
assert down["level"] > 24 and down["behavior"] & 256 and down["behavior"] & 1 and down["canBecomeKey"] is False, down  # over the menu bar, also over full screen apps
assert page["granted"] and not page["example"] and page["rows"] == ["Example session 1"], page
print("ok  window and page")
P
