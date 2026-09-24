import SwiftUI
import AppKit

// Design tokens translated from client/src/styles/index.css. Colours are dynamic NSColors, so they follow
// the window's light/dark appearance automatically. Secondary text stays well above 4.5:1 contrast.

extension NSColor {
    convenience init(hex: String, alpha: CGFloat = 1) {
        var h = hex.trimmingCharacters(in: CharacterSet(charactersIn: "#"))
        if h.count == 3 { h = h.map { "\($0)\($0)" }.joined() }
        let v = UInt64(h.prefix(6), radix: 16) ?? 0x0A6CFF
        self.init(srgbRed: CGFloat((v >> 16) & 0xFF) / 255, green: CGFloat((v >> 8) & 0xFF) / 255, blue: CGFloat(v & 0xFF) / 255, alpha: alpha)
    }

    static func dynamic(_ light: NSColor, _ dark: NSColor) -> NSColor {
        NSColor(name: nil) { ap in ap.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? dark : light }
    }
}

extension Color {
    static func dyn(_ light: String, _ dark: String, _ la: CGFloat = 1, _ da: CGFloat = 1) -> Color {
        Color(nsColor: .dynamic(NSColor(hex: light, alpha: la), NSColor(hex: dark, alpha: da)))
    }
}

extension ShapeStyle where Self == Color {
    /// Primary text
    static var ink: Color { .dyn("0a0c10", "f6f7f9") }
    /// Secondary text (#2f3440 / #d2d6de) — never faint
    static var ink2: Color { .dyn("2f3440", "d2d6de") }
    /// Tertiary text (#535a68 / #a4abb8) — still ≥ 4.5:1 on glass
    static var ink3: Color { .dyn("535a68", "a4abb8") }
    static var wash: Color { .dyn("0f172a", "ffffff", 0.045, 0.06) }
    static var washHover: Color { .dyn("0f172a", "ffffff", 0.07, 0.09) }
    static var washActive: Color { .dyn("0f172a", "ffffff", 0.1, 0.13) }
    static var hairline: Color { .dyn("0f172a", "ffffff", 0.1, 0.1) }
    static var inputFill: Color { .dyn("ffffff", "0a0b10", 0.85, 0.55) }
    static var inputBorder: Color { .dyn("0f172a", "ffffff", 0.16, 0.16) }
    static var success: Color { .dyn("16813a", "4ade80") }
    static var warning: Color { .dyn("9a5b00", "fbbf24") }
    static var danger: Color { .dyn("d0182f", "ff6b7d") }
    static var info: Color { .dyn("0a6bd6", "60a5fa") }
    static var paper: Color { Color(nsColor: .white) }
    static var glassBorder: Color { .dyn("ffffff", "ffffff", 0.75, 0.09) }
    static var glassEdge: Color { .dyn("0f172a", "000000", 0.09, 0.5) }
    static var glassStrong: Color { .dyn("ffffff", "20222c", 0.9, 0.9) }
    static var canvas: Color { .dyn("e9edf4", "07080c") }

    /* Solid surface — the plain, businesslike theme: opaque panels, a real border, no blur. */
    static var solidCanvas: Color { .dyn("eef0f4", "0b0d12") }
    static var solidPanel: Color { .dyn("ffffff", "14171e") }
    static var solidPanelStrong: Color { .dyn("ffffff", "191d26") }
    static var solidBorder: Color { .dyn("d9dee7", "262b36") }
    /// A Mac sidebar sits a shade back from the content it lists.
    static var solidSidebar: Color { .dyn("f1f3f7", "101319") }
}

/* ───────── Accent ───────── */

enum Accent {
    static let names = ["blue", "indigo", "violet", "pink", "rose", "orange", "amber", "emerald", "teal", "cyan", "graphite"]
    static let labels = ["blue": "Blue", "indigo": "Indigo", "violet": "Violet", "pink": "Pink", "rose": "Rose", "orange": "Orange",
                         "amber": "Amber", "emerald": "Emerald", "teal": "Teal", "cyan": "Cyan", "graphite": "Graphite"]

    // light, dark
    private static let fill: [String: (String, String)] = [
        "blue": ("0a6cff", "2f86ff"), "indigo": ("4f46e5", "6366f1"), "violet": ("7c3aed", "8b5cf6"), "pink": ("db2777", "db2777"),
        "rose": ("e11d48", "e11d48"), "orange": ("ea580c", "ea580c"), "amber": ("b45309", "b45309"), "emerald": ("047857", "059669"),
        "teal": ("0f766e", "0d9488"), "cyan": ("0e7490", "0891b2"), "graphite": ("374151", "4b5563"),
    ]
    private static let text: [String: (String, String)] = [
        "blue": ("0858cc", "7fb5ff"), "indigo": ("4338ca", "a5b4fc"), "violet": ("6d28d9", "c4b5fd"), "pink": ("be185d", "f9a8d4"),
        "rose": ("be123c", "fda4af"), "orange": ("c2410c", "fdba74"), "amber": ("92400e", "fcd34d"), "emerald": ("047857", "6ee7b7"),
        "teal": ("0f766e", "5eead4"), "cyan": ("0e7490", "67e8f9"), "graphite": ("1f2937", "e5e7eb"),
    ]

    static func color(_ name: String?) -> Color { let p = fill[name ?? "blue"] ?? fill["blue"]!; return .dyn(p.0, p.1) }
    /// Readable accent for text on glass
    static func text(_ name: String?) -> Color { let p = text[name ?? "blue"] ?? text["blue"]!; return .dyn(p.0, p.1) }
    static func soft(_ name: String?) -> Color { let p = fill[name ?? "blue"] ?? fill["blue"]!; return .dyn(p.0, p.1, 0.12, 0.22) }
    /// Mid-tone swatch (labels, avatars) — same in both modes
    static func swatch(_ name: String?) -> Color {
        let s = ["blue": "2563eb", "indigo": "4f46e5", "violet": "7c3aed", "pink": "db2777", "rose": "e11d48", "orange": "ea580c",
                 "amber": "d97706", "emerald": "059669", "teal": "0d9488", "cyan": "0891b2", "graphite": "4b5563"]
        return Color(hex: s[name ?? "blue"] ?? "4b5563")
    }
}

/* ───────── Theme environment ───────── */

struct AuraTheme: Equatable {
    var accentName = "blue"
    var backdrop = "aurora"
    var glass = "standard"
    /// Plain panels instead of frosted ones, with no moving backdrop behind them.
    var solid = false
    var compact = false
    var fontScale: CGFloat = 1
    var reduceMotion = false
    var dark = false

    var accent: Color { Accent.color(accentName) }
    var accentText: Color { Accent.text(accentName) }
    var accentSoft: Color { Accent.soft(accentName) }

    /// Vertical padding for list rows
    var rowPad: CGFloat { compact ? 6 : 10 }

    /// Translucent tint laid over the system material (web --glass)
    var glassFill: Color {
        let l: CGFloat = glass == "subtle" ? 0.86 : glass == "strong" ? 0.6 : 0.74
        let d: CGFloat = glass == "subtle" ? 0.86 : glass == "strong" ? 0.58 : 0.7
        return .dyn("ffffff", "1a1c24", l, d)
    }

    /// Panel corners. The big soft radii are what make a desktop window read as a web page wearing a title bar, so
    /// on the Mac surface a pane is square and sits flush, the way a native split view does. Things that genuinely
    /// float — popovers, toasts, the sign-in card — keep a small radius (see `floating`).
    func panelRadius(_ radius: CGFloat, floating: Bool = false) -> CGFloat { solid ? (floating ? 8 : 0) : radius }

    /// Gap between top-level panes: a hairline of the window colour on the Mac surface, a real gutter on glass.
    var paneGap: CGFloat { solid ? 1 : 10 }
    /// Inset around the whole pane group.
    var paneInset: CGFloat { solid ? 0 : 10 }
    /// Selected/hover background corners inside a list.
    var rowRadius: CGFloat { solid ? 4 : 12 }

    var spring: Animation? { reduceMotion ? .easeInOut(duration: 0.15) : .spring(response: 0.34, dampingFraction: 0.86) }

    init() {}
    init(_ a: UserSettings.Appearance, dark: Bool) {
        accentName = a.accent
        backdrop = a.backdrop
        glass = a.glass
        solid = a.surface == "solid"
        compact = a.density == "compact"
        fontScale = a.fontSize == "small" ? 0.92 : a.fontSize == "large" ? 1.12 : 1
        reduceMotion = a.reduceMotion
        self.dark = dark
    }
}

private struct AuraThemeKey: EnvironmentKey { static let defaultValue = AuraTheme() }

extension EnvironmentValues {
    var aura: AuraTheme {
        get { self[AuraThemeKey.self] }
        set { self[AuraThemeKey.self] = newValue }
    }
}

/// Resolves the theme from the user's settings + the effective colour scheme and publishes it to the subtree.
struct AuraThemed: ViewModifier {
    let appearance: UserSettings.Appearance
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        let t = AuraTheme(appearance, dark: scheme == .dark)
        content
            .environment(\.aura, t)
            .tint(t.accent)
            .foregroundStyle(.ink)
    }
}

extension UserSettings.Appearance {
    var colorScheme: ColorScheme? { mode == "dark" ? .dark : mode == "system" ? nil : .light }
}

extension View {
    /// Applies the AuraMail theme (accent, fonts, glass level) for these appearance settings.
    func auraTheme(_ a: UserSettings.Appearance) -> some View {
        modifier(AuraThemed(appearance: a)).preferredColorScheme(a.colorScheme)
    }

    /// System font scaled by the user's text-size setting.
    func auraFont(_ size: CGFloat, _ weight: Font.Weight = .regular, design: Font.Design = .default) -> some View {
        modifier(AuraFont(size: size, weight: weight, design: design))
    }
}

struct AuraFont: ViewModifier {
    let size: CGFloat
    let weight: Font.Weight
    let design: Font.Design
    @Environment(\.aura) private var t
    func body(content: Content) -> some View {
        content.font(.system(size: (size * t.fontScale).rounded(.toNearestOrAwayFromZero), weight: weight, design: design))
    }
}
