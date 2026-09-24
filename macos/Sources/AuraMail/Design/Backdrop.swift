import SwiftUI
import AppKit
import QuartzCore

/// The web app's animated backdrop: four soft colour orbs drifting slowly behind the glass.
/// Drawn with Core Animation radial-gradient layers, so the motion runs on the GPU with no per-frame work.
struct AuraBackdrop: NSViewRepresentable {
    @Environment(\.aura) private var theme

    func makeNSView(context: Context) -> OrbView { OrbView() }

    func updateNSView(_ view: OrbView, context: Context) {
        view.configure(backdrop: theme.backdrop, glass: theme.glass, animated: !theme.reduceMotion, solid: theme.solid)
    }
}

final class OrbView: NSView {
    private let base = CALayer()
    private let glowA = CAGradientLayer()
    private let glowB = CAGradientLayer()
    private var orbs: [CAGradientLayer] = []
    private var backdrop = "aurora"
    private var glass = "standard"
    private var animated = true
    private var solid = false
    private var laidOutSize: CGSize = .zero

    static let light: [String: [String]] = [
        "aurora": ["7cc4ff", "c7a4ff", "ffc6a8", "9ff0d8"],
        "ocean": ["67e8f9", "93c5fd", "a5b4fc", "5eead4"],
        "sunset": ["fdba74", "f9a8d4", "fcd34d", "c4b5fd"],
        "forest": ["86efac", "bef264", "5eead4", "fde68a"],
        "mono": ["cbd5e1", "e2e8f0", "d4d4d8", "e5e7eb"],
    ]
    static let dark: [String: [String]] = [
        "aurora": ["1d4ed8", "7c3aed", "be185d", "0f766e"],
        "ocean": ["0e7490", "1d4ed8", "4338ca", "0f766e"],
        "sunset": ["c2410c", "9d174d", "a16207", "6d28d9"],
        "forest": ["15803d", "4d7c0f", "0f766e", "a16207"],
        "mono": ["334155", "1e293b", "3f3f46", "27272a"],
    ]

    override init(frame: NSRect) {
        super.init(frame: frame)
        wantsLayer = true
        layer = CALayer()
        layer?.masksToBounds = true
        layer?.addSublayer(base)
        for g in [glowA, glowB] { g.type = .radial; base.addSublayer(g) }
        for _ in 0..<4 {
            let o = CAGradientLayer()
            o.type = .radial
            o.startPoint = CGPoint(x: 0.5, y: 0.5)
            o.endPoint = CGPoint(x: 1, y: 1)
            o.locations = [0, 0.3, 0.62, 1]
            base.addSublayer(o)
            orbs.append(o)
        }
    }

    required init?(coder: NSCoder) { fatalError() }

    override var isFlipped: Bool { true }
    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    private var isDark: Bool { effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua }

    func configure(backdrop: String, glass: String, animated: Bool, solid: Bool) {
        let changed = backdrop != self.backdrop || glass != self.glass || animated != self.animated || solid != self.solid
        self.backdrop = backdrop
        self.glass = glass
        self.animated = animated
        self.solid = solid
        applyColors()
        if changed {
            laidOutSize = .zero
            if solid { for o in orbs { o.removeAllAnimations() } }
            needsLayout = true
        }
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        applyColors()
    }

    private func applyColors() {
        CATransaction.begin()
        CATransaction.setAnimationDuration(0.6)
        let dark = isDark
        let palette = (dark ? Self.dark : Self.light)[backdrop] ?? Self.light["aurora"]!
        base.backgroundColor = NSColor(hex: solid ? (dark ? "0b0d12" : "eef0f4") : (dark ? "07080c" : "e9edf4")).cgColor
        // The plain surface has nothing to show through its panels, so the orbs are hidden outright rather than
        // faded out: a hidden layer is not composited and its drift animation is torn down (see startMotion).
        let opacity: Float = dark ? (glass == "strong" ? 0.6 : glass == "subtle" ? 0.34 : 0.45) : (glass == "strong" ? 0.85 : glass == "subtle" ? 0.5 : 0.7)
        for (i, o) in orbs.enumerated() {
            o.isHidden = solid
            guard !solid else { continue }
            let c = NSColor(hex: palette[i])
            o.colors = [c.withAlphaComponent(1), c.withAlphaComponent(0.82), c.withAlphaComponent(0.3), c.withAlphaComponent(0)].map(\.cgColor)
            o.opacity = opacity
        }
        for (g, hex, a) in [(glowA, palette[0], 0.25), (glowB, palette[1], 0.22)] {
            g.isHidden = solid
            guard !solid else { continue }
            let c = NSColor(hex: hex)
            g.colors = [c.withAlphaComponent(a), c.withAlphaComponent(0)].map(\.cgColor)
        }
        CATransaction.commit()
    }

    override func layout() {
        super.layout()
        let size = bounds.size
        guard size.width > 0, size.height > 0 else { return }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        base.frame = bounds
        // Two very large soft glows in opposite corners (web body background)
        glowA.frame = CGRect(x: -0.4 * size.width, y: -0.55 * size.height, width: 1.2 * size.width, height: 1.2 * size.height)
        glowA.startPoint = CGPoint(x: 0.5, y: 0.5); glowA.endPoint = CGPoint(x: 1, y: 1)
        glowB.frame = CGRect(x: 0.45 * size.width, y: 0.4 * size.height, width: 1.1 * size.width, height: 1.1 * size.height)
        glowB.startPoint = CGPoint(x: 0.5, y: 0.5); glowB.endPoint = CGPoint(x: 1, y: 1)

        // Orb geometry mirrors .backdrop-orbs in index.css (vw/vh → fractions of the window), a little larger since
        // a radial gradient is softer at the edge than a blurred disc.
        let w = size.width, h = size.height
        let specs: [(CGFloat, CGFloat, CGFloat)] = [   // diameter (×w), centre x, centre y
            (0.62, -0.08 + 0.23, -0.12 * w / h + 0.23 * w / h),
            (0.52, 1 + 0.10 - 0.19, 0.08 + 0.19 * w / h),
            (0.48, 0.26 + 0.17, 1 + 0.16 * w / h - 0.17 * w / h),
            (0.36, 1 - 0.18 - 0.12, 1 - 0.04 - 0.12 * w / h),
        ]
        for (i, o) in orbs.enumerated() {
            let d = specs[i].0 * w
            o.bounds = CGRect(x: 0, y: 0, width: d, height: d)
            o.position = CGPoint(x: specs[i].1 * w, y: specs[i].2 * h)
        }
        CATransaction.commit()

        if size != laidOutSize {
            laidOutSize = size
            startMotion(size)
        }
    }

    private func startMotion(_ size: CGSize) {
        for o in orbs { o.removeAllAnimations() }
        guard animated, !solid else { return }
        let w = size.width, h = size.height
        // (dx, dy, scaleFrom, scaleTo, duration, reversed) — web keyframes orb-a / orb-b / orb-c / orb-a reversed
        let moves: [(CGFloat, CGFloat, CGFloat, CGFloat, Double, Bool)] = [
            (0.08 * w, 0.06 * h, 1, 1.12, 26, false),
            (-0.10 * w, 0.10 * h, 1, 0.92, 32, false),
            (0.06 * w, -0.08 * h, 1.05, 0.95, 36, false),
            (0.08 * w, 0.06 * h, 1, 1.12, 40, true),
        ]
        for (i, o) in orbs.enumerated() {
            let m = moves[i]
            var from = CATransform3DMakeScale(m.2, m.2, 1)
            var to = CATransform3DConcat(CATransform3DMakeScale(m.3, m.3, 1), CATransform3DMakeTranslation(m.0, m.1, 0))
            if m.5 { swap(&from, &to) }
            let a = CABasicAnimation(keyPath: "transform")
            a.fromValue = NSValue(caTransform3D: from)
            a.toValue = NSValue(caTransform3D: to)
            a.duration = m.4
            a.autoreverses = true
            a.repeatCount = .infinity
            a.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
            a.isRemovedOnCompletion = false
            o.add(a, forKey: "drift")
        }
    }
}
