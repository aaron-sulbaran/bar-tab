import CoreGraphics
import ImageIO
import Foundation

@main
struct Icon {
    static func chunk(_ type: String, _ contents: Data) -> Data {
        let length = UInt32(contents.count + 8).bigEndian
        return Data(type.utf8) + withUnsafeBytes(of: length) { Data($0) } + contents
    }

    static func main() throws {
        let output = URL(fileURLWithPath: CommandLine.arguments[1])
        var icons = Data()
        let types = [(16, "icp4", "ic11"), (32, "icp5", "ic12"), (128, "ic07", "ic13"),
                     (256, "ic08", "ic14"), (512, "ic09", "ic10")]
        for (size, normal, retina) in types {
            for (pixels, type) in [(size, normal), (size * 2, retina)] {
                let ctx = CGContext(data: nil, width: pixels, height: pixels, bitsPerComponent: 8,
                    bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
                let unit = CGFloat(pixels) / 256
                ctx.scaleBy(x: unit, y: unit)
                func tile(_ x: Int, _ y: Int, _ side: Int, _ radius: CGFloat, _ r: CGFloat,
                          _ g: CGFloat, _ b: CGFloat, _ alpha: CGFloat = 1) {
                    ctx.setFillColor(red: r / 255, green: g / 255, blue: b / 255, alpha: alpha)
                    let rect = CGRect(x: x, y: y, width: side, height: side)
                    ctx.addPath(CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil))
                    ctx.fillPath()
                }
                tile(0, 0, 256, 57, 7, 18, 34)
                for i in 0..<25 {
                    let x = 38 + i % 5 * 37, y = 38 + i / 5 * 37, t = CGFloat(i / 5) / 2
                    if t <= 1 { tile(x, y, 32, 6, 143 - 121 * t, 220 - 106 * t, 255) }
                    else { tile(x, y, 32, 6, 255, 255, 255, 0.085) }
                }
                let png = NSMutableData()
                let dest = CGImageDestinationCreateWithData(png, "public.png" as CFString, 1, nil)!
                CGImageDestinationAddImage(dest, ctx.makeImage()!, nil)
                precondition(CGImageDestinationFinalize(dest))
                icons.append(chunk(type, png as Data))
            }
        }
        try chunk("icns", icons).write(to: output)
    }
}
