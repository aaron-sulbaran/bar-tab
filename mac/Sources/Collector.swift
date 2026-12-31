import Foundation

private final class RunBox: @unchecked Sendable {
    let process = Process()
    private let lock = NSLock()
    private var flag = false
    var timedOut: Bool { lock.lock(); defer { lock.unlock() }; return flag }
    private var said = Data()
    /// What went wrong, in the program's own words.
    var error: String {
        get { lock.lock(); defer { lock.unlock() }; return String(decoding: said.suffix(2000), as: UTF8.self) }
    }
    func hear(_ data: Data) { lock.lock(); said = data; lock.unlock() }
    func timeout() {
        guard process.isRunning else { return }
        lock.lock(); flag = true; lock.unlock()
        process.terminate()
    }
}

struct RunResult: Sendable { let data: Data, status: Int32, timedOut: Bool, error: String }

final class Collector: @unchecked Sendable {
    let dataFolder: String
    private let lock = NSLock()
    private var processes: [Process] = []
    private var collecting = false
    private var last: Date?
    private var python: String?
    private var again = false, stopped = false
    private var problem: String?
    /// Why nothing is counted, until a count works again.
    var trouble: String? { lock.lock(); defer { lock.unlock() }; return problem }

    init() {
        dataFolder = ProcessInfo.processInfo.environment["AGENT_USAGE_DATA"]
            ?? NSHomeDirectory() + "/.local/share/agent-usage"
    }

    var configured: Bool {
        let files = FileManager.default
        return files.fileExists(atPath: dataFolder + "/accounts.json")
            || files.fileExists(atPath: dataFolder + "/usage.json")
    }
    var needed: Bool { !configured }
    /// Set up, but the first reading never ended.
    var unread: Bool { configured && !FileManager.default.fileExists(atPath: dataFolder + "/usage.json") }
    var lastAttempt: Date? { lock.lock(); defer { lock.unlock() }; return last }

    private func hasTools() -> Bool {
        let check = Process()
        check.executableURL = URL(fileURLWithPath: "/usr/bin/xcode-select")
        check.arguments = ["-p"]
        check.standardOutput = FileHandle.nullDevice
        check.standardError = FileHandle.nullDevice
        check.standardInput = FileHandle.nullDevice
        guard (try? check.run()) != nil else { return false }
        check.waitUntilExit()
        return check.terminationStatus == 0
    }

    func pythonPath() -> String? {
        lock.lock(); defer { lock.unlock() }
        if let python, FileManager.default.isExecutableFile(atPath: python) { return python }
        python = Python.path(tools: hasTools(), works: works)  // only a yes is remembered: the tools may be installed meanwhile
        return python
    }

    /// Python 3.8 and older cannot run the collector.
    private func works(_ path: String) -> Bool {
        guard FileManager.default.isExecutableFile(atPath: path) else { return false }
        let check = Process()
        check.executableURL = URL(fileURLWithPath: path)
        check.arguments = ["-c", "import zoneinfo, sqlite3"]
        check.standardOutput = FileHandle.nullDevice
        check.standardError = FileHandle.nullDevice
        check.standardInput = FileHandle.nullDevice
        guard (try? check.run()) != nil else { return false }
        check.waitUntilExit()
        return check.terminationStatus == 0
    }

    private func environment() -> [String: String] {
        var env = ProcessInfo.processInfo.environment
        let home = NSHomeDirectory()
        let nodes = (try? FileManager.default.contentsOfDirectory(atPath: home + "/.nvm/versions/node")) ?? []
        env["PATH"] = Python.search(home: home, nodes: nodes)
        env["PYTHONDONTWRITEBYTECODE"] = "1"  // a cache folder in the bundle would break its signature
        env["PYTHONUTF8"] = "1"
        return env
    }

    func runSync(_ args: [String], input: Data? = nil, timeout: TimeInterval) -> RunResult? {
        guard let python = pythonPath(),
              let script = Bundle.main.path(forResource: "collector", ofType: "py") else { return nil }
        let box = RunBox(), process = box.process
        let out = Pipe(), inp = Pipe()
        process.executableURL = URL(fileURLWithPath: python)
        process.arguments = [script] + args
        process.environment = environment()
        process.qualityOfService = .utility
        process.standardOutput = out
        let wrong = Pipe(), heard = DispatchSemaphore(value: 0)
        process.standardError = wrong
        process.standardInput = inp
        lock.lock(); processes.append(process); lock.unlock()
        defer { lock.lock(); processes.removeAll { $0 === process }; lock.unlock() }
        do { try process.run() } catch { return nil }
        DispatchQueue.global(qos: .utility).async { box.hear(wrong.fileHandleForReading.readDataToEndOfFile()); heard.signal() }
        let writer = inp.fileHandleForWriting
        if let input {
            DispatchQueue.global(qos: .utility).async { try? writer.write(contentsOf: input); try? writer.close() }
        } else { try? writer.close() }
        let killer = DispatchWorkItem { box.timeout() }
        DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + timeout, execute: killer)
        let data = out.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        killer.cancel()
        _ = heard.wait(timeout: .now() + 1)
        return RunResult(data: data, status: process.terminationStatus, timedOut: box.timedOut, error: box.error)
    }

    /// One older receipt, counted when somebody asks for it. The collector checks both words.
    func receiptSync(_ kind: String, _ day: String) -> Data? {
        guard let result = runSync(["receipt", kind, day], timeout: 30), !result.timedOut, result.status == 0 else { return nil }
        return result.data
    }
    func receipt(_ kind: String, _ day: String) async -> Data? {
        await Task.detached(priority: .userInitiated) { self.receiptSync(kind, day) }.value
    }

    private func accounts(in data: Data) -> [Any]? {
        guard let object = try? JSONSerialization.jsonObject(with: data),
              let dict = object as? [String: Any], let list = dict["accounts"] as? [Any] else { return nil }
        return list
    }

    /// Nothing when the search itself failed, which is not the same as finding nobody.
    func findSync(folder: String? = nil) -> Data? {
        guard pythonPath() != nil else { return Data(#"{"accounts":[],"python":false}"#.utf8) }
        guard let result = runSync(folder.map { ["find", "--folder", $0] } ?? ["find"], timeout: 60), !result.timedOut, result.status == 0,
              let list = accounts(in: result.data) else { return nil }
        return try? JSONSerialization.data(withJSONObject: ["accounts": list, "python": true] as [String: Any], options: [.sortedKeys])
    }
    func find(folder: String? = nil) async -> Data? {
        await Task.detached(priority: .utility) { self.findSync(folder: folder) }.value
    }

    private func saveSync(_ input: Data) -> String? {
        guard let result = runSync(["accounts"], input: input, timeout: 20), !result.timedOut else {
            return "Cannot save accounts"
        }
        if let object = try? JSONSerialization.jsonObject(with: result.data),
           let dict = object as? [String: Any] {
            if dict["ok"] as? Bool == true { return nil }
            if let error = dict["error"] as? String, !error.isEmpty { return error }
        }
        return "Cannot save accounts"
    }
    func save(_ input: Data) async -> String? {
        await Task.detached(priority: .utility) { self.saveSync(input) }.value
    }

    /// After a save it runs until one run began later than that save, also when somebody else's run is in the way.
    func startCollect(saved: Bool = false) {
        lock.lock()
        if saved { again = true }
        guard !collecting else { lock.unlock(); return }
        collecting = true; last = Date()
        lock.unlock()
        DispatchQueue.global(qos: .utility).async {
            while true {
                self.lock.lock(); let saved = self.again; self.again = false; self.lock.unlock()
                let result = self.runSync(["collect"], timeout: 1800), busy = result?.status == 3
                let words = result?.status == 0 || busy ? nil : Trouble.words(python: self.pythonPath() != nil, error: result?.error ?? "")
                if saved, busy { Thread.sleep(forTimeInterval: 1) }
                self.lock.lock()
                if !busy, !self.stopped { self.problem = words }
                if saved, busy { self.again = true }
                if !self.again || self.stopped { self.collecting = false; self.lock.unlock(); return }
                self.lock.unlock()
            }
        }
    }

    func progress() -> Any? {
        guard let data = try? Data(contentsOf: URL(fileURLWithPath: dataFolder + "/progress.json")),
              let object = try? JSONSerialization.jsonObject(with: data),
              let dict = object as? [String: Any] else { return nil }
        func whole(_ key: String) -> Int? {
            guard let number = dict[key] as? NSNumber,
                  String(cString: number.objCType) != "c",
                  number.doubleValue == Double(number.int64Value) else { return nil }
            return number.intValue
        }
        guard let done = whole("done"), let total = whole("total") else { return nil }
        return ["done": done, "total": total]
    }

    func stop() {
        lock.lock(); stopped = true; let running = processes; lock.unlock()
        for process in running where process.isRunning { process.terminate() }
    }
}
