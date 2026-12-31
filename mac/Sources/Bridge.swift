import ServiceManagement
import ApplicationServices
import UniformTypeIdentifiers
import WebKit

extension App: WKScriptMessageHandlerWithReply {
    var bridgeScript: String {
        var prefsLiteral = "null"
        if let stored = settings.string(forKey: "prefs") {
            prefsLiteral = String(decoding: try! JSONEncoder().encode(stored), as: UTF8.self)
                .replacingOccurrences(of: "\u{2028}", with: "\\u2028")
                .replacingOccurrences(of: "\u{2029}", with: "\\u2029")
                .replacingOccurrences(of: "</", with: "<\\/")
        }
        return """
        (() => {
          const call = (op, value = null) => window.webkit.messageHandlers.desktop.postMessage({op, value});
          const barTabPrefs = \(prefsLiteral);
          window.BAR_TAB_PREFS = barTabPrefs;
          let under = null;
          window.pointAt = (clientX, clientY) => {
            const found = document.elementFromPoint(clientX, clientY), next = found?.closest("#strip, button") ?? null;
            if (next !== under) {
              under?.dispatchEvent(new PointerEvent("pointerleave"));
              under?.classList.remove("pointed");
              next?.classList.add("pointed");
              next?.dispatchEvent(new PointerEvent("pointerenter"));
              under = next;
            }
            next?.dispatchEvent(new PointerEvent("pointermove", {clientX, clientY, bubbles: true}));
          };
          async function popup(template) {
            const path = await call("menu", JSON.parse(JSON.stringify(template)));
            if (!path) return;
            const item = path.reduce((parent, index) => parent.submenu[index], {submenu: template});
            await item.click(item);
          }
          window.claude = {use: async name => name === "desktop" ? {
            fs: {stat: () => call("stat"), readFile: () => call("read")},
            childProcess: {spawn: (command, args) => call("spawn", {command, args})},
            Menu: {popup},
            prefs: {text: barTabPrefs, set: text => call("prefs", text)},
            window: {place: p => call("place", p), size: height => call("size", height), typing: on => call("typing", on)},
            image: {copy: data => call("copy", data), save: (data, name) => call("save", {data, name}),
                    post: (data, text) => call("post", {data, text})},
            app: {state: () => call("app"), set: change => call("set", change), open: what => call("open", what), pulse: () => call("pulse")},
            setup: {needed: \(collector.needed), unread: \(collector.unread), find: () => call("find"), folder: () => call("folder"),
                    save: accounts => call("setup", accounts), progress: () => call("progress"), tools: () => call("tools")},
            paste: {allowed: () => call("allowed"), allow: () => call("allow")},
            receipt: (kind, day) => call("receipt", {kind, day})
          } : undefined};
        })()
        """
    }

    /// What the page cannot know: the switches that live in the app and in macOS.
    private func appState() -> [String: Any] {
        let end = paused ? pauseEnd : nil
        return ["version": version, "login": login.rawValue, "placed": placed, "pinned": pinned, "sharing": panel.sharingType == .readOnly,
                "key": Shortcut(settings.string(forKey: "key")).rawValue, "held": Presence.recording,
                "paused": end == .distantFuture ? -1 : Int(end?.timeIntervalSince1970 ?? 0), "trouble": collector.trouble ?? ""]
    }

    /// The clipboard's count while it holds this picture, or nothing when somebody else got there first.
    @discardableResult func copyPicture(_ data: Data) -> Int? {
        let count = NSPasteboard.general.clearContents()
        return NSPasteboard.general.setData(data, forType: .png) ? count : nil
    }

    func withDialog<T>(_ body: () -> T) -> T {
        let before = NSWorkspace.shared.frontmostApplication, level = panel.level
        if panel.dropped { panel.level = .normal }  // a modal dialog has a fixed level, below the hanging panel
        menuOpen = true
        defer { menuOpen = false; panel.level = level; before?.activate() }
        NSApp.activate(ignoringOtherApps: true)
        return body()
    }

    func pickFolder() -> String? {
        let dialog = NSOpenPanel()
        dialog.canChooseDirectories = true; dialog.canChooseFiles = false
        dialog.allowsMultipleSelection = false; dialog.showsHiddenFiles = true
        dialog.directoryURL = FileManager.default.homeDirectoryForCurrentUser
        return withDialog { dialog.runModal() == .OK ? dialog.url?.path : nil }
    }

    func savePicture(_ data: Data, name: String) -> (Any?, String?) {
        let dialog = NSSavePanel()
        dialog.nameFieldStringValue = Picture.name(name)
        dialog.allowedContentTypes = [.png]
        dialog.directoryURL = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first
        return withDialog {
            guard dialog.runModal() == .OK, let url = dialog.url else { return (false, nil) }
            do { try data.write(to: url); return (true, nil) } catch { return (nil, "Cannot save picture") }
        }
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) async -> (Any?, String?) {
        guard message.frameInfo.isMainFrame, message.frameInfo.request.url == page,
              let body = message.body as? [String: Any], let op = body["op"] as? String
        else { return (nil, "Unexpected sender") }
        let value = body["value"], options = value as? [String: Any]
        switch op {
        case "stat":
            guard let date = usage.date else { return (nil, "Cannot stat usage.json") }
            return (["mtimeMs": date.timeIntervalSince1970 * 1000], nil)
        case "read":
            guard let text = try? String(contentsOfFile: usage.path, encoding: .utf8)
            else { return (nil, "Cannot read usage.json") }
            return (text, nil)
        case "spawn":
            guard options?["command"] as? String == "open", let args = options?["args"] as? [String],
                  args.count == 1, let url = Links.allowed(args[0]) else { return (nil, "Invalid link") }
            if NSWorkspace.shared.open(url) { closeWidget() }
        case "place":
            guard !panel.dropped, let screen = panel.screen ?? NSScreen.screens.first,
                  let anchor = options?["anchor"] as? String, let margin = options?["margin"] as? NSNumber,
                  let origin = Place.corner(anchor, size: panel.frame.size, in: screen.visibleFrame,
                                            margin: CGFloat(truncating: margin)) else { return (nil, "Invalid place") }
            panel.move(to: origin)
        case "menu":
            guard let items = value as? [[String: Any]] else { return (nil, "Invalid menu") }
            return (popup(MenuEntry.read(items, dropped: panel.dropped)), nil)
        case "prefs":
            guard let text = value as? String, let cleaned = Preferences.clean(text) else { return (nil, "Invalid preferences") }
            settings.set(cleaned, forKey: "prefs"); usage.setPrefs(cleaned); drawIcon()
        case "size":
            guard let height = value as? NSNumber, let screen = panel.screen ?? NSScreen.screens.first
            else { return (nil, "Invalid size") }
            let area = panel.dropped ? screen.frame : screen.visibleFrame
            var frame = panel.frame
            if !panel.isVisible { frame.origin.y = area.maxY - 32 - frame.height }  // not placed yet: only its height counts
            frame = Place.resized(frame, height: CGFloat(truncating: height), in: area)
            panel.setFrame(frame, display: true, animate: false)
            return (frame.height, nil)
        case "typing":
            guard let on = value as? Bool else { return (nil, "Invalid typing") }
            panel.typing = on
            if on { panel.makeKey() } else if panel.isKeyWindow { NSApp.deactivate() }  // the app he was in gets the keyboard back
        case "copy":
            guard panel.isVisible, panel.dropped || pinned, let text = value as? String, let data = Picture.png(text)
            else { return (nil, "Invalid picture") }
            copyPicture(data)
        case "save":
            guard panel.isVisible, panel.dropped || pinned, let text = options?["data"] as? String, let data = Picture.png(text)
            else { return (nil, "Invalid picture") }
            return savePicture(data, name: options?["name"] as? String ?? "")
        case "post":
            guard panel.isVisible, panel.dropped || pinned, let text = options?["data"] as? String, let data = Picture.png(text),
                  let url = Post.url(options?["text"] as? String ?? "") else { return (nil, "Invalid picture") }
            pasteAttempt?.cancel()
            pasteAttempt = nil
            let trusted = AXIsProcessTrusted()
            if trusted { await preparePaste() }  // looks at the browser as it is before the new page
            guard let copied = copyPicture(data) else { return (nil, "Cannot copy picture") }
            let opened = NSWorkspace.shared.open(url)
            if opened { pasteAttempt?.start(holding: copied); closeWidget() }
            return (trusted && opened ? "pasting" : "copied", nil)
        case "find":
            guard let found = await collector.find(), let object = try? JSONSerialization.jsonObject(with: found)
            else { return (nil, "Cannot find accounts") }
            return (object, nil)
        case "folder":
            guard let picked = pickFolder() else { return (nil, nil) }
            guard let found = await collector.find(folder: picked) else { return (nil, "Cannot search that folder") }
            let object = try? JSONSerialization.jsonObject(with: found)
            if let list = (object as? [String: Any])?["accounts"] as? [Any], let first = list.first {
                return (first, nil)
            }
            return (false, nil)
        case "setup":
            guard let list = value as? [[String: Any]], list.count <= 40,
                  let data = try? JSONSerialization.data(withJSONObject: list)
            else { return (nil, "Invalid accounts") }
            if let error = await collector.save(data) { return (nil, error) }
            collector.startCollect(saved: true)
            return (true, nil)
        case "receipt":
            guard let ask = value as? [String: Any], let kind = ask["kind"] as? String, let day = ask["day"] as? String,
                  let found = await collector.receipt(kind, day), let object = try? JSONSerialization.jsonObject(with: found)
            else { return (nil, "Cannot count that") }
            return (object, nil)
        case "progress": return (collector.progress(), nil)
        case "app": return (appState(), nil)
        case "set":
            if let on = options?["login"] as? Bool { setLogin(on) }
            if let on = options?["pinned"] as? Bool, on != pinned { pin() }
            if let on = options?["sharing"] as? Bool, on != (panel.sharingType == .readOnly) { share() }
            if let key = options?["key"] as? String { settings.set(Shortcut(key).rawValue, forKey: "key"); status.listen(for: Shortcut(key)) }
            if let choice = options?["pause"] as? String { pause(Pause(rawValue: choice)) }  // "on" is no pause
            return (appState(), nil)
        case "open":
            let places = ["releases": "https://github.com/aaron-sulbaran/bar-tab/releases/latest", "problem": "https://github.com/aaron-sulbaran/bar-tab/issues/new/choose"]
            if value as? String == "quit" { NSApp.terminate(nil); return (nil, nil) }
            if value as? String == "login" { SMAppService.openSystemSettingsLoginItems() }
            else if let place = (value as? String).flatMap({ places[$0] }) { NSWorkspace.shared.open(URL(string: place)!) }
            else { return (nil, "Unknown place") }
            closeWidget()
        case "pulse": status.pulse()
        case "tools":
            let task = Process()
            task.executableURL = URL(fileURLWithPath: "/usr/bin/xcode-select")
            task.arguments = ["--install"]
            try? task.run()
        case "allowed": return (AXIsProcessTrusted(), nil)
        case "allow":
            return (AXIsProcessTrustedWithOptions(["AXTrustedCheckOptionPrompt": true] as CFDictionary), nil)
        default: return (nil, "Unknown operation")
        }
        return (nil, nil)
    }
}
