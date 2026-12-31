import WebKit

final class WidgetView: WKWebView {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    override var isOpaque: Bool { false }
    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        guard event.modifierFlags.contains(.command), !event.modifierFlags.contains(.control),
              !event.modifierFlags.contains(.option), let key = event.charactersIgnoringModifiers?.lowercased()
        else { return super.performKeyEquivalent(with: event) }
        let shifted = event.modifierFlags.contains(.shift)
        let action: Selector?
        switch key {
        case "a": action = #selector(NSResponder.selectAll(_:))
        case "c": action = #selector(NSText.copy(_:))
        case "v": action = #selector(NSText.paste(_:))
        case "x": action = #selector(NSText.cut(_:))
        case "z": action = Selector(shifted ? "redo:" : "undo:")
        default: action = nil
        }
        guard let action else { return super.performKeyEquivalent(with: event) }
        return NSApp.sendAction(action, to: nil, from: self) || super.performKeyEquivalent(with: event)
    }
}

class Overlay: NSPanel {
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
    private(set) var animation: Timer?
    init(size: NSSize, radius: CGFloat) {
        super.init(contentRect: NSRect(origin: .zero, size: size), styleMask: [.borderless, .nonactivatingPanel],
                   backing: .buffered, defer: false)
        hidesOnDeactivate = false; isMovable = false
        acceptsMouseMovedEvents = true
        isOpaque = false; backgroundColor = .clear; hasShadow = radius > 0
        animationBehavior = .none; sharingType = .none
        contentView!.wantsLayer = true
        let layer = contentView!.layer!
        layer.cornerRadius = radius; layer.cornerCurve = .continuous
        layer.masksToBounds = true
        if radius > 0 {
            layer.borderWidth = 0.5
            layer.borderColor = NSColor.white.withAlphaComponent(0.22).cgColor
        }
    }

    func show(at origin: NSPoint, over duration: Double, then done: @escaping @MainActor () -> Void) {
        reset()
        level = .statusBar
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
        let travel: CGFloat = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion ? 0 : 6
        let top = origin.y + frame.height  // the page may change its height on the way
        setFrameOrigin(NSPoint(x: origin.x, y: origin.y + travel))
        alphaValue = 0
        orderFrontRegardless(); invalidateShadow()
        animate(duration, { t in
            self.alphaValue = t
            if travel > 0 { self.setFrameOrigin(NSPoint(x: origin.x, y: top - self.frame.height + travel * (1 - t))) }
        }, done)
    }
    func fade(_ duration: Double, then done: @escaping @MainActor () -> Void) {
        animate(duration, { [alphaValue] in self.alphaValue = alphaValue * (1 - $0) }, done)
    }

    // A new press can reverse a transition before its final frame.
    private final func animate(_ duration: Double, _ step: @escaping @MainActor (CGFloat) -> Void, _ done: @escaping @MainActor () -> Void) {
        animation?.invalidate()
        let start = CACurrentMediaTime()
        let timer = Timer(timeInterval: 1 / 60, repeats: true) { _ in
            MainActor.assumeIsolated {
                let t = min(1, (CACurrentMediaTime() - start) / duration)
                step(1 - (1 - t) * (1 - t))
                if t == 1 { self.animation?.invalidate(); self.animation = nil; done() }
            }
        }
        animation = timer; RunLoop.main.add(timer, forMode: .common)
    }
    func reset() {
        animation?.invalidate(); animation = nil
        orderOut(nil)
    }
}

final class Panel: Overlay {
    private var press: NSEvent?
    private var dragging = false
    private let settings: UserDefaults
    var dropped = false { didSet { press = nil } }
    var typing = false
    override var canBecomeKey: Bool { typing }
    init(web: WidgetView, settings: UserDefaults) {
        self.settings = settings
        super.init(size: web.frame.size, radius: 0)
        web.autoresizingMask = [.width, .height]
        contentView!.addSubview(web)
    }

    func wallpaper(_ pinned: Bool) {
        reset()
        guard pinned else { return }
        level = .init(rawValue: Int(CGWindowLevelForKey(.desktopIconWindow)) + 1)
        collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle]
        restore(); alphaValue = 1
        orderFrontRegardless(); invalidateShadow()
    }
    func restore() {
        // The top left corner is what stays, because the page changes its height. "origin" is from when every page was 706 tall.
        let top = settings.string(forKey: "top").map(NSPointFromString)
            ?? settings.string(forKey: "origin").map(NSPointFromString).map { NSPoint(x: $0.x, y: $0.y + 706) }
        let old = top.map { NSPoint(x: $0.x, y: $0.y - frame.height) }
        let screens = NSScreen.screens.map(\.visibleFrame)
        if let origin = Place.restored(old, size: frame.size, screens: screens) { move(to: origin) }
    }
    func move(to origin: NSPoint) {
        setFrameOrigin(origin)
        settings.set(NSStringFromPoint(NSPoint(x: origin.x, y: origin.y + frame.height)), forKey: "top")
    }

    override func sendEvent(_ event: NSEvent) {
        switch event.type {
        case .leftMouseDown:
            // Delay WebKit's pointerdown until we know this isn't a drag.
            press = event; dragging = false
        case .leftMouseDragged, .leftMouseUp:
            guard let down = press else { return }
            let point = event.locationInWindow, offset = down.locationInWindow
            if hypot(point.x - offset.x, point.y - offset.y) >= 4 { dragging = true }
            if dragging && !dropped {
                let mouse = convertPoint(toScreen: point)
                setFrameOrigin(NSPoint(x: mouse.x - offset.x, y: mouse.y - offset.y))
            }
            guard event.type == .leftMouseUp else { return }
            press = nil
            if !dragging {
                super.sendEvent(down); super.sendEvent(event)
            } else if !dropped, let display = screen ?? NSScreen.screens.first {
                move(to: Place.snapped(frame, in: display.visibleFrame).origin)
            }
        default: super.sendEvent(event)
        }
    }
}
