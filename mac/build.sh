#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
export TMPDIR="${TMPDIR:-$PWD/../.tmp}"
export CLANG_MODULE_CACHE_PATH="${CLANG_MODULE_CACHE_PATH:-$PWD/../.tmp/modules}"
[[ -d "$TMPDIR" ]] || mkdir -p "$TMPDIR"
[[ -d "$CLANG_MODULE_CACHE_PATH" ]] || mkdir -p "$CLANG_MODULE_CACHE_PATH"
temp="$(mktemp -d "$TMPDIR/icon.XXXXXX")"
trap 'rm -rf "$temp"' EXIT

app="build/Bar Tab.app"
resources="$app/Contents/Resources"
rm -rf "$resources"  # nothing from an older build gets signed
mkdir -p "$resources" "$app/Contents/MacOS"
cp Info.plist "$app/Contents/"
cp ../app/widget.html ../app/type/BarTab-Narrow.ttf "$resources/"  # the page has its own copy inside, this one is for the notes
cp ../collector.py ../running.py "$resources/"
mkdir -p "$resources/agents"
cp ../agents/*.py "$resources/agents/"
flags=(-O -warnings-as-errors -swift-version 6 -target arm64-apple-macosx13.0 -module-cache-path "$CLANG_MODULE_CACHE_PATH")
# CoreAudioTypes is a headers-only framework in the Command Line Tools SDK.
swiftc "${flags[@]}" -whole-module-optimization -Xfrontend -disable-autolink-framework -Xfrontend CoreAudioTypes \
    Sources/{Logic,Usage,Panel,Bridge,Status,Menu,Presence,NotePanel,Collector,Paste,main}.swift -o "$app/Contents/MacOS/Bar Tab"
swiftc "${flags[@]}" -parse-as-library Sources/Icon.swift -o "$temp/icon"
"$temp/icon" "$temp/BarTab.iconset"
iconutil -c icns -o "$resources/BarTab.icns" "$temp/BarTab.iconset"
codesign --force --sign "${BAR_TAB_SIGN:--}" "$app"
