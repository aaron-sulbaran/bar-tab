import AppKit
import ApplicationServices

/// Presses Command V once, and only in X's own box for a new post. Anything unexpected ends in a note instead.
final class PasteAttempt: @unchecked Sendable {
    private let handler: String
    private let onFailure: @Sendable () -> Void
    private let lock = NSLock()
    private var cancelled = false
    private var asked: (app: AXUIElement, was: Bool)?  // a browser that was asked to describe its page
    private var before: String?

    init(handler: String, onFailure: @escaping @Sendable () -> Void) { self.handler = handler; self.onFailure = onFailure }
    func look(at running: pid_t?) async {
        guard let running else { return }
        before = await Task.detached(priority: .userInitiated) { self.focus(running)?.address }.value
    }
    func cancel() { lock.lock(); cancelled = true; lock.unlock(); restore() }
    private var stopped: Bool { lock.lock(); defer { lock.unlock() }; return cancelled }
    func start(holding count: Int) { DispatchQueue.global(qos: .utility).async { self.run(count) } }

    private func ask(_ app: AXUIElement) {
        var value: CFTypeRef?
        let answer = AXUIElementCopyAttributeValue(app, "AXEnhancedUserInterface" as CFString, &value)
        guard answer != .cannotComplete else { return }  // without knowing how it was, it could not be put back
        let was = value as? Bool ?? false
        lock.lock(); defer { lock.unlock() }
        guard !cancelled else { return }
        asked = (app, was)
        AXUIElementSetAttributeValue(app, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue)
    }
    private func restore() {
        lock.lock(); let last = asked; asked = nil; lock.unlock()
        if let last { AXUIElementSetAttributeValue(last.app, "AXEnhancedUserInterface" as CFString, last.was ? kCFBooleanTrue : kCFBooleanFalse) }
    }

    private func copy(_ element: AXUIElement, _ attribute: String) -> CFTypeRef? {
        AXUIElementSetMessagingTimeout(element, 0.2)
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, attribute as CFString, &value) == .success else { return nil }
        return value
    }
    private func text(_ element: AXUIElement, _ attribute: String) -> String? { copy(element, attribute) as? String }
    private func child(_ element: AXUIElement, _ attribute: String) -> AXUIElement? {
        guard let value = copy(element, attribute), CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
        return (value as! AXUIElement)
    }
    private func focus(_ pid: pid_t) -> (role: String?, address: String?)? {
        child(AXUIElementCreateApplication(pid), kAXFocusedUIElementAttribute as String).map { (text($0, kAXRoleAttribute as String), address($0)) }
    }
    private func address(_ focused: AXUIElement) -> String? {
        var current: AXUIElement? = focused
        let end = Date() + 0.7
        for _ in 0..<60 {
            guard let element = current, Date() < end else { return nil }
            if text(element, kAXRoleAttribute as String) == "AXWebArea" {
                let value = copy(element, kAXURLAttribute as String)
                return (value as? URL)?.absoluteString ?? value as? String
            }
            current = child(element, kAXParentAttribute as String)
        }
        return nil
    }

    private func run(_ changeCount: Int) {
        let deadline = Date() + 15
        var steady = 0, front: pid_t?
        defer { restore() }
        Thread.sleep(forTimeInterval: 1)  // the new page needs longer than that, and what was in front is not ours
        while Date() < deadline, !stopped {
            let (pid, bundle, held) = DispatchQueue.main.sync {
                let app = NSWorkspace.shared.frontmostApplication
                return (app?.processIdentifier, app?.bundleIdentifier, NSPasteboard.general.changeCount)
            }
            if held != changeCount { return }  // something else was copied since: neither press nor say anything
            if let pid, bundle == handler {
                let app = AXUIElementCreateApplication(pid)
                AXUIElementSetMessagingTimeout(app, 0.2)
                if front != pid { restore(); ask(app); front = pid }
                let now = focus(pid)
                steady = Paste.ready(role: now?.role, url: now?.address, before: before) ? steady + 1 : 0
                if steady >= 2, !stopped {
                    let pressed = DispatchQueue.main.sync {  // one last look, right before it
                        guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid, NSPasteboard.general.changeCount == changeCount,
                              let box = child(app, kAXFocusedUIElementAttribute as String), text(box, kAXRoleAttribute as String) == "AXTextArea" else { return false }
                        let source = CGEventSource(stateID: .combinedSessionState)
                        for down in [true, false] {
                            let press = CGEvent(keyboardEventSource: source, virtualKey: 9, keyDown: down)
                            press?.flags = .maskCommand
                            press?.postToPid(pid)
                        }
                        return true
                    }
                    if pressed { return }
                    steady = 0
                }
            } else { steady = 0 }
            Thread.sleep(forTimeInterval: 0.25)
        }
        if !stopped { onFailure() }
    }
}

extension App {
    func preparePaste() async {
        guard let handler = URL(string: "https://x.com").flatMap({ NSWorkspace.shared.urlForApplication(toOpen: $0) }).flatMap({ Bundle(url: $0)?.bundleIdentifier })
        else { return }
        let attempt = PasteAttempt(handler: handler) { [weak self] in Task { @MainActor in self?.pasteFailed() } }
        pasteAttempt = attempt
        await attempt.look(at: NSRunningApplication.runningApplications(withBundleIdentifier: handler).first?.processIdentifier)
    }
    func pasteFailed() {
        dismissNote()
        note = NotePanel(Note(text: "Press Command V to add the picture", more: 0),
                         colors: usage.sky(Date()), app: self)
    }
}
