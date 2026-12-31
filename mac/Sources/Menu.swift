import AppKit
import ServiceManagement

extension App {
    var login: Login.State { LoginItem.state }
    var placed: Bool {
        let folders = FileManager.default.urls(for: .applicationDirectory, in: [.localDomainMask, .userDomainMask])
        return Login.placed(Bundle.main.bundleURL.path, in: folders.map(\.path))
    }
    func configureLogin() {
        guard canLogin, placed else { return }
        LoginItem.tidy()
        // macOS keeps the entry for a place, so an app that moved to another folder counts as a new one too.
        let made = (try? FileManager.default.attributesOfItem(atPath: Bundle.main.executablePath ?? ""))?[.modificationDate] as? Date
        let build = "\(version) \(Int(made?.timeIntervalSince1970 ?? 0)) \(Bundle.main.bundleURL.path)", updated = settings.string(forKey: "build") != build
        settings.set(build, forKey: "build")
        switch Login.step(wish: settings.object(forKey: "login") as? Bool, state: login, updated: updated, placed: placed,
                          setUp: collector.configured && !collector.unread, removed: SMAppService.mainApp.status == .notRegistered) {
        case .register: setLogin(true)
        case .keep: settings.set(true, forKey: "login")
        case .forget: settings.set(false, forKey: "login")
        case .none: break
        }
    }
    func setLogin(_ on: Bool) {
        guard canLogin, !on || placed else { return }
        do {
            if on { try LoginItem.add() } else { try LoginItem.remove() }
            settings.set(on, forKey: "login")
        } catch { NSLog("Open at login failed: %@", error.localizedDescription) }
    }
    var version: String { Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "" }

    private func menu(_ entries: [MenuEntry]) -> NSMenu {
        let menu = NSMenu()
        for entry in entries {
            let item = menu.addItem(withTitle: entry.label, action: #selector(pick), keyEquivalent: "")
            item.target = self; item.state = entry.checked ? .on : .off
            item.representedObject = entry.path
            if !entry.children.isEmpty { item.submenu = self.menu(entry.children) }
        }
        return menu
    }

    @objc private func toggleLogin() {
        if login == .blocked { SMAppService.openSystemSettingsLoginItems() } else { setLogin(login == .off) }
    }
    var canLogin: Bool { suite == nil && !probing && !forcePin }
    @objc private func pick(_ item: NSMenuItem) { selected = item.representedObject as? [Int] }
    @objc func press() {
        guard let event = NSApp.currentEvent else { return toggle() }
        if event.type == .rightMouseDown || event.modifierFlags.contains(.control) { _ = popup([]) }
        else if event.timestamp != status.lastPress { status.lastPress = event.timestamp; toggle() }
    }
    func popup(_ entries: [MenuEntry]) -> [Int]? {
        guard !menuOpen else { return nil }
        menuOpen = true; selected = nil
        defer { menuOpen = false }
        let menu = menu(entries)
        if !entries.isEmpty { menu.addItem(.separator()) }
        @discardableResult func add(_ title: String, _ action: Selector?, _ on: Bool = false) -> NSMenuItem {
            let item = menu.addItem(withTitle: title, action: action, keyEquivalent: "")
            item.target = self; item.state = on ? .on : .off
            return item
        }
        if let end = pauseEnd, paused {
            let line = end == .distantFuture ? "Notifications are paused" : "Paused until " + end.formatted(date: .omitted, time: .shortened)
            add(line, nil)
            add("Resume notifications", #selector(changePause))
        } else {
            let sub = NSMenu()
            for title in ["For 1 hour", "Until tomorrow", "Until I turn them back on"] {
                let item = sub.addItem(withTitle: title, action: #selector(changePause), keyEquivalent: "")
                item.target = self; item.tag = sub.numberOfItems
            }
            add("Pause notifications", nil).submenu = sub
        }
        add("Pin to desktop", #selector(pin), pinned)
        add("Show in screen recordings", #selector(share), panel.sharingType == .readOnly)
        menu.addItem(.separator())
        add("Open when my Mac starts", canLogin && placed ? #selector(toggleLogin) : nil, canLogin && login == .on)
        menu.addItem(withTitle: "Quit Bar Tab", action: #selector(NSApplication.terminate(_:)),
                     keyEquivalent: "q").target = NSApp
        menu.popUp(positioning: nil, at: NSEvent.mouseLocation, in: nil)
        return selected
    }

    @objc private func changePause(_ sender: NSMenuItem) { pause([nil, .hour, .tomorrow, .forever][sender.tag]) }
    func pause(_ choice: Pause?) {
        settings.set(choice?.end(from: Date(), .current), forKey: "pause")
        if paused { dismissNote() }
        drawIcon(); deliver([])
    }
    @objc func pin() {
        settings.set(!pinned, forKey: "pinned")
        if !panel.dropped { wallpaper() }
    }
    @objc func share() {
        panel.sharingType = panel.sharingType == .none ? .readOnly : .none
        settings.set(panel.sharingType == .readOnly, forKey: "sharing")
        note?.sharingType = panel.sharingType
    }
}

/// Whether macOS opens this copy at login, and the two ways to make it.
enum LoginItem {
    static let file = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/LaunchAgents/\(Login.label).plist")
    static var path: String { Bundle.main.bundleURL.path }
    static var state: Login.State {
        switch SMAppService.mainApp.status {
        case .enabled: return .on
        case .requiresApproval: return .blocked
        default:  // .notFound is the answer for an app that never registered
            guard Login.opens(NSDictionary(contentsOf: file) as? [String: Any], path) else { return .off }
            return SMAppService.statusForLegacyPlist(at: file) == .requiresApproval ? .blocked : .on
        }
    }
    /// macOS ties an entry to the first build it saw, for good. A newer build in another folder is refused, and an app that
    /// Apple has not signed has nothing else to show. A launch agent has no such tie.
    static func add() throws {
        guard state == .off else { return }
        do { try SMAppService.mainApp.register(); try? FileManager.default.removeItem(at: file) }
        catch let error as NSError where error.code == kSMErrorLaunchDeniedByUser { throw error }  // a no is a no
        catch {
            NSLog("macOS refused the login item, a launch agent takes over: %@", error.localizedDescription)
            try write()
        }
    }
    private static func write() throws {
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try PropertyListSerialization.data(fromPropertyList: Login.agent(path), format: .xml, options: 0).write(to: file, options: .atomic)
    }
    /// Never both ways at once, and never an old version's file.
    static func tidy() {
        guard let old = NSDictionary(contentsOf: file) else { return }
        if SMAppService.mainApp.status == .enabled { try? FileManager.default.removeItem(at: file) }
        else if Login.opens(old as? [String: Any], path), !old.isEqual(to: Login.agent(path)) { try? write() }
    }
    static func remove() throws {
        if FileManager.default.fileExists(atPath: file.path) { try FileManager.default.removeItem(at: file) }
        if [.enabled, .requiresApproval].contains(SMAppService.mainApp.status) { try SMAppService.mainApp.unregister() }
    }
}
