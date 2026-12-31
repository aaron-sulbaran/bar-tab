import JavaScriptCore

final class Usage {
    let path: String
    private let context = JSContext()!
    private var modified: Date?
    private var lastNow: TimeInterval?
    private(set) var names: [String] = []
    private(set) var bars: [Int?] = []
    private(set) var blocked: [Bool] = []  // has some of the week, but nothing for the next hours
    var low: Bool { bars.contains { ($0 ?? 100) <= 15 } }
    var date: Date? { (try? FileManager.default.attributesOfItem(atPath: path))?[.modificationDate] as? Date }

    init(page: URL, path: String) {
        self.path = path
        let html = try! String(contentsOf: page, encoding: .utf8)
        let script = html[html.range(of: #"<script id="logic">"#)!.upperBound...]
        context.evaluateScript(String(script[..<script.range(of: "</script>")!.lowerBound]))
        names = context.evaluateScript("typeof ACCOUNTS === 'undefined' ? [] : ACCOUNTS.map(a => Array.isArray(a) ? a[1] : a.name)")?.toArray() as? [String] ?? []
        context.evaluateScript("""
            let previous = null;
            function read(text, now) {
              const data = text === null ? previous : JSON.parse(text);
              const shown = view(data ?? {running: [], accounts: {}}, now).accounts;
              const bars = shown.map(a => a.week), names = shown.map(a => a.name);
              if (text !== null && (!data || bars.some(n => n !== null && !Number.isFinite(n)))) throw Error();
              const before = previous;
              previous = data;  // first, so that one bad comparison never stops the next ones
              const messages = before && text !== null ? notes(before, data, now) : [];
              return {bars, messages, names, blocked: shown.map(a => a.week > 0 && a.five === 0)};
            }
            """)
    }

    private func apply(_ result: JSValue) {
        bars = result.forProperty("bars").toArray().map { $0 as? Int }
        blocked = result.forProperty("blocked")?.toArray() as? [Bool] ?? []
        if let list = result.forProperty("names")?.toArray() as? [String] { names = list }
    }

    func setPrefs(_ text: String?) {
        if context.evaluateScript("typeof setPrefs")?.toString() == "function" {
            _ = context.objectForKeyedSubscript("setPrefs").call(withArguments: [text ?? NSNull()])
        }
        let read = context.objectForKeyedSubscript("read")!
        let result = read.call(withArguments: [NSNull(), lastNow ?? Date().timeIntervalSince1970])!
        if !result.isUndefined { apply(result) }
    }

    func update(_ now: Date) -> [Note] {
        lastNow = now.timeIntervalSince1970
        var text: Any = NSNull()
        if let stamp = date, stamp != modified, let raw = try? String(contentsOfFile: path, encoding: .utf8) {
            text = raw; modified = stamp
        }
        let read = context.objectForKeyedSubscript("read")!
        var result = read.call(withArguments: [text, now.timeIntervalSince1970])!
        if result.isUndefined { result = read.call(withArguments: [NSNull(), now.timeIntervalSince1970]) }
        apply(result)
        return (result.forProperty("messages")?.toArray() as? [[String: Any]] ?? []).compactMap { said in
            guard let text = said["text"] as? String, let kind = Note.Kind(rawValue: said["kind"] as? String ?? "") else { return nil }
            return Note(text: text, kind: kind, account: said["account"] as? String ?? "")
        }
    }
}
