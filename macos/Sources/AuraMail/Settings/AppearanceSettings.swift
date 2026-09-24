import SwiftUI

struct AppearanceSettings: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var t

    private let modes: [(String, String, String)] = [("light", "Light", "Default"), ("dark", "Dark", "Easy on the eyes"), ("system", "Automatic", "Follows your Mac")]
    private let glass: [(String, String, String)] = [("subtle", "Subtle", "More solid, calmer"), ("standard", "Standard", "Balanced frost"), ("strong", "Strong", "Most translucent")]
    private let surfaces: [(String, String, String)] = [("solid", "Mac", "Plain panels, square edges, no blur"), ("glass", "Glass", "Frosted panels over a drifting backdrop")]
    private let backdrops: [(String, String)] = [("aurora", "Aurora"), ("ocean", "Ocean"), ("sunset", "Sunset"), ("forest", "Forest"), ("mono", "Mono")]

    var body: some View {
        let a = model.settings.appearance
        SectionPage(section: .appearance) {
            SettingsGroup(title: "Appearance") {
                HStack(spacing: 16) {
                    ForEach(modes, id: \.0) { m in
                        PreviewTile(selected: a.mode == m.0, title: m.1, hint: m.2, height: 92) {
                            model.save(["appearance": ["mode": m.0]])
                        } preview: {
                            if m.0 == "system" {
                                ZStack {
                                    MiniWindow(dark: false)
                                    MiniWindow(dark: true).mask(DiagonalMask())
                                }
                            } else {
                                MiniWindow(dark: m.0 == "dark")
                            }
                        }
                    }
                }
            }

            SettingsCard {
                SettingRow(title: "Accent color", description: "\(Accent.labels[a.accent] ?? a.accent) — used for buttons, selection and highlights.", stacked: true) {
                    AccentSwatches(selection: a.accent) { model.save(["appearance": ["accent": $0]]) }
                }
                if a.surface != "solid" {
                SettingRow(title: "Backdrop", description: "The softly moving colors behind the glass.", stacked: true) {
                    HStack(spacing: 12) {
                        ForEach(backdrops, id: \.0) { b in
                            let on = a.backdrop == b.0
                            Button { model.save(["appearance": ["backdrop": b.0]]) } label: {
                                VStack(spacing: 6) {
                                    BackdropSwatch(name: b.0, dark: t.dark)
                                        .frame(height: 54)
                                        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(on ? t.accent : Color.hairline, lineWidth: on ? 2.5 : 1))
                                    Text(b.1).auraFont(12, on ? .semibold : .medium).foregroundStyle(on ? t.accentText : Color.ink2)
                                }
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                }
            }

            SettingsGroup(title: "Surface", description: "Applies to this Mac only — your other devices keep their own.") {
                HStack(spacing: 16) {
                    ForEach(surfaces, id: \.0) { sf in
                        PreviewTile(selected: a.surface == sf.0, title: sf.1, hint: sf.2, height: 84) {
                            model.surface = sf.0
                        } preview: {
                            SurfaceSwatch(solid: sf.0 == "solid", dark: t.dark, backdrop: a.backdrop)
                        }
                    }
                }
            }

            if a.surface != "solid" {
            SettingsGroup(title: "Glass") {
                HStack(spacing: 16) {
                    ForEach(glass, id: \.0) { g in
                        PreviewTile(selected: a.glass == g.0, title: g.1, hint: g.2, height: 84) {
                            model.save(["appearance": ["glass": g.0]])
                        } preview: {
                            GlassSwatch(level: g.0, dark: t.dark, backdrop: a.backdrop)
                        }
                    }
                }
            }
            }

            SettingsGroup(title: "Layout & text") {
                SettingsCard {
                    SettingRow(title: "Density", description: a.density == "compact" ? "Tighter rows — more messages on screen." : "Airy rows with generous spacing.") {
                        Segmented(options: [.init(value: "comfortable", label: "Comfortable", symbol: "rectangle.grid.1x2"),
                                            .init(value: "compact", label: "Compact", symbol: "rectangle.grid.1x3")],
                                  selection: a.density) { model.save(["appearance": ["density": $0]]) }
                    }
                    SettingRow(title: "Text size", description: "Scales text across the whole app.") {
                        TextSizePicker(selection: a.fontSize) { model.save(["appearance": ["fontSize": $0]]) }
                    }
                    ToggleRow(title: "Reduce motion", description: "Replace sliding and springy animations with simple fades, and keep the backdrop still.",
                              icon: "water.waves", isOn: a.reduceMotion) { model.save(["appearance": ["reduceMotion": $0]]) }
                    SettingRow(title: "Message body", description: a.emailBodyTheme == "paper" ? "Paper — always a white sheet with dark text." : "Adaptive — re-colors emails to match dark mode.") {
                        Segmented(options: [.init(value: "paper", label: "Paper"), .init(value: "adaptive", label: "Adaptive")],
                                  selection: a.emailBodyTheme) { model.save(["appearance": ["emailBodyTheme": $0]]) }
                    }
                }
            }
        }
    }
}

/// Selectable tile with a picture on top and a caption underneath.
struct PreviewTile<Preview: View>: View {
    let selected: Bool
    let title: String
    var hint: String? = nil
    var height: CGFloat = 90
    let action: () -> Void
    @ViewBuilder var preview: Preview
    @Environment(\.aura) private var t
    @State private var hover = false

    var body: some View {
        Button(action: action) {
            VStack(spacing: 9) {
                preview
                    .frame(height: height)
                    .frame(maxWidth: .infinity)
                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(selected ? t.accent : Color.hairline, lineWidth: selected ? 2.5 : 1))
                    .shadow(color: .black.opacity(hover ? 0.14 : 0.06), radius: hover ? 10 : 4, y: 3)
                VStack(spacing: 1) {
                    Text(title).auraFont(13, .semibold).foregroundStyle(selected ? t.accentText : Color.ink)
                    if let hint { Text(hint).auraFont(11.5).foregroundStyle(.ink3) }
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hover = $0 }
        .animation(.easeOut(duration: 0.15), value: hover)
    }
}

/// Miniature AuraMail window with fixed palettes, so it previews the mode rather than the current theme.
struct MiniWindow: View {
    let dark: Bool
    @Environment(\.aura) private var t

    var body: some View {
        let bg = Color(hex: dark ? "07080c" : "e9edf4")
        let glass = dark ? Color(hex: "20222c").opacity(0.86) : Color.white.opacity(0.84)
        let strong = dark ? Color.white.opacity(0.9) : Color.black.opacity(0.75)
        let soft = dark ? Color.white.opacity(0.28) : Color.black.opacity(0.16)
        GeometryReader { g in
            ZStack(alignment: .topLeading) {
                bg
                Circle().fill(Color(hex: dark ? "1d4ed8" : "7cc4ff").opacity(dark ? 0.65 : 0.8)).frame(width: g.size.width * 0.6, height: g.size.width * 0.6).blur(radius: 16)
                    .offset(x: -g.size.width * 0.12, y: -g.size.height * 0.3)
                Circle().fill(Color(hex: dark ? "7c3aed" : "c7a4ff").opacity(dark ? 0.6 : 0.75)).frame(width: g.size.width * 0.6, height: g.size.width * 0.6).blur(radius: 16)
                    .offset(x: g.size.width * 0.55, y: g.size.height * 0.35)
                HStack(spacing: 0) {
                    VStack(alignment: .leading, spacing: 5) {
                        HStack(spacing: 3) { ForEach(["ff5f57", "febc2e", "28c840"], id: \.self) { Circle().fill(Color(hex: $0)).frame(width: 5, height: 5) } }
                            .padding(.bottom, 3)
                        Capsule().fill(t.accent).frame(width: 26, height: 5)
                        Capsule().fill(soft).frame(width: 22, height: 5)
                        Capsule().fill(soft).frame(width: 24, height: 5)
                    }
                    .padding(8)
                    .frame(maxHeight: .infinity, alignment: .top)
                    .background(dark ? Color.white.opacity(0.04) : Color.black.opacity(0.035))
                    VStack(alignment: .leading, spacing: 7) {
                        ForEach(0..<3, id: \.self) { i in
                            HStack(spacing: 5) {
                                Circle().fill(i == 0 ? t.accent : soft).frame(width: 9, height: 9)
                                VStack(alignment: .leading, spacing: 3) {
                                    Capsule().fill(strong).frame(width: [44, 34, 40][i], height: 4)
                                    Capsule().fill(soft).frame(width: [64, 50, 58][i], height: 3)
                                }
                            }
                        }
                    }
                    .padding(8)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                }
                .frame(width: g.size.width * 0.92, height: g.size.height * 0.9, alignment: .topLeading)
                .background(glass)
                .clipShape(UnevenRoundedRectangle(topLeadingRadius: 9))
                .shadow(color: .black.opacity(0.25), radius: 8, y: 4)
                .offset(x: g.size.width * 0.1, y: g.size.height * 0.14)
            }
        }
    }
}

private struct DiagonalMask: Shape {
    func path(in r: CGRect) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: r.width * 0.58, y: 0))
        p.addLine(to: CGPoint(x: r.width, y: 0))
        p.addLine(to: CGPoint(x: r.width, y: r.height))
        p.addLine(to: CGPoint(x: r.width * 0.42, y: r.height))
        p.closeSubpath()
        return p
    }
}

struct BackdropSwatch: View {
    let name: String
    let dark: Bool
    var body: some View {
        let c = ((dark ? OrbView.dark : OrbView.light)[name] ?? OrbView.light["aurora"]!).map { Color(hex: $0) }
        GeometryReader { g in
            ZStack {
                Color(hex: dark ? "07080c" : "e9edf4")
                RadialGradient(colors: [c[0], .clear], center: UnitPoint(x: 0.18, y: 0.22), startRadius: 0, endRadius: g.size.width * 0.55)
                RadialGradient(colors: [c[1], .clear], center: UnitPoint(x: 0.85, y: 0.18), startRadius: 0, endRadius: g.size.width * 0.5)
                RadialGradient(colors: [c[2], .clear], center: UnitPoint(x: 0.45, y: 1.05), startRadius: 0, endRadius: g.size.width * 0.55)
                RadialGradient(colors: [c[3], .clear], center: UnitPoint(x: 0.92, y: 0.92), startRadius: 0, endRadius: g.size.width * 0.45)
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}

/// Side-by-side preview of the two surface styles: frosted over drifting orbs, or a plain panel on a flat ground.
private struct SurfaceSwatch: View {
    let solid: Bool
    let dark: Bool
    let backdrop: String
    @Environment(\.aura) private var t

    var body: some View {
        let c = ((dark ? OrbView.dark : OrbView.light)[backdrop] ?? OrbView.light["aurora"]!).map { Color(hex: $0) }
        ZStack {
            Color(hex: solid ? (dark ? "0b0d12" : "eef0f4") : (dark ? "07080c" : "e9edf4"))
            if !solid {
                Circle().fill(c[0]).frame(width: 64).offset(x: -60, y: -26)
                Circle().fill(c[1]).frame(width: 64).offset(x: 60, y: 28)
            }
            HStack(spacing: 8) {
                Circle().fill(t.accent).frame(width: 16, height: 16)
                VStack(alignment: .leading, spacing: 4) {
                    Capsule().fill(Color.ink).frame(width: 70, height: 6)
                    Capsule().fill(Color.ink3).frame(width: 50, height: 6)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 12)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background { if solid { Color.solidPanel } else { Color.clear.background(.ultraThinMaterial).background(Color.white.opacity(dark ? 0 : 0.74)) } }
            .clipShape(RoundedRectangle(cornerRadius: solid ? 6 : 10, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: solid ? 6 : 10, style: .continuous).strokeBorder(solid ? Color.solidBorder : Color.glassBorder))
            .padding(16)
        }
    }
}

private struct GlassSwatch: View {
    let level: String
    let dark: Bool
    let backdrop: String
    @Environment(\.aura) private var t

    var body: some View {
        let c = ((dark ? OrbView.dark : OrbView.light)[backdrop] ?? OrbView.light["aurora"]!).map { Color(hex: $0) }
        let fill = dark ? Color(hex: "1a1c24").opacity(level == "subtle" ? 0.86 : level == "strong" ? 0.58 : 0.7)
                        : Color.white.opacity(level == "subtle" ? 0.86 : level == "strong" ? 0.6 : 0.74)
        ZStack {
            Color(hex: dark ? "07080c" : "e9edf4")
            Circle().fill(c[0]).frame(width: 64).offset(x: -60, y: -26)
            Circle().fill(c[1]).frame(width: 64).offset(x: 60, y: 28)
            Circle().fill(c[2]).frame(width: 36).offset(x: 10, y: -6)
            HStack(spacing: 8) {
                Circle().fill(t.accent).frame(width: 16, height: 16)
                VStack(alignment: .leading, spacing: 4) {
                    Capsule().fill(Color.ink).frame(width: 70, height: 6)
                    Capsule().fill(Color.ink3).frame(width: 50, height: 6)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 12)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(.ultraThinMaterial.opacity(level == "subtle" ? 0.6 : 1))
            .background(fill)
            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Color.glassBorder))
            .padding(16)
        }
    }
}

struct TextSizePicker: View {
    let selection: String
    let onSelect: (String) -> Void
    @Namespace private var ns
    @Environment(\.aura) private var t

    var body: some View {
        HStack(spacing: 2) {
            ForEach([("small", 11.0), ("medium", 13.0), ("large", 15.5)], id: \.0) { v, size in
                let on = selection == v
                Button { withAnimation(t.spring) { onSelect(v) } } label: {
                    Text("Aa").font(.system(size: size, weight: .semibold)).foregroundStyle(on ? Color.ink : Color.ink2)
                        .frame(width: 44, height: 28)
                        .background {
                            if on {
                                RoundedRectangle(cornerRadius: 7, style: .continuous).fill(Color.glassStrong)
                                    .shadow(color: .black.opacity(0.12), radius: 2, y: 1).matchedGeometryEffect(id: "size", in: ns)
                            }
                        }
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .help(v.capitalized)
            }
        }
        .padding(2)
        .background(Color.washActive, in: RoundedRectangle(cornerRadius: 9, style: .continuous))
    }
}
