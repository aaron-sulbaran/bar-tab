import AppKit
import ServiceManagement

extension App {
    func configureLogin() {
        guard canLogin, !settings.bool(forKey: "launched") else { return }
        settings.set(true, forKey: "launched")
        let folders = FileManager.default.urls(for: .applicationDirectory, in: [.localDomainMask, .userDomainMask])
        if folders.contains(where: { Bundle.main.bundleURL.path.hasPrefix($0.path + "/") }),
           SMAppService.mainApp.status == .notRegistered { toggleLogin() }
    }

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
        let service = SMAppService.mainApp
        do {
            if service.status == .enabled { try service.unregister() }
            else if service.status == .requiresApproval { SMAppService.openSystemSettingsLoginItems() }
            else { try service.register() }
        } catch { NSLog("Open at login failed: %@", error.localizedDescription) }
    }
    private var canLogin: Bool { suite == nil && !probing && !forcePin }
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
            let line = end == .distantFuture ? "Notes are paused" : "Paused until " + end.formatted(date: .omitted, time: .shortened)
            add(line, nil)
            add("Resume notes", #selector(changePause))
        } else {
            let sub = NSMenu()
            for title in ["For 1 hour", "Until tomorrow", "Until I turn them back on"] {
                let item = sub.addItem(withTitle: title, action: #selector(changePause), keyEquivalent: "")
                item.target = self; item.tag = sub.numberOfItems
            }
            add("Pause notes", nil).submenu = sub
        }
        add("Pin to desktop", #selector(pin), pinned)
        add("Show in screen recordings", #selector(share), panel.sharingType == .readOnly)
        menu.addItem(.separator())
        add("Open at login", canLogin ? #selector(toggleLogin) : nil, canLogin && SMAppService.mainApp.status == .enabled)
        menu.addItem(withTitle: "Quit Bar Tab", action: #selector(NSApplication.terminate(_:)),
                     keyEquivalent: "q").target = NSApp
        menu.popUp(positioning: nil, at: NSEvent.mouseLocation, in: nil)
        return selected
    }

    @objc private func changePause(_ sender: NSMenuItem) {
        let choice: [Pause?] = [nil, .hour, .tomorrow, .forever]
        settings.set(choice[sender.tag]?.end(from: Date(), .current), forKey: "pause")
        if paused { dismissNote() }
        drawIcon(); deliver([])
    }
    @objc private func pin() {
        settings.set(!pinned, forKey: "pinned")
        if !panel.dropped { wallpaper() }
    }
    @objc private func share() {
        panel.sharingType = panel.sharingType == .none ? .readOnly : .none
        settings.set(panel.sharingType == .readOnly, forKey: "sharing")
        note?.sharingType = panel.sharingType
    }
}
