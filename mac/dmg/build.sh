#!/bin/bash
# Packs the app that mac/build.sh made into build/Bar-Tab.dmg. Needs dmgbuild: python3 -m pip install dmgbuild
set -euo pipefail
cd "$(dirname "$0")"
app="../build/Bar Tab.app"; out="../build/Bar-Tab.dmg"
codesign --verify --strict "$app"
rm -f "$out"
"${DMG_PYTHON:-python3}" -m dmgbuild -s settings.py -D here="$PWD" "Bar Tab" "$out"
hdiutil verify -quiet "$out"
# The app must come out as it went in: a mark that Finder leaves on it would break its signature.
at="$(mktemp -d)"; hdiutil attach -quiet -nobrowse -readonly -mountpoint "$at" "$out"; trap 'hdiutil detach -quiet "$at" || hdiutil detach -quiet -force "$at"' EXIT
codesign --verify --strict "$at/Bar Tab.app"; diff -r "$app" "$at/Bar Tab.app"
echo "$(du -h "$out" | cut -f1 | tr -d ' ')  $out"
