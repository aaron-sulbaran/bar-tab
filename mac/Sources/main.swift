import WebKit

@MainActor
final class App: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate {
    let page = Bundle.main.url(forResource: "widget", withExtension: "html")!.absoluteURL
    let suite = ProcessInfo.processInfo.environment["BAR_TAB_SUITE"]
    lazy var settings = suite.map { UserDefaults(suiteName: $0)! } ?? .standard
    var web: WidgetView!, panel: Panel!
    lazy var collector = Collector()
    lazy var usage = Usage(page: page, path: ProcessInfo.processInfo.environment["BAR_TAB_USAGE"]
                          ?? collector.dataFolder + "/usage.json")
    var pasteAttempt: PasteAttempt?
    lazy var status = Status()
    let probing = CommandLine.arguments.contains("--probe"), forcePin = CommandLine.arguments.contains("--pinned")
    var pinned: Bool { forcePin || (!probing && settings.bool(forKey: "pinned")) }
    var pauseEnd: Date? { settings.object(forKey: "pause") as? Date }
    var paused: Bool { (pauseEnd ?? .distantPast) > Date() }
    var menuOpen = false
    var selected: [Int]?
    var note: NotePanel?
    private var byHand = false
    private let launched = Date()
    private var ready = false, away = false, idleTicks = 0
    private var inbox = Inbox(), asked = 0
    private var timer: Timer?
    private var asleep = CGDisplayIsAsleep(CGMainDisplayID()) != 0
    private var locked = (CGSessionCopyCurrentDictionary() as? [String: Any])?["CGSSessionScreenIsLocked"] as? Bool == true

    /// Opened by hand while it runs, for example because its icon has no room in the menu bar.
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        let atLogin = Date().timeIntervalSince(launched) < 10 && ProcessInfo.processInfo.systemUptime < 180  // macOS opened it twice
        if !panel.dropped, !atLogin { toggle() }
        return false
    }
    func applicationDidFinishLaunching(_ notification: Notification) {
        if canLogin {  // the copy opened last stays, so an update takes over from the old one
            for other in NSRunningApplication.runningApplications(withBundleIdentifier: Bundle.main.bundleIdentifier ?? "")
            where other != .current && (other.launchDate ?? .distantPast) < (NSRunningApplication.current.launchDate ?? launched) { other.terminate() }
            let event = NSAppleEventManager.shared().currentAppleEvent
            byHand = event?.paramDescriptor(forKeyword: keyAEPropData)?.enumCodeValue != keyAELaunchedAsLogInItem
                && !CommandLine.arguments.contains("--at-login")
                && ProcessInfo.processInfo.systemUptime > 180  // macOS may also bring back what was open before a restart
        }
        let config = WKWebViewConfiguration()
        config.websiteDataStore = suite == nil ? .default() : .nonPersistent()
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "desktop")
        addBridge(config.userContentController)

        web = WidgetView(frame: NSRect(x: 0, y: 0, width: 460, height: 706), configuration: config)
        web.underPageBackgroundColor = .clear; web.setValue(false, forKey: "drawsBackground")
        web.navigationDelegate = self
        web.addTrackingArea(NSTrackingArea(rect: .zero, options: [.activeAlways, .inVisibleRect,
            .mouseMoved, .mouseEnteredAndExited], owner: self, userInfo: nil))
        panel = Panel(web: web, settings: settings); panel.delegate = self
        panel.sharingType = settings.bool(forKey: "sharing") ? .readOnly : .none
        status.install(self)
        for name in [NSWorkspace.screensDidSleepNotification, NSWorkspace.screensDidWakeNotification,
                     NSWorkspace.didWakeNotification, NSWorkspace.sessionDidBecomeActiveNotification,
                     NSWorkspace.sessionDidResignActiveNotification] {
            NSWorkspace.shared.notificationCenter.addObserver(self, selector: #selector(activity), name: name, object: nil)
        }
        for name in ["com.apple.screenIsLocked", "com.apple.screenIsUnlocked"] {
            DistributedNotificationCenter.default().addObserver(self, selector: #selector(activity),
                name: Notification.Name(name), object: nil)
        }
        usage.setPrefs(settings.string(forKey: "prefs"))
        refresh()
        web.loadFileURL(page, allowingReadAccessTo: page)
        if probing { DispatchQueue.main.asyncAfter(deadline: .now() + 10) { self.finishProbe(nil) } }
        configureLogin()
    }
    func applicationWillTerminate(_ notification: Notification) {
        collector.stop(); pasteAttempt?.cancel()
        timer?.invalidate(); status.remove()
        dismissNote(); panel.reset()
        NSWorkspace.shared.notificationCenter.removeObserver(self)
        DistributedNotificationCenter.default().removeObserver(self)
    }

    @objc private func activity(_ event: Notification) {
        switch event.name {
        case NSWorkspace.screensDidSleepNotification: asleep = true
        case NSWorkspace.screensDidWakeNotification, NSWorkspace.didWakeNotification: asleep = false
        case NSWorkspace.sessionDidResignActiveNotification, Notification.Name("com.apple.screenIsLocked"): locked = true
        default: locked = false
        }
        refresh()
    }
    @objc private func refresh() {
        let now = Date(), resting = locked || asleep || Presence.idle
        let interval: TimeInterval = locked || asleep ? 60 : 15
        if timer?.timeInterval != interval {
            timer?.invalidate()
            let clock = Timer(fireAt: now + interval, interval: interval, target: self,
                              selector: #selector(refresh), userInfo: nil, repeats: true)
            timer = clock; RunLoop.main.add(clock, forMode: .common)
        }
        timer?.tolerance = resting && interval == 15 ? 0 : 5
        if away != resting {
            away = resting; idleTicks = 0
            if away { dismissNote() }
            if ready { web.evaluateJavaScript("resting = \(away)") }
        }
        // When only idle, check for input every 15 seconds but read just once a minute.
        if away && interval == 15 {
            idleTicks = (idleTicks + 1) % 4
            if idleTicks != 1 { return }
        }
        if ProcessInfo.processInfo.environment["BAR_TAB_USAGE"] == nil {
            let age = usage.date.map { Int(now.timeIntervalSince($0)) }
            let since = collector.lastAttempt.map { Int(now.timeIntervalSince($0)) } ?? 9999
            if Fresh.due(age: age, configured: collector.configured, resting: resting, sinceLast: since) {
                collector.startCollect()
            }
        }
        let previous = usage.bars, blocked = usage.blocked, expired = pauseEnd.map { $0 <= now } ?? false
        if expired { settings.removeObject(forKey: "pause") }
        let messages = usage.update(now)
        if expired || previous != usage.bars || blocked != usage.blocked { drawIcon() }
        deliver(messages)
    }

    func deliver(_ messages: [Note]) {
        inbox.add(messages, at: Date())
        let next = inbox.next(at: Date(), held: away || paused || panel.dropped || note != nil ||
                             NSApp.currentSystemPresentationOptions.contains(.fullScreen) || Presence.recording)
        if let next { say(next) }
        if next != nil || (!messages.isEmpty && !paused) { status.pulse() }
    }
    /// Only the page knows the paper and the inks. If it gives no answer in a second, the note comes without it.
    func say(_ next: Note) {
        asked += 1
        let show: @MainActor (Any?) -> Void = { [self, asked] answer in
            guard asked == self.asked else { return }  // answered already, or dismissed before it came
            dismissNote()
            note = NotePanel(next, look: Look(answer)); note?.drop(from: self)
        }
        web.callAsyncJavaScript("return paperFor(account)", arguments: ["account": next.account], in: nil, in: .page) { show(try? $0.get()) }
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { show(nil) }
    }
    func dismissNote() { note?.reset(); note = nil; asked += 1 }

    func toggle() {
        if panel.dropped && !panel.ignoresMouseEvents { return closeWidget() }
        dismissNote()
        panel.dropped = true; panel.ignoresMouseEvents = false
        status.watch(self)
        if away { refresh() }
        // The page will cover changes since the last poll as well as queued notes.
        _ = usage.update(Date())
        drawIcon()
        inbox.clear()
        if ready { drop() }
    }
    private func drop() {
        leave()
        web.evaluateJavaScript("raise()")
        panel.show(at: status.origin(panel.frame.size), over: 0.18) {
            if self.probing { self.probe() }
        }
        web.evaluateJavaScript("opened()")
    }
    func closeWidget() {
        guard panel.dropped, !panel.ignoresMouseEvents else { return }
        panel.typing = false
        status.stopWatching()
        panel.ignoresMouseEvents = true; leave()
        guard ready else { return wallpaper() }
        panel.fade(0.12) { self.wallpaper() }
    }
    func wallpaper() {
        panel.typing = false
        panel.dropped = false; panel.ignoresMouseEvents = false
        leave()
        panel.wallpaper(pinned && ready)
    }

    @objc func mouseEntered(with event: NSEvent) { mouseMoved(with: event) }
    @objc func mouseMoved(with event: NSEvent) {
        guard panel.isVisible, !panel.ignoresMouseEvents else { return }
        let p = event.locationInWindow
        web.evaluateJavaScript("pointAt(\(p.x), \(web.bounds.height - p.y))")
    }
    @objc func mouseExited(with event: NSEvent) { leave() }
    private func leave() { if ready { web.evaluateJavaScript("pointAt(-1, -1)") } }

    func applicationDidChangeScreenParameters(_ notification: Notification) {
        guard ready, panel.isVisible else { return }
        if panel.dropped { panel.setFrameOrigin(status.origin(panel.frame.size)) }
        else { panel.restore() }
    }
    func windowDidChangeOcclusionState(_ notification: Notification) {
        if ready && panel.occlusionState.contains(.visible) { web.evaluateJavaScript("void tick()") }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
        decisionHandler(action.targetFrame?.isMainFrame == true && action.request.url == page ? .allow : .cancel)
    }
    private func addBridge(_ controller: WKUserContentController) {
        controller.removeAllUserScripts()
        controller.addUserScript(WKUserScript(source: bridgeScript, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }
    /// The page starts over with the settings as they are now, not as they were when the app opened.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        ready = false
        addBridge(web.configuration.userContentController)
        web.loadFileURL(page, allowingReadAccessTo: page)
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        ready = true
        web.evaluateJavaScript("resting = \(away)")
        if panel.dropped { drop() }
        else if probing && !pinned { toggle() }
        else if (collector.needed || collector.unread) && !probing { toggle() }
        else if pinned { wallpaper(); if probing { probe() } }
        else if byHand { toggle() }
        byHand = false
    }

    private func probe() {
        web.callAsyncJavaScript("""
            await tick();
            if (!data) await new Promise(resolve => {
              const watch = new MutationObserver(() => { if (data) { watch.disconnect(); resolve(); } });
              watch.observe(document.body, {subtree: true, childList: true});
            });
            if (typeof probe === "function") return JSON.stringify(await probe());
            return JSON.stringify({
              names: blocks.map(b => b.name.textContent), weeks: blocks.map(b => b.week),
              rows: lines.filter(l => !l.box.hidden).map(l => l.name.textContent),
              example: document.body.classList.contains("page"), granted
            });
            """, arguments: [:], in: nil, in: .page) { result in
            if let sample = try? result.get() as? String { self.finishProbe(sample) }
        }
    }
    private func finishProbe(_ sample: String?) {
        let report: [String: Any] = [
            "level": panel.level.rawValue, "behavior": panel.collectionBehavior.rawValue,
            "policy": NSApp.activationPolicy().rawValue, "canBecomeKey": panel.canBecomeKey,
            "width": panel.frame.width, "height": panel.frame.height, "page": sample as Any,
            "bars": usage.bars, "low": usage.low, "icon": status.item.button != nil, "sharing": panel.sharingType.rawValue,
            "type": NotePanel.type.familyName as Any
        ]
        print(String(decoding: try! JSONSerialization.data(withJSONObject: report), as: UTF8.self))
        NSApp.terminate(nil)
    }
}

signal(SIGPIPE, SIG_IGN)  // a child that ends early must not take the app with it
if CommandLine.arguments.contains("--find") {
    guard let found = Collector().findSync() else { print("The search did not work"); exit(1) }
    print(String(decoding: found, as: UTF8.self))
} else if CommandLine.arguments.contains("--login") {  // for whoever wonders why it does not open after a restart
    print([.on: "on", .blocked: "switched off in System Settings"][LoginItem.state] ?? "off")
} else {
    let application = NSApplication.shared
    let delegate = App()
    application.setActivationPolicy(.accessory)
    application.delegate = delegate
    application.run()
}
