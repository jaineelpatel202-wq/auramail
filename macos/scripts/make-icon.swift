// Renders the AuraMail app icon (gradient squircle + envelope + spark) to a PNG.
import AppKit

let size = CGFloat(Int(CommandLine.arguments[2]) ?? 1024)
let img = NSImage(size: NSSize(width: size, height: size))
img.lockFocus()
let inset = size * 0.1
let rect = NSRect(x: inset, y: inset, width: size - inset * 2, height: size - inset * 2)
let shape = NSBezierPath(roundedRect: rect, xRadius: rect.width * 0.225, yRadius: rect.width * 0.225)
NSGraphicsContext.current?.saveGraphicsState()
let shadow = NSShadow(); shadow.shadowBlurRadius = size * 0.03; shadow.shadowOffset = NSSize(width: 0, height: -size * 0.012)
shadow.shadowColor = NSColor.black.withAlphaComponent(0.3); shadow.set()
NSGradient(starting: NSColor(red: 0.43, green: 0.36, blue: 0.96, alpha: 1), ending: NSColor(red: 0.18, green: 0.48, blue: 0.92, alpha: 1))!
    .draw(in: shape, angle: -45)
NSGraphicsContext.current?.restoreGraphicsState()
// Envelope
let w = rect.width * 0.52, h = rect.width * 0.36
let env = NSRect(x: rect.midX - w / 2, y: rect.midY - h / 2 - rect.width * 0.02, width: w, height: h)
NSColor.white.setFill()
NSBezierPath(roundedRect: env, xRadius: w * 0.08, yRadius: w * 0.08).fill()
let flap = NSBezierPath()
flap.move(to: NSPoint(x: env.minX + w * 0.04, y: env.maxY - h * 0.08))
flap.line(to: NSPoint(x: env.midX, y: env.midY - h * 0.05))
flap.line(to: NSPoint(x: env.maxX - w * 0.04, y: env.maxY - h * 0.08))
flap.lineWidth = w * 0.06; flap.lineCapStyle = .round; flap.lineJoinStyle = .round
NSColor(red: 0.25, green: 0.42, blue: 0.94, alpha: 1).setStroke(); flap.stroke()
// Spark
let c = NSPoint(x: rect.maxX - rect.width * 0.2, y: rect.maxY - rect.width * 0.2), r = rect.width * 0.09
let spark = NSBezierPath()
for i in 0..<8 {
    let a = CGFloat(i) * .pi / 4 + .pi / 2
    let rr = i % 2 == 0 ? r : r * 0.28
    let p = NSPoint(x: c.x + cos(a) * rr, y: c.y + sin(a) * rr)
    i == 0 ? spark.move(to: p) : spark.line(to: p)
}
spark.close(); NSColor.white.setFill(); spark.fill()
img.unlockFocus()
let rep = NSBitmapImageRep(data: img.tiffRepresentation!)!
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
