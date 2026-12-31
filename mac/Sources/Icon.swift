import CoreGraphics
import ImageIO
import Foundation

@main
struct Icon {
    // A receipt hangs out of its slot over the yellow counter, with the bars of the panel on it. All in shares of the side.
    static func draw(_ ctx: CGContext, _ side: CGFloat) {
        ctx.translateBy(x: 0, y: side); ctx.scaleBy(x: side, y: -side)  // from the top left
        func fill(_ hex: UInt32, _ alpha: CGFloat = 1) {
            ctx.setFillColor(red: CGFloat(hex >> 16) / 255, green: CGFloat(hex >> 8 & 255) / 255, blue: CGFloat(hex & 255) / 255, alpha: alpha)
        }
        let ink: UInt32 = 0x17191d, small = side < 40
        fill(0xf7c948)
        ctx.addPath(CGPath(roundedRect: CGRect(x: 0, y: 0, width: 1, height: 1), cornerWidth: 0.225, cornerHeight: 0.225, transform: nil)); ctx.fillPath()
        fill(ink); ctx.fill(CGRect(x: 0.13, y: 0.13, width: 0.74, height: small ? 0.07 : 0.05))
        let left = 0.18, right = 0.82, end = 0.86, teeth = small ? 4 : 8
        fill(0xeff1f4)
        ctx.move(to: CGPoint(x: left, y: 0.165)); ctx.addLine(to: CGPoint(x: right, y: 0.165)); ctx.addLine(to: CGPoint(x: right, y: end))
        for i in 0..<teeth {
            let step = (right - left) / Double(teeth)
            ctx.addLine(to: CGPoint(x: right - step * (Double(i) + 0.5), y: end + 0.04)); ctx.addLine(to: CGPoint(x: right - step * Double(i + 1), y: end))
        }
        ctx.fillPath()
        let width = 0.5 - 3 * 0.045, cell = width / 8, line = 0.5 / 6, hole = small ? 0 : 0.012
        for (i, level) in [2, 4, 6, 5].enumerated() {
            for row in 0..<6 {
                for column in 0..<2 {
                    if row < level { fill(i == 0 ? 0xb3141f : ink) } else if small { continue } else { fill(ink, 0.11) }
                    ctx.fill(CGRect(x: 0.25 + Double(i) * (2 * cell + 0.045) + Double(column) * cell, y: 0.76 - Double(row + 1) * line, width: cell - hole, height: line - hole))
                }
            }
        }
    }

    // Writes the pictures iconutil makes an icon from, into the folder it is given.
    static func main() throws {
        let folder = URL(fileURLWithPath: CommandLine.arguments[1])
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        for size in [16, 32, 128, 256, 512] {
            for scale in [1, 2] {
                let pixels = size * scale
                let ctx = CGContext(data: nil, width: pixels, height: pixels, bitsPerComponent: 8, bytesPerRow: 0,
                    space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
                draw(ctx, CGFloat(pixels))
                let file = folder.appendingPathComponent("icon_\(size)x\(size)\(scale == 2 ? "@2x" : "").png")
                let dest = CGImageDestinationCreateWithURL(file as CFURL, "public.png" as CFString, 1, nil)!
                CGImageDestinationAddImage(dest, ctx.makeImage()!, nil)
                precondition(CGImageDestinationFinalize(dest))
            }
        }
    }
}
