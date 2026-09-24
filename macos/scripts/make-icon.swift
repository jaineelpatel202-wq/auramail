// Renders the AuraMail app icon to a PNG: scripts/make-icon.swift <out.png> <pixels>
//
// A macOS icon has to read at 16pt as well as 1024, so it is two shapes and nothing else: the squircle every Mac
// icon has worn since Big Sur, and a white envelope on it. The "aura" is a light sweep behind the envelope — it
// gives the icon its identity at large sizes and simply disappears into the gradient at small ones, which is the
// right way round. No sparkle: every AI product has one, and it turns to mush below 32pt.
import AppKit

let out = CommandLine.arguments[1]
let size = CGFloat(Int(CommandLine.arguments[2]) ?? 1024)

// Draw into a bitmap of exactly `size` PIXELS. Going through NSImage.lockFocus() instead would use the display's
// backing scale, so on a Retina Mac every icon came out at twice its nominal size and actool rejected the whole
// set — leaving the app with no icon at all and no error loud enough to notice.
let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil, pixelsWide: Int(size), pixelsHigh: Int(size),
    bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
    colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
rep.size = NSSize(width: size, height: size)
NSGraphicsContext.saveGraphicsState()
let ctx = NSGraphicsContext(bitmapImageRep: rep)!
NSGraphicsContext.current = ctx
ctx.imageInterpolation = .high

// Apple's grid: the art sits in the middle ~80% with a soft contact shadow under it.
let inset = size * 0.094
let rect = NSRect(x: inset, y: inset, width: size - inset * 2, height: size - inset * 2)
let radius = rect.width * 0.2237
let shape = NSBezierPath(roundedRect: rect, xRadius: radius, yRadius: radius)

ctx.saveGraphicsState()
let shadow = NSShadow()
shadow.shadowBlurRadius = size * 0.035
shadow.shadowOffset = NSSize(width: 0, height: -size * 0.016)
shadow.shadowColor = NSColor.black.withAlphaComponent(0.34)
shadow.set()
// Indigo into violet, not Apple Mail's sky blue — the tile colour is what tells the two apart in a full Dock.
NSGradient(colors: [NSColor(srgbRed: 0.20, green: 0.11, blue: 0.52, alpha: 1),
                    NSColor(srgbRed: 0.38, green: 0.19, blue: 0.86, alpha: 1),
                    NSColor(srgbRed: 0.35, green: 0.35, blue: 0.98, alpha: 1)],
           atLocations: [0, 0.52, 1], colorSpace: .sRGB)!.draw(in: shape, angle: -72)
ctx.restoreGraphicsState()

ctx.saveGraphicsState()
shape.addClip()

/// A soft pool of light. These are the aura: they carry the identity at 512 and melt into the tile at 16.
func sweep(_ color: NSColor, cx: CGFloat, cy: CGFloat, r: CGFloat, alpha: CGFloat) {
    let g = NSGradient(starting: color.withAlphaComponent(alpha), ending: color.withAlphaComponent(0))!
    g.draw(fromCenter: NSPoint(x: cx, y: cy), radius: 0, toCenter: NSPoint(x: cx, y: cy), radius: r, options: [])
}
sweep(NSColor(srgbRed: 0.30, green: 0.95, blue: 0.86, alpha: 1), cx: rect.minX + rect.width * 0.10, cy: rect.minY + rect.height * 0.16, r: rect.width * 0.72, alpha: 0.62)
sweep(NSColor(srgbRed: 0.42, green: 0.86, blue: 1.00, alpha: 1), cx: rect.maxX - rect.width * 0.08, cy: rect.minY + rect.height * 0.40, r: rect.width * 0.58, alpha: 0.48)
sweep(NSColor(srgbRed: 0.98, green: 0.55, blue: 0.92, alpha: 1), cx: rect.minX + rect.width * 0.72, cy: rect.maxY - rect.height * 0.06, r: rect.width * 0.48, alpha: 0.42)

// The light along the top edge that gives the tile its thickness.
NSGradient(starting: NSColor.white.withAlphaComponent(0.22), ending: NSColor.white.withAlphaComponent(0))!
    .draw(in: NSRect(x: rect.minX, y: rect.maxY - rect.height * 0.26, width: rect.width, height: rect.height * 0.26), angle: -90)

// An open envelope with the letter standing out of it: still obviously mail at 16pt, and not the closed
// front-flap envelope that macOS Mail already owns.
let w = rect.width * 0.62, h = w * 0.60
let env = NSRect(x: rect.midX - w / 2, y: rect.minY + rect.height * 0.20, width: w, height: h)
let corner = w * 0.075

let envShadow = NSShadow()
envShadow.shadowBlurRadius = size * 0.024
envShadow.shadowOffset = NSSize(width: 0, height: -size * 0.009)
envShadow.shadowColor = NSColor(srgbRed: 0.05, green: 0.02, blue: 0.25, alpha: 0.45)

// The letter, rising out of the envelope and catching the aura.
let card = NSRect(x: env.minX + w * 0.15, y: env.midY - h * 0.06, width: w * 0.70, height: h * 0.92)
ctx.saveGraphicsState()
envShadow.set()
NSGradient(starting: NSColor.white, ending: NSColor(srgbRed: 0.85, green: 0.92, blue: 1, alpha: 1))!
    .draw(in: NSBezierPath(roundedRect: card, xRadius: corner * 0.8, yRadius: corner * 0.8), angle: -90)
ctx.restoreGraphicsState()

// Two ruled lines on the letter — dropped below 128pt, where they would only smear.
if size >= 128 {
    NSColor(srgbRed: 0.42, green: 0.30, blue: 0.92, alpha: 0.5).setFill()
    for i in 0..<2 {
        let y = card.maxY - card.height * (0.30 + CGFloat(i) * 0.20)
        let line = NSRect(x: card.minX + card.width * 0.16, y: y, width: card.width * (i == 0 ? 0.68 : 0.46), height: card.height * 0.055)
        NSBezierPath(roundedRect: line, xRadius: line.height / 2, yRadius: line.height / 2).fill()
    }
}

// The front of the envelope, in front of the letter.
ctx.saveGraphicsState()
envShadow.set()
let front = NSBezierPath()
front.move(to: NSPoint(x: env.minX, y: env.maxY - h * 0.30))
front.line(to: NSPoint(x: env.midX, y: env.minY + h * 0.16))
front.line(to: NSPoint(x: env.maxX, y: env.maxY - h * 0.30))
front.line(to: NSPoint(x: env.maxX, y: env.minY + corner))
front.appendArc(withCenter: NSPoint(x: env.maxX - corner, y: env.minY + corner), radius: corner, startAngle: 0, endAngle: -90, clockwise: true)
front.line(to: NSPoint(x: env.minX + corner, y: env.minY))
front.appendArc(withCenter: NSPoint(x: env.minX + corner, y: env.minY + corner), radius: corner, startAngle: -90, endAngle: 180, clockwise: true)
front.close()
NSGradient(starting: NSColor.white, ending: NSColor(srgbRed: 0.78, green: 0.86, blue: 1, alpha: 1))!.draw(in: front, angle: -90)
ctx.restoreGraphicsState()

ctx.restoreGraphicsState()
NSGraphicsContext.restoreGraphicsState()

try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: out))
