// Acceptance tests for Logic.swift. Written before the app; the app is made to fit them, not the other way around.
import AppKit

var failed = 0
func check<T: Equatable>(_ got: T, _ want: T, _ what: String) {
    if got == want { print("ok  " + what) } else { failed += 1; print("NOT \(what): got \(got), want \(want)") }
}

let size = NSSize(width: 362, height: 366)
let screen = NSRect(x: 0, y: 80, width: 1512, height: 870)  // a visible frame: above the Dock, below the menu bar
func at(_ x: CGFloat, _ y: CGFloat) -> NSRect { NSRect(origin: NSPoint(x: x, y: y), size: size) }

check(Place.snapped(at(30, 400), in: screen).origin, NSPoint(x: 16, y: 400), "snaps to the left margin only")
check(Place.snapped(at(1120, 575), in: screen).origin, NSPoint(x: 1134, y: 568), "snaps into the top right corner")
check(Place.snapped(at(-5, 70), in: screen).origin, NSPoint(x: 16, y: 96), "comes back from over the edge")
check(Place.snapped(at(500, 300), in: screen).origin, NSPoint(x: 500, y: 300), "stays free in the middle")
check(Place.snapped(at(41, 300), in: screen).origin, NSPoint(x: 41, y: 300), "25 points away is too far to snap")

check(Place.corner("top_right", size: size, in: screen, margin: 16), NSPoint(x: 1134, y: 568), "top right")
check(Place.corner("bottom_left", size: size, in: screen, margin: 16), NSPoint(x: 16, y: 96), "bottom left")
check(Place.corner("top_left", size: size, in: screen, margin: 0), NSPoint(x: 0, y: 584), "top left, no margin")
check(Place.corner("middle", size: size, in: screen, margin: 16), nil, "an unknown corner")

let second = NSRect(x: 1512, y: 0, width: 1920, height: 1055)
check(Place.restored(NSPoint(x: 2000, y: 300), size: size, screens: [screen, second]), NSPoint(x: 2000, y: 300), "a place on the second screen")
check(Place.restored(NSPoint(x: 2000, y: 300), size: size, screens: [screen]), NSPoint(x: 1134, y: 568), "that screen is gone: top right of the first")
check(Place.restored(nil, size: size, screens: [screen]), NSPoint(x: 1134, y: 568), "nothing remembered: top right")
check(Place.restored(NSPoint(x: 1400, y: 300), size: size, screens: [screen]), NSPoint(x: 1134, y: 568), "mostly off the screen: top right")
check(Place.restored(NSPoint(x: 0, y: 80), size: size, screens: []), nil, "no screen at all")

check(Links.allowed("claude://claude.ai/epitaxy/local_1a2b-3c")?.absoluteString, "claude://claude.ai/epitaxy/local_1a2b-3c", "a session link")
for bad in ["https://claude.ai", "file:///etc/passwd", "claude://claude.ai/epitaxy/local_", "claude://claude.ai/epitaxy/local_ab\n", "claude://claude.ai/epitaxy/local_ab/../x",
            "claude://claude.ai/epitaxy/local_ab?x=1", "claude://evil.com/epitaxy/local_ab", " claude://claude.ai/epitaxy/local_ab", "-a Calculator", ""] {
    check(Links.allowed(bad) == nil, true, "refuses \(bad.debugDescription)")
}

let page: [[String: Any]] = [
    ["label": "Keep on top", "type": "checkbox", "checked": true], ["label": "Show on every desktop", "type": "checkbox"],
    ["label": "Move to", "submenu": [["label": "Top left"], ["label": "Hide"]]], ["label": "Play a show"],
    ["label": "Messages and shows", "type": "checkbox", "checked": true], ["label": "Hide"], ["type": "separator"], ["nonsense": 1]]
let items = MenuEntry.read(page)
check(items.map(\.label), ["Move to", "Play a show", "Messages and shows"], "the items that mean something here")
check(items.map(\.checked), [false, false, true], "checkboxes")
check(items.map(\.path), [[2], [3], [4]], "each keeps its place in the page's own menu")
check(items[0].children.map(\.label), ["Top left", "Hide"], "a submenu is left alone")
check(items[0].children.map(\.path), [[2, 0], [2, 1]], "paths into the submenu")

check(MenuEntry.read(page, dropped: true).map(\.label), ["Play a show", "Messages and shows"], "no \"Move to\" while it hangs from the menu bar")
check(MenuEntry.read(page, dropped: true).map(\.path), [[3], [4]], "and the paths still hold")

// Where it hangs: centered under the icon, 6 points below it, 8 points from the sides of the screen.
let whole = NSRect(x: 0, y: 0, width: 1512, height: 982)
check(Place.dropped(icon: NSRect(x: 800, y: 950, width: 30, height: 32), size: size, screen: whole), NSPoint(x: 634, y: 578), "under the icon")
check(Place.dropped(icon: NSRect(x: 1450, y: 950, width: 30, height: 32), size: size, screen: whole), NSPoint(x: 1142, y: 578), "near the right side")
check(Place.dropped(icon: nil, size: size, screen: whole), NSPoint(x: 1134, y: 600), "no icon in sight: 16 points from the top right")
check(Place.dropped(icon: NSRect(x: 800, y: 990, width: 30, height: 32), size: size, screen: whole), NSPoint(x: 1134, y: 600), "the icon is hidden above the screen")

check([nil, 0, 1, 50, 100].map { Bars.height($0, of: 12) }, [0, 0, 1, 6, 12], "bar heights: whole points, and 1% still shows")

var clock = Calendar(identifier: .gregorian); clock.timeZone = TimeZone(identifier: "America/Chicago")!
func time(_ text: String) -> Date { let f = ISO8601DateFormatter(); return f.date(from: text + "-06:00")! }
check(Pause.hour.end(from: time("2026-12-27T13:00:00"), clock), time("2026-12-27T14:00:00"), "one hour")
check(Pause.tomorrow.end(from: time("2026-12-27T13:00:00"), clock), time("2026-12-28T06:00:00"), "until tomorrow is 6 in the morning")
check(Pause.tomorrow.end(from: time("2026-12-28T02:30:00"), clock), time("2026-12-28T06:00:00"), "also late at night")
check(Pause.forever.end(from: time("2026-12-27T13:00:00"), clock), .distantFuture, "until turned back on")

let noon = time("2026-12-27T12:00:00")
func note(_ text: String, more: Int = 0) -> Note { Note(text: text, kind: .turn, account: "codex", more: more) }
var inbox = Inbox()
check(inbox.next(at: noon, held: false), nil, "nothing to say")
inbox.add([note("a")], at: noon)
check(inbox.next(at: noon, held: false), note("a", more: 0), "the first note comes at once")
inbox.add([note("b")], at: noon + 60); inbox.add([note("c")], at: noon + 90)
check(inbox.next(at: noon + 179, held: false), nil, "never two within three minutes")
check(inbox.next(at: noon + 180, held: false), note("c", more: 1), "then the newest, with a count")
check(inbox.next(at: noon + 900, held: false), nil, "each is told once")
inbox.add([note("d"), note("e"), note("d")], at: noon + 1000)
check(inbox.next(at: noon + 1000, held: true), nil, "held")
check(inbox.next(at: noon + 5000, held: false), note("d", more: 1), "one summary afterward, without repeats")
inbox.add([note("old")], at: noon + 6000); inbox.add([note("new")], at: noon + 20000)
check(inbox.next(at: noon + 20401, held: false), note("new", more: 0), "older than four hours is dropped")
let refill = Note(text: "a", kind: .back, account: "muse")
inbox.add([note("b"), refill], at: noon + 30000)
check(inbox.next(at: noon + 30000, held: false), Note(text: "a", kind: .back, account: "muse", more: 1), "the kind and the account of the newest")

func lit(_ kind: Note.Kind) -> [[Int]] { Mark.steps(kind).map { step in step.indices.filter { step[$0] > 0.7 } } }
check(lit(.turn), [[0], [1], [2], [5], [8], [7], [6], [3], [4]], "once round, then at rest in the middle")
check(lit(.done), lit(.turn), "finished looks the same")
check(lit(.low), [[6, 7, 8]], "running low: only the bottom row, and it does not move")
check(lit(.back), [[], [6, 7, 8], [3, 4, 5, 6, 7, 8], Array(0..<9)], "refilled: from the bottom to the top")

let screens = [NSSize(width: 1710, height: 1107), NSSize(width: 2560, height: 1440)]
check(Outside.isCover(layer: 2147483628, size: screens[1], screens: screens), true, "a screenshot layer over a whole screen")
check(Outside.isCover(layer: 0, size: screens[0], screens: screens), false, "a maximized window is a click away")
check(Outside.isCover(layer: 101, size: NSSize(width: 300, height: 500), screens: screens), false, "an open menu is a click away")

// The window takes the page's height and keeps its top edge.
let card = NSRect(x: 600, y: 300, width: 460, height: 600)
check(Place.resized(card, height: 740, in: whole), NSRect(x: 600, y: 160, width: 460, height: 740), "taller, same top edge")
check(Place.resized(card, height: 420.4, in: whole), NSRect(x: 600, y: 479, width: 460, height: 421), "whole points, rounded up")
check(Place.resized(card, height: 5000, in: whole), NSRect(x: 600, y: 8, width: 460, height: 892), "never below the screen, 8 points stay free")
check(Place.resized(card, height: 10, in: whole), NSRect(x: 600, y: 700, width: 460, height: 200), "never a sliver")
check(Place.resized(card, height: .nan, in: whole), card, "a wrong number changes nothing")

check(Preferences.clean(#"{"paper":"pink"}"#), #"{"paper":"pink"}"#, "preferences are kept as they are")
for bad in ["", "[1]", "null", "{", "\"a\"", "{\"a\":\"" + String(repeating: "x", count: 20_000) + "\"}"] {
    check(Preferences.clean(bad), nil, "not preferences: \(bad.prefix(12).debugDescription)")
}

let dot = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
check(Picture.png(dot)?.count, 70, "a picture")
for bad in ["", "%%%", "aGVsbG8=", "data:image/png;base64," + dot] { check(Picture.png(bad), nil, "not a picture: \(bad.prefix(12).debugDescription)") }
check(Picture.name("Bar Tab, last week"), "Bar Tab, last week.png", "a file name")
check(Picture.name("../a/b:c\n.png"), "abc.png", "without anything a path could use")
check(Picture.name("..."), "Bar Tab.png", "and never empty")

check(Post.url("My week & more #tab + 50%")?.absoluteString, "https://x.com/intent/post?text=My%20week%20%26%20more%20%23tab%20%2B%2050%25", "the composer on X")
check(Post.url("")?.absoluteString, "https://x.com/intent/post", "no words, no question")
check(Post.url(String(repeating: "a", count: 900))?.absoluteString.count, "https://x.com/intent/post?text=".count + 280, "no longer than a post")

// The app reads the logs by itself when nothing else keeps the numbers fresh.
check(Fresh.due(age: nil, configured: false, resting: false, sinceLast: 999), false, "nobody chose an account yet")
check(Fresh.due(age: nil, configured: true, resting: false, sinceLast: 999), true, "chosen, never read")
check([60, 90, 91].map { Fresh.due(age: $0, configured: true, resting: false, sinceLast: 999) }, [false, false, true], "older than 90 seconds")
check([91, 600, 601].map { Fresh.due(age: $0, configured: true, resting: true, sinceLast: 999) }, [false, false, true], "nobody at the Mac: every ten minutes")
check([54, 55].map { Fresh.due(age: 999, configured: true, resting: false, sinceLast: $0) }, [false, true], "a run that failed is not repeated at once")

check(Fresh.due(age: -7200, configured: true, resting: false, sinceLast: 999), true, "the clock was set back")

// Opening at login. macOS answers "not found" for an app that never registered, which is .off here.
func login(_ wish: Bool?, _ state: Login.State, updated: Bool = false, placed: Bool = true, setUp: Bool = true) -> Login.Step {
    Login.step(wish: wish, state: state, updated: updated, placed: placed, setUp: setUp)
}
check(login(nil, .off), .register, "set up before it was ever asked: once")
check(login(nil, .off, setUp: false), .none, "the setup asks first")
check(login(nil, .on), .keep, "switched on in 1.3: that wish is kept, so taking it out later counts")
check(login(true, .on), .none, "nothing to do")
let agent = Login.agent("/Applications/Bar Tab.app")
check(agent["ProgramArguments"] as? [String], ["/usr/bin/open", "/Applications/Bar Tab.app", "--args", "--at-login"], "the second way opens this copy, quietly")
check(agent["RunAtLoad"] as? Bool, true, "at login")
check(agent["AssociatedBundleIdentifiers"] as? [String], ["com.aaronsulbaran.bar-tab"], "System Settings knows whose it is")
check(agent["KeepAlive"] == nil, true, "and never again after Quit")
check(Login.opens(agent, "/Applications/Bar Tab.app"), true, "it is this copy's")
check(Login.opens(agent, "/home/a/Applications/Bar Tab.app"), false, "another folder's file does not count")
check(Login.opens(nil, "/Applications/Bar Tab.app"), false, "no file")
check(Login.step(wish: nil, state: .off, updated: true, placed: true, setUp: true, removed: true), .forget, "switched on and off again in 1.3")
check(login(true, .off, updated: true), .register, "a new version was put in its place, and macOS lost it")
check(login(true, .off), .forget, "taken out of the list in System Settings")
check([login(true, .blocked, updated: true), login(nil, .blocked)], [.forget, .forget], "switched off in System Settings: a later version leaves it off, wherever it lies")
check(login(false, .blocked), .none, "that is known already")
check(login(false, .on), .keep, "switched on again in System Settings")
check([login(false, .off, updated: true), login(false, .off)], [.none, .none], "nobody wants it")
check([login(nil, .off, placed: false), login(true, .off, updated: true, placed: false), login(true, .off, placed: false)], [.none, .none, .none], "not from Downloads, or its own copy of it")
let homes = ["/Applications", "/home/a/Applications"]
check(["/Applications/Bar Tab.app", "/home/a/Applications/Bar Tab.app", "/home/a/Applications/Tools/Bar Tab.app"].map { Login.placed($0, in: homes) }, [true, true, true], "in Applications")
check(["/home/a/Downloads/Bar Tab.app", "/private/var/folders/x/AppTranslocation/1/d/Bar Tab.app", "/Applications2/Bar Tab.app"].map { Login.placed($0, in: homes) }, [false, false, false], "anywhere else")

// A count that fails says why, in words.
check(Trouble.words(python: false, error: ""), "Python is gone from this Mac, so nothing is counted", "no Python")
check(Trouble.words(python: true, error: "sqlite3.OperationalError: database or disk is full"), "The disk is full, so nothing is counted", "full")
check(Trouble.words(python: true, error: "OSError: [Errno 28] No space left on device: '/home/a/x'"), "The disk is full, so nothing is counted", "full, said by the system")
check(Trouble.words(python: true, error: "sqlite3.DatabaseError: database disk image is malformed"), "The saved counts are damaged, so nothing is counted", "damaged")
check(Trouble.words(python: true, error: "accounts.json cannot be used, so nothing was counted. Choose the accounts again"), "The list of agents is damaged. Choose them again in Settings", "a broken list")
check(Trouble.words(python: true, error: "KeyError: 'secret-project'"), "The last count failed. Bar Tab tries again every minute", "anything else, without what it said")

check(["t", "b", "off", "x", ""].map { Shortcut($0) }, [.t, .b, .off, .t, .t], "an unknown shortcut is the usual one")

let some: Set = ["/usr/local/bin/python3", "/usr/bin/python3"]
check(Python.path(tools: false) { _ in true }, "/opt/homebrew/bin/python3", "Homebrew's Python first")
check(Python.path(tools: true) { some.contains($0) }, "/usr/local/bin/python3", "then the one from python.org")
check(Python.path(tools: true) { $0 == "/usr/bin/python3" }, "/usr/bin/python3", "then Apple's")
check(Python.path(tools: false) { $0 == "/usr/bin/python3" }, nil, "without Apple's tools that one only opens an installer")
check(Python.search(home: "/home/a", nodes: ["v9.1.0", "v24.2.0", "v22.0.0"]).split(separator: ":").map(String.init),
      ["/home/a/.local/bin", "/opt/homebrew/bin", "/usr/local/bin", "/home/a/.bun/bin", "/home/a/.volta/bin", "/home/a/.npm-global/bin",
       "/home/a/.nvm/versions/node/v24.2.0/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"], "where the tools are looked for")
check(Python.search(home: "/home/a", nodes: []).contains("nvm"), false, "no nvm, no folder of it")

// Command V is pressed only for the composer on X.
func ready(_ role: String?, _ url: String?, before: String? = nil) -> Bool { Paste.ready(role: role, url: url, before: before) }
check(["https://x.com/intent/post?text=a", "https://x.com/compose/post", "https://twitter.com/intent/tweet", "https://www.x.com/intent/post"].map { ready("AXTextArea", $0) },
      [true, true, true, true], "the box for a new post")
check(["/messages/1-2", "/i/grok", "/settings/profile", "/a/status/1", "/home", "/search", ""].map { ready("AXTextArea", "https://x.com" + $0) },
      [false, false, false, false, false, false, false], "no other box on X")
check(["https://x.com.evil.org/intent/post", "https://notx.com/intent/post", "http://x.com/intent/post", "file:///x.com/intent/post", "x.com", "", nil].map { ready("AXTextArea", $0) },
      [false, false, false, false, false, false, false], "no box anywhere else, or on a page without an address")
check(["AXTextField", "AXWebArea", "AXButton", nil].map { ready($0, "https://x.com/intent/post") }, [false, false, false, false], "the sign-in page, or nothing in focus")
check(ready("AXTextArea", "https://x.com/intent/tweet?in_reply_to=123"), false, "a reply")
check(ready("AXTextArea", "https://x.com/compose/post", before: "https://x.com/compose/post"), false, "a post that was open before is somebody's draft")

exit(failed == 0 ? 0 : 1)
