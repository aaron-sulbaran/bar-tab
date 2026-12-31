import AppKit
import Carbon.HIToolbox

@MainActor
final class Status {
    let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    private var appearance: NSKeyValueObservation?
    private var hotKey: EventHotKeyRef?
    private var handler: EventHandlerRef?
    private var monitors: [Any] = []
    var lastPress: TimeInterval = -1
    private var look: NSAppearance.Name?

    func install(_ app: App) {
        let button = item.button!
        button.target = app; button.action = #selector(App.press)
        button.sendAction(on: [.leftMouseDown, .rightMouseDown])
        button.wantsLayer = true
        appearance = button.observe(\.effectiveAppearance) { [weak app] _, _ in
            Task { @MainActor in
                // Setting the image reports a change of appearance too, so redraw only when it is another one.
                guard let app, let now = app.status.item.button?.effectiveAppearance.name, now != app.status.look else { return }
                app.status.look = now
                app.drawIcon()
            }
        }
        var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(GetApplicationEventTarget(), { _, _, _ in
            DispatchQueue.main.async { (NSApp.delegate as? App)?.toggle() }
            return noErr
        }, 1, &spec, nil, &handler)
        listen(for: Shortcut(app.settings.string(forKey: "key")))
    }
    func listen(for key: Shortcut) {
        if let hotKey { UnregisterEventHotKey(hotKey) }
        hotKey = nil
        guard key != .off else { return }
        RegisterEventHotKey(UInt32(key == .b ? kVK_ANSI_B : kVK_ANSI_T), UInt32(controlKey | optionKey),
            EventHotKeyID(signature: 0x544D4143, id: 1), GetApplicationEventTarget(), 0, &hotKey)
    }
    func remove() {
        stopWatching(); appearance = nil
        if let hotKey { UnregisterEventHotKey(hotKey) }
        if let handler { RemoveEventHandler(handler) }
        NSStatusBar.system.removeStatusItem(item)
    }
    func stopWatching() { monitors.forEach(NSEvent.removeMonitor); monitors.removeAll() }
    func watch(_ app: App) {
        guard monitors.isEmpty else { return }
        let mask: NSEvent.EventTypeMask = [.leftMouseDown, .rightMouseDown, .otherMouseDown]
        // The menu bar can forward the same press through a monitor and the button action.
        let outside = { [weak app, weak self] (event: NSEvent) in
            guard let self, let app, !app.menuOpen, event.window !== app.panel, event.timestamp != lastPress else { return }
            let point = event.window?.convertPoint(toScreen: event.locationInWindow) ?? event.locationInWindow
            if let icon = item.button?.window, event.window === icon || (icon.isVisible && icon.frame.contains(point)) { return }
            if coversScreen(at: point) { return }
            lastPress = event.timestamp
            app.closeWidget()
        }
        monitors = [NSEvent.addLocalMonitorForEvents(matching: mask) { outside($0); return $0 },
                    NSEvent.addGlobalMonitorForEvents(matching: mask, handler: outside)].compactMap { $0 }
    }

    private func coversScreen(at point: NSPoint) -> Bool {
        let number = NSWindow.windowNumber(at: point, belowWindowWithWindowNumber: 0)
        guard number > 0,
              let info = (CGWindowListCopyWindowInfo(.optionIncludingWindow, CGWindowID(number)) as? [[String: Any]])?.first,
              let layer = info[kCGWindowLayer as String] as? Int,
              let box = info[kCGWindowBounds as String] as? NSDictionary,
              let bounds = CGRect(dictionaryRepresentation: box) else { return false }
        return Outside.isCover(layer: layer, size: bounds.size, screens: NSScreen.screens.map(\.frame.size))
    }

    func origin(_ size: NSSize) -> NSPoint {
        if item.isVisible, let window = item.button?.window, window.isVisible, window.occlusionState.contains(.visible),
           let screen = window.screen, screen.frame.contains(NSPoint(x: window.frame.midX, y: window.frame.midY)) {
            return Place.dropped(icon: window.frame, size: size, screen: screen.frame)
        }
        let screen = NSScreen.screens.first { $0.frame.contains(NSEvent.mouseLocation) } ?? NSScreen.main
        return Place.dropped(icon: nil, size: size, screen: screen?.frame ?? .zero)
    }
    func pulse() {
        guard !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion, let layer = item.button?.layer else { return }
        let fade = CABasicAnimation(keyPath: "opacity")
        fade.fromValue = layer.opacity; fade.toValue = layer.opacity * 0.35
        fade.duration = 0.3; fade.autoreverses = true; fade.repeatCount = 3
        layer.add(fade, forKey: "pulse")
    }
}

extension App {
    func drawIcon() {
        guard let button = status.item.button else { return }
        guard !usage.bars.isEmpty else {  // no numbers yet: a small receipt, so there is something to find
            let image = NSImage(size: NSSize(width: 18, height: 18), flipped: false) { _ in
                let paper = NSBezierPath()
                paper.move(to: NSPoint(x: 4, y: 16)); paper.line(to: NSPoint(x: 14, y: 16)); paper.line(to: NSPoint(x: 14, y: 2))
                for (i, x) in stride(from: 12.0, through: 4, by: -2).enumerated() { paper.line(to: NSPoint(x: x, y: i % 2 == 0 ? 4 : 2)) }
                paper.close()
                for (y, width) in [(12.0, 6.0), (9, 6), (6, 3)] { paper.append(NSBezierPath(rect: NSRect(x: 6, y: y, width: width, height: 1))) }
                paper.windingRule = .evenOdd
                NSColor.black.setFill(); paper.fill()
                return true
            }
            image.isTemplate = true
            button.image = image; button.alphaValue = 1
            return button.setAccessibilityLabel("Bar Tab")
        }
        let weeks = usage.bars
        var ink = NSColor.black
        button.effectiveAppearance.performAsCurrentDrawingAppearance {
            if usage.low { ink = NSColor.labelColor.usingColorSpace(.sRGB) ?? .labelColor }
        }
        let image = NSImage(size: NSSize(width: max(18, weeks.count * 4 - 1), height: 18), flipped: false) { [ink, blocked = usage.blocked] _ in
            for (i, week) in weeks.enumerated() {
                let rect = NSRect(x: i * 4, y: 3, width: 3, height: 12)
                let path = NSBezierPath(roundedRect: rect, xRadius: 1, yRadius: 1)
                let color: NSColor = (week ?? 100) <= 15
                    ? NSColor(srgbRed: 1, green: 90/255, blue: 72/255, alpha: 1) : ink
                color.withAlphaComponent(0.28).setFill(); path.fill()
                NSGraphicsContext.saveGraphicsState()
                path.addClip(); color.setFill()
                let fill = NSRect(x: rect.minX, y: 3, width: 3, height: Bars.height(week, of: 12))
                if blocked.indices.contains(i), blocked[i] {  // every other line, as its bar in the panel
                    for y in stride(from: fill.minY, to: fill.maxY, by: 2) { NSRect(x: fill.minX, y: y, width: 3, height: 1).fill() }
                } else { fill.fill() }
                NSGraphicsContext.restoreGraphicsState()
            }
            return true
        }
        image.isTemplate = !usage.low
        button.image = image; button.alphaValue = paused ? 0.45 : 1
        let labels = zip(usage.names, weeks).enumerated().map { i, one in
            one.0 + (one.1.map { " \($0) percent" } ?? " no reading") + (usage.blocked.indices.contains(i) && usage.blocked[i] ? " but no 5 hours" : "")
        }
        button.setAccessibilityLabel(labels.isEmpty ? "Bar Tab" : labels.joined(separator: ", ") + " left this week")
    }
}
