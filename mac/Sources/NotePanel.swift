import AppKit

private final class NoteButton: NSView {
    weak var app: App?
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    override func mouseDown(with event: NSEvent) { app?.toggle() }
}

final class NotePanel: Overlay {
    private var expired = false
    private weak var app: App?
    init(_ note: Note, colors: [[Double]], app: App) {
        self.app = app
        let sky = colors.map { NSColor(srgbRed: $0[0]/255, green: $0[1]/255, blue: $0[2]/255, alpha: 1) }
        func label(_ text: String, _ font: NSFont, _ color: NSColor) -> NSTextField {
            let field = NSTextField(labelWithString: text)
            field.font = font; field.textColor = color
            field.maximumNumberOfLines = 1; field.lineBreakMode = .byTruncatingTail
            field.sizeToFit(); return field
        }
        let title = label(note.text, .systemFont(ofSize: 13, weight: .semibold), .white)
        let count = label("and \(note.more) more", .systemFont(ofSize: 12, weight: .medium), sky[5])
        let extra = note.more == 0 ? 0 : count.frame.width + 8
        let width = min(360, 36 + title.frame.width + extra + 14)
        super.init(size: NSSize(width: width, height: 36), radius: 13)
        sharingType = app.panel.sharingType
        let view = contentView!, layer = view.layer!
        let gradient = CAGradientLayer()
        gradient.frame = view.bounds
        gradient.startPoint = CGPoint(x: 0.5, y: 1); gradient.endPoint = CGPoint(x: 0.5, y: 0)
        gradient.colors = [sky[3].cgColor, sky[4].cgColor]
        layer.addSublayer(gradient)
        title.frame = NSRect(x: 36, y: 18 - title.frame.height / 2, width: width - 50 - extra, height: title.frame.height)
        view.addSubview(title)
        if note.more > 0 {
            count.setFrameOrigin(NSPoint(x: title.frame.maxX + 8, y: 18 - count.frame.height / 2))
            view.addSubview(count)
        }
        let trail: [Float] = [1, 0.72, 0.44, 0.16, 0.16, 0.16, 0.16, 0.16]
        for (step, i) in [0, 1, 2, 5, 8, 7, 6, 3, 4].enumerated() {
            let square = CALayer()
            square.frame = CGRect(x: 12 + CGFloat(i % 3) * 16/3, y: 10.5 + CGFloat(2 - i / 3) * 16/3,
                                  width: 13/3, height: 13/3)
            square.backgroundColor = sky[1].cgColor
            let lap = CAKeyframeAnimation(keyPath: "opacity")
            lap.values = (0..<8).map { trail[($0 + 8 - step) % 8] }
            square.opacity = i == 4 ? 0.12 : trail[(8 - step) % 8]
            layer.addSublayer(square)
            if i != 4 && !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
                lap.duration = 8 * 0.17; lap.calculationMode = .discrete; lap.repeatCount = .infinity
                square.add(lap, forKey: "lap")
            }
        }
        let button = NoteButton(frame: view.bounds)
        button.app = app; view.addSubview(button)
        view.addTrackingArea(NSTrackingArea(rect: .zero, options: [.activeAlways, .inVisibleRect, .mouseEnteredAndExited],
                                            owner: self, userInfo: nil))
        show(at: app.status.origin(frame.size), over: 0.22) {
            self.perform(#selector(self.expire), with: nil, afterDelay: 5, inModes: [.common])
        }
        NSAccessibility.post(element: NSApp!, notification: .announcementRequested, userInfo: [
            .announcement: note.text + (note.more == 0 ? "" : ", " + count.stringValue),
            .priority: NSAccessibilityPriorityLevel.medium.rawValue])
    }

    override func mouseEntered(with event: NSEvent) {
        if expired { animation?.invalidate(); alphaValue = 1 }
    }
    override func mouseExited(with event: NSEvent) { if expired { expire() } }
    @objc private func expire() {
        expired = true
        if !frame.contains(NSEvent.mouseLocation) { fade(0.18) { self.app?.dismissNote() } }
    }
    override func reset() {
        NSObject.cancelPreviousPerformRequests(withTarget: self, selector: #selector(expire), object: nil)
        if isVisible { contentView?.layer?.sublayers?.forEach { $0.removeAnimation(forKey: "lap") } }
        super.reset()
    }
}
