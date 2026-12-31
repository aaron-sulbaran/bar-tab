import Foundation

enum Place {
    static func dropped(icon: NSRect?, size: NSSize, screen: NSRect) -> NSPoint {
        guard let icon, screen.contains(NSPoint(x: icon.midX, y: icon.midY)) else {
            return corner("top_right", size: size, in: screen, margin: 16)!
        }
        let x = min(max(screen.minX + 8, icon.midX - size.width / 2), screen.maxX - size.width - 8)
        return NSPoint(x: x, y: icon.minY - size.height - 6)
    }

    static func snapped(_ frame: NSRect, in screen: NSRect) -> NSRect {
        func snap(_ v: CGFloat, _ low: CGFloat, _ high: CGFloat) -> CGFloat {
            v <= low + 24 ? low : v >= high - 24 ? high : v
        }
        let bounds = screen.insetBy(dx: 16, dy: 16)
        return NSRect(x: snap(frame.minX, bounds.minX, bounds.maxX - frame.width),
                      y: snap(frame.minY, bounds.minY, bounds.maxY - frame.height), width: frame.width, height: frame.height)
    }

    static func corner(_ anchor: String, size: NSSize, in screen: NSRect, margin: CGFloat) -> NSPoint? {
        let box = screen.insetBy(dx: margin, dy: margin)
        let right = box.maxX - size.width, top = box.maxY - size.height
        switch anchor {
        case "top_left": return NSPoint(x: box.minX, y: top)
        case "top_right": return NSPoint(x: right, y: top)
        case "bottom_left": return box.origin
        case "bottom_right": return NSPoint(x: right, y: box.minY)
        default: return nil
        }
    }

    static func resized(_ frame: NSRect, height: CGFloat, in screen: NSRect) -> NSRect {
        guard height.isFinite else { return frame }
        let limit = frame.maxY - screen.minY - 8
        let wanted = min(max(height.rounded(.up), 200), max(limit, 200))
        return NSRect(x: frame.minX, y: frame.maxY - wanted, width: frame.width, height: wanted)
    }

    static func restored(_ origin: NSPoint?, size: NSSize, screens: [NSRect]) -> NSPoint? {
        guard let first = screens.first else { return nil }
        if let origin {
            let center = NSPoint(x: origin.x + size.width / 2, y: origin.y + size.height / 2)
            if screens.contains(where: { $0.contains(center) }) { return origin }
        }
        return corner("top_right", size: size, in: first, margin: 16)
    }
}

enum Outside {
    // A screenshot tool lays a layer over a whole screen and the drag lands on it. That is not a click away.
    static func isCover(layer: Int, size: NSSize, screens: [NSSize]) -> Bool {
        layer > 0 && screens.contains { size.width >= $0.width && size.height >= $0.height }
    }
}

enum Preferences {
    static func clean(_ text: String) -> String? {
        guard text.utf8.count <= 20_000,
              let object = try? JSONSerialization.jsonObject(with: Data(text.utf8)),
              object is [String: Any] else { return nil }
        return text
    }
}

enum Picture {
    static func png(_ text: String) -> Data? {
        guard let data = Data(base64Encoded: text), data.count <= 20_000_000,
              data.starts(with: [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]) else { return nil }
        return data
    }

    static func name(_ raw: String) -> String {
        var text = raw
        if text.lowercased().hasSuffix(".png") { text = String(text.dropLast(4)) }
        var kept = ""
        for character in text where character.isLetter || character.isNumber || " ,-.".contains(character) {
            if character == ".", kept.last == "." { continue }
            kept.append(character)
        }
        while let first = kept.first, first == " " || first == "." { kept.removeFirst() }
        while let last = kept.last, last == " " || last == "." { kept.removeLast() }
        return (kept.isEmpty ? "Bar Tab" : kept) + ".png"
    }
}

enum Post {
    static func url(_ text: String) -> URL? {
        let base = "https://x.com/intent/post"
        let trimmed = String(text.prefix(280))
        guard !trimmed.isEmpty else { return URL(string: base) }
        let hex = Array("0123456789ABCDEF")
        var encoded = ""
        for byte in trimmed.utf8 {
            if (65...90).contains(byte) || (97...122).contains(byte) || (48...57).contains(byte)
                || "-._~".utf8.contains(byte) {
                encoded.append(Character(UnicodeScalar(byte)))
            } else {
                encoded += "%\(hex[Int(byte >> 4)])\(hex[Int(byte & 0xF)])"
            }
        }
        return URL(string: base + "?text=" + encoded)
    }
}

enum Links {
    static func allowed(_ link: String) -> URL? {
        let prefix = "claude://claude.ai/epitaxy/local_"
        guard link.hasPrefix(prefix), link.count > prefix.count,
              link.dropFirst(prefix.count).allSatisfy({ "0123456789abcdef-".contains($0) }) else { return nil }
        return URL(string: link)
    }
}

struct MenuEntry {
    let label: String, checked: Bool, path: [Int], children: [MenuEntry]
    static func read(_ items: [[String: Any]], dropped: Bool = false, parent: [Int] = []) -> [MenuEntry] {
        items.enumerated().compactMap { index, item in
            guard let label = item["label"] as? String, !label.isEmpty,
                  item["type"] as? String != "separator",
                  !parent.isEmpty || (!["Keep on top", "Show on every desktop", "Hide"].contains(label)
                                      && !(dropped && label == "Move to"))
            else { return nil }
            let path = parent + [index]
            return MenuEntry(label: label, checked: item["checked"] as? Bool ?? false, path: path,
                             children: read(item["submenu"] as? [[String: Any]] ?? [], parent: path))
        }
    }
}

enum Bars {
    static func height(_ percent: Int?, of height: CGFloat) -> CGFloat {
        guard let percent, percent > 0 else { return 0 }
        return max(1, (CGFloat(percent) * height / 100).rounded())
    }
}

enum Pause: String {
    case hour, tomorrow, forever
    func end(from now: Date, _ clock: Calendar) -> Date {
        switch self {
        case .hour: return now + 3600
        case .tomorrow: return clock.nextDate(after: now, matching: DateComponents(hour: 6), matchingPolicy: .nextTime)!
        case .forever: return .distantFuture
        }
    }
}

enum Fresh {
    static func due(age: Int?, configured: Bool, resting: Bool, sinceLast: Int) -> Bool {
        guard configured, sinceLast >= 55 else { return false }
        guard let age, age >= 0 else { return true }  // below zero: the clock was set back
        return age > (resting ? 600 : 90)
    }
}

enum Login {
    enum State: String { case on, off, blocked }  // blocked: switched off in System Settings
    enum Step { case none, register, keep, forget }
    /// The second way to open at login: a launch agent, for when macOS refuses the first one (see setLogin).
    static let label = "com.aaronsulbaran.bar-tab.login"
    static func agent(_ path: String) -> [String: Any] {
        ["Label": label, "ProgramArguments": ["/usr/bin/open", path, "--args", "--at-login"], "RunAtLoad": true, "LimitLoadToSessionType": "Aqua",
         "AssociatedBundleIdentifiers": ["com.aaronsulbaran.bar-tab"]]
    }
    static func opens(_ agent: [String: Any]?, _ path: String) -> Bool { (agent?["ProgramArguments"] as? [String])?.dropFirst().first == path }
    /// `removed`: macOS knew the app at login once, and does not any more.
    static func step(wish: Bool?, state: State, updated: Bool, placed: Bool, setUp: Bool, removed: Bool = false) -> Step {
        if state == .on { return wish == true ? .none : .keep }
        if state == .blocked { return wish == false ? .none : .forget }  // their no counts for every later version too
        guard placed else { return .none }
        switch wish {
        case nil: return removed ? .forget : setUp ? .register : .none
        case true?: return updated ? .register : .forget
        case false?: return .none
        }
    }
    /// A path outside Applications may be gone tomorrow, or be the copy macOS runs a downloaded app from.
    static func placed(_ path: String, in folders: [String]) -> Bool { folders.contains { path.hasPrefix($0 + "/") } }
}

enum Trouble {
    static func words(python: Bool, error: String) -> String {
        if !python { return "Python is gone from this Mac, so nothing is counted" }
        if error.contains("disk is full") || error.contains("No space left") { return "The disk is full, so nothing is counted" }
        if error.contains("malformed") || error.contains("not a database") { return "The saved counts are damaged, so nothing is counted" }
        if error.contains("accounts.json cannot be used") { return "The list of agents is damaged. Choose them again in Settings" }
        return "The last count failed. Bar Tab tries again every minute"
    }
}

enum Shortcut: String {
    case t, b, off
    init(_ text: String?) { self = text.flatMap(Shortcut.init(rawValue:)) ?? .t }
}

enum Python {
    static func path(tools: Bool, works: (String) -> Bool) -> String? {
        for candidate in ["/opt/homebrew/bin/python3", "/usr/local/bin/python3"] where works(candidate) {
            return candidate
        }
        return tools && works("/usr/bin/python3") ? "/usr/bin/python3" : nil
    }

    static func search(home: String, nodes: [String]) -> String {
        func version(_ text: String) -> [Int] {
            text.split(separator: ".").map { Int($0.filter { $0.isNumber }) ?? 0 }
        }
        let newest = nodes.max { a, b in
            let x = version(a), y = version(b)
            for i in 0..<max(x.count, y.count) where (i < x.count ? x[i] : 0) != (i < y.count ? y[i] : 0) {
                return (i < x.count ? x[i] : 0) < (i < y.count ? y[i] : 0)
            }
            return false
        }
        var parts = ["\(home)/.local/bin", "/opt/homebrew/bin", "/usr/local/bin",
                     "\(home)/.bun/bin", "\(home)/.volta/bin", "\(home)/.npm-global/bin"]
        if let newest { parts.append("\(home)/.nvm/versions/node/\(newest)/bin") }
        return (parts + ["/usr/bin", "/bin", "/usr/sbin", "/sbin"]).joined(separator: ":")
    }
}

enum Paste {
    /// Only X's own box for a new post, never a message, a reply or a search.
    static func ready(role: String?, url: String?, before: String?) -> Bool {
        guard role == "AXTextArea", let url, url != before, let page = URL(string: url), page.scheme == "https",
              let host = page.host, ["x.com", "www.x.com", "twitter.com"].contains(host), page.query?.contains("in_reply_to") != true else { return false }
        return ["/intent/post", "/intent/tweet", "/compose/post", "/compose/tweet"].contains(page.path)
    }
}

struct Note: Equatable {
    enum Kind: String { case low, back, turn, done }
    let text: String, kind: Kind, account: String
    var more = 0
}

enum Mark {
    /// How bright each of the nine squares is, step by step. The last step stays. The walk is that of `drawMarks` in the page.
    static func steps(_ kind: Note.Kind) -> [[Float]] {
        let pale: Float = 0.18
        func rows(_ count: Int) -> [Float] { (0..<9).map { $0 >= 9 - count * 3 ? 1 : pale } }  // lit from the bottom
        switch kind {
        case .low: return [rows(1)]
        case .back: return (0...3).map(rows)
        case .turn, .done:
            let ring = [0, 1, 2, 5, 8, 7, 6, 3], tail: [Float] = [1, 0.62, 0.36]
            let walk = (0..<8).map { step in
                (0..<9).map { i in
                    guard let place = ring.firstIndex(of: i) else { return pale }
                    let behind = (step - place + 8) % 8
                    return behind < tail.count ? tail[behind] : pale
                }
            }
            return walk + [(0..<9).map { $0 == 4 ? 0.8 : pale }]
        }
    }
}

struct Inbox {
    private var pending: [(note: Note, date: Date)] = []
    private var last = Date.distantPast
    mutating func clear() { pending.removeAll() }
    mutating func add(_ messages: [Note], at now: Date) {
        for message in messages {
            pending.removeAll { $0.note.text == message.text }
            pending.append((message, now))
        }
    }
    mutating func next(at now: Date, held: @autoclosure () -> Bool) -> Note? {
        pending.removeAll { now.timeIntervalSince($0.date) > 14400 }
        guard var newest = pending.last?.note, now.timeIntervalSince(last) >= 180, !held() else { return nil }
        last = now
        newest.more = pending.count - 1
        clear()
        return newest
    }
}
