import AppKit

/// How the page looks right now. White paper and black ink when it gave no answer.
struct Look {
    let paper, ink, sub, red, mark: NSColor, torn: Bool
    init(_ answer: Any?) {
        let said = answer as? [String: Any] ?? [:]
        func color(_ key: String, _ other: NSColor) -> NSColor {  // #rrggbb or #rrggbbaa
            let hex = (said[key] as? String ?? "").dropFirst()
            guard let value = UInt32(hex.count == 6 ? hex + "ff" : hex, radix: 16) else { return other }
            func part(_ shift: UInt32) -> CGFloat { CGFloat(value >> shift & 255) / 255 }
            return NSColor(srgbRed: part(24), green: part(16), blue: part(8), alpha: part(0))
        }
        paper = color("paper", .white); ink = color("ink", .black)
        sub = color("sub", ink); red = color("red", .systemRed); mark = color("mark", ink)
        torn = said["torn"] as? Bool ?? false
    }
}

private final class Slip: NSView {
    weak var app: App?
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    override func hitTest(_ point: NSPoint) -> NSView? { super.hitTest(point) == nil ? nil : self }
    override func mouseDown(with event: NSEvent) { app?.toggle() }
}

private final class Words: NSTextField {
    override func draw(_ dirtyRect: NSRect) {
        NSGraphicsContext.current?.cgContext.setShouldSmoothFonts(false)  // else the letters come out bolder than on the page
        super.draw(dirtyRect)
    }
}

/// A slip of the panel's own paper, with the panel's room around it for the shadow.
final class NotePanel: Overlay {
    /// Opened from its file: it has no PostScript name, and such a typeface macOS forgets half a second after it was registered.
    static let type: NSFont = {
        let file = Bundle.main.url(forResource: "BarTab-Narrow", withExtension: "ttf")!
        let found = CTFontManagerCreateFontDescriptorsFromURL(file as CFURL) as? [CTFontDescriptor]
        return found?.first.map { CTFontCreateWithFontDescriptor($0, 16, nil) as NSFont } ?? .monospacedSystemFont(ofSize: 13, weight: .regular)
    }()
    private let slip = Slip(), spoken: String
    private var expired = false

    init(_ note: Note, look: Look, still: Bool = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion) {
        func label(_ text: String, _ color: NSColor) -> NSTextField {
            let field = Words(labelWithString: text)
            field.font = Self.type; field.textColor = color
            field.maximumNumberOfLines = 1; field.lineBreakMode = .byTruncatingTail
            field.sizeToFit(); return field
        }
        let title = label(note.text, look.ink), count = label("and \(note.more) more", look.sub)
        let extra = note.more == 0 ? 0 : count.frame.width + 8, around = 30 + extra + 10, most: CGFloat = 360
        title.frame.size.width = min(title.frame.width, most - around)
        // Whole teeth only, and what that adds goes to both sides. Whole points keep the squares sharp on every screen.
        let teeth: CGFloat = look.torn ? 6 : 0, unit = max(1, teeth * 2), wanted = around + title.frame.width
        let width = (wanted / unit).rounded(.up) * unit, left = ((width - wanted) / 2).rounded(.down), line = teeth + 12
        spoken = note.text + (note.more == 0 ? "" : ", " + count.stringValue)
        super.init(size: NSSize(width: width + 40, height: teeth + 35 + 34))

        slip.frame = NSRect(x: 20, y: 34, width: width, height: teeth + 35)
        slip.wantsLayer = true
        contentView!.addSubview(slip)
        let paper = CAShapeLayer(), edge = CGMutablePath()
        if look.torn {
            edge.addLines(between: [CGPoint(x: 0, y: teeth), CGPoint(x: 0, y: slip.frame.height),
                                    CGPoint(x: width, y: slip.frame.height), CGPoint(x: width, y: teeth)])
            for x in stride(from: width, to: 0, by: -unit) {
                edge.addLine(to: CGPoint(x: x - teeth, y: 0)); edge.addLine(to: CGPoint(x: x - unit, y: teeth))
            }
            edge.closeSubpath()
        } else {
            edge.addRoundedRect(in: slip.bounds, cornerWidth: 10, cornerHeight: 10)
        }
        paper.path = edge; paper.fillColor = look.paper.cgColor; paper.contentsScale = 2
        paper.shadowPath = edge; paper.shadowOpacity = 0.32; paper.shadowRadius = 12; paper.shadowOffset = CGSize(width: 0, height: -10)
        slip.layer!.addSublayer(paper)

        // The letters are capitals, so the mark stands on their line and is as tall as they are.
        title.setFrameOrigin(NSPoint(x: left + 30, y: line - title.lastBaselineOffsetFromBottom))
        slip.addSubview(title)
        if note.more > 0 {
            count.setFrameOrigin(NSPoint(x: title.frame.maxX + 8, y: title.frame.minY))
            slip.addSubview(count)
        }
        let steps = Mark.steps(note.kind)
        for i in 0..<9 {
            let square = CALayer()
            square.frame = CGRect(x: left + 12 + CGFloat(i % 3) * 4, y: line + CGFloat(2 - i / 3) * 4, width: 3, height: 3)
            square.backgroundColor = (note.kind == .low && i > 5 ? look.red : look.mark).cgColor
            square.opacity = steps.last![i]
            slip.layer!.addSublayer(square)
            if steps.count > 1 && !still {
                let walk = CAKeyframeAnimation(keyPath: "opacity")
                walk.values = steps.map { $0[i] }
                walk.duration = 0.25 * Double(steps.count); walk.calculationMode = .discrete
                square.add(walk, forKey: nil)
            }
        }
        slip.addTrackingArea(NSTrackingArea(rect: .zero, options: [.activeAlways, .inVisibleRect, .mouseEnteredAndExited],
                                            owner: self, userInfo: nil))
    }

    func drop(from app: App) {
        slip.app = app
        sharingType = app.panel.sharingType
        show(at: app.status.origin(frame.size), over: 0.22) {
            self.perform(#selector(self.expire), with: nil, afterDelay: 5, inModes: [.common])
        }
        NSAccessibility.post(element: NSApp!, notification: .announcementRequested, userInfo: [
            .announcement: spoken, .priority: NSAccessibilityPriorityLevel.medium.rawValue])
    }

    override func mouseEntered(with event: NSEvent) {
        if expired { animation?.invalidate(); alphaValue = 1 }
    }
    override func mouseExited(with event: NSEvent) { if expired { expire() } }
    @objc private func expire() {
        expired = true
        if !convertToScreen(slip.frame).contains(NSEvent.mouseLocation) { fade(0.18) { self.slip.app?.dismissNote() } }
    }
    override func reset() {
        NSObject.cancelPreviousPerformRequests(withTarget: self, selector: #selector(expire), object: nil)
        super.reset()
    }
}
