import SwiftUI
import AppKit

/* ───────────────────────── Glass ───────────────────────── */

/// Real macOS material with the web app's translucent tint, hairline edge and soft layered shadow.
struct GlassPanel: ViewModifier {
    var radius: CGFloat = 20
    var strong = false
    var shadow = true
    /// Popovers, toasts and sign-in cards genuinely sit above the window; panes do not.
    var floating = false
    /// A sidebar, which on the Mac surface sits a shade back from the content beside it.
    var sidebar = false
    @Environment(\.aura) private var t

    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: t.panelRadius(radius, floating: floating), style: .continuous)
        content
            .clipShape(shape)
            .background {
                if t.solid {
                    // No material, no blur. A pane is a flat opaque surface that meets its neighbours along a
                    // hairline; only something that floats gets an edge and a shadow of its own.
                    shape.fill(sidebar ? Color.solidSidebar : strong || floating ? Color.solidPanelStrong : Color.solidPanel)
                        .overlay { if floating { shape.strokeBorder(Color.solidBorder, lineWidth: 1) } }
                        .shadow(color: .black.opacity(floating && shadow ? (t.dark ? 0.5 : 0.14) : 0), radius: 14, y: 6)
                } else {
                    ZStack {
                        shape.fill(.ultraThinMaterial)
                        shape.fill(strong ? Color.glassStrong : t.glassFill)
                    }
                    .overlay(shape.strokeBorder(Color.glassBorder, lineWidth: 1))
                    .overlay(shape.stroke(Color.glassEdge, lineWidth: 0.5))
                    .shadow(color: .black.opacity(shadow ? (t.dark ? 0.5 : 0.10) : 0), radius: 24, y: 12)
                    .shadow(color: .black.opacity(shadow ? (t.dark ? 0.3 : 0.05) : 0), radius: 2, y: 1)
                }
            }
    }
}

extension View {
    func glass(_ radius: CGFloat = 20, strong: Bool = false, shadow: Bool = true, floating: Bool = false, sidebar: Bool = false) -> some View {
        modifier(GlassPanel(radius: radius, strong: strong, shadow: shadow, floating: floating, sidebar: sidebar))
    }

    /// Settings-style card: subtle fill + hairline border (web SettingsCard).
    func card(_ radius: CGFloat = 16) -> some View {
        let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
        return self.background(Color.wash, in: shape).overlay(shape.strokeBorder(Color.hairline))
    }
}

/// VStack that draws a hairline between its children (skipping ones that are conditionally absent).
struct Rows<Content: View>: View {
    var inset: CGFloat = 16
    @ViewBuilder var content: Content
    var body: some View { _VariadicView.Tree(RowsRoot(inset: inset)) { content } }
}

private struct RowsRoot: _VariadicView_MultiViewRoot {
    let inset: CGFloat
    func body(children: _VariadicView.Children) -> some View {
        let last = children.last?.id
        VStack(alignment: .leading, spacing: 0) {
            ForEach(children) { child in
                child
                if child.id != last { Rectangle().fill(Color.hairline).frame(height: 1).padding(.leading, inset) }
            }
        }
    }
}

/// Card with separated rows.
struct SettingsCard<Content: View>: View {
    @ViewBuilder var content: Content
    var body: some View { Rows { content }.frame(maxWidth: .infinity, alignment: .leading).card() }
}

/* ───────────────────────── Headings & rows ───────────────────────── */

struct SettingsGroup<Content: View, Actions: View>: View {
    var title: String?
    var description: String?
    @ViewBuilder var actions: Actions
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if title != nil || description != nil {
                HStack(alignment: .bottom, spacing: 12) {
                    VStack(alignment: .leading, spacing: 2) {
                        if let title { Text(title).auraFont(13, .semibold).foregroundStyle(.ink) }
                        if let description { Text(description).auraFont(12.5).foregroundStyle(.ink2).fixedSize(horizontal: false, vertical: true) }
                    }
                    Spacer(minLength: 8)
                    actions
                }
                .padding(.horizontal, 4)
            }
            content
        }
    }
}

extension SettingsGroup where Actions == EmptyView {
    init(title: String? = nil, description: String? = nil, @ViewBuilder content: () -> Content) {
        self.init(title: title, description: description, actions: { EmptyView() }, content: content)
    }
}

struct SettingRow<Control: View>: View {
    var title: String
    var description: String? = nil
    var icon: String? = nil
    var disabled = false
    var stacked = false
    @ViewBuilder var control: Control

    var body: some View {
        let label = HStack(alignment: .center, spacing: 12) {
            if let icon {
                Image(systemName: icon).auraFont(15, .medium).foregroundStyle(.ink2).frame(width: 22)
            }
            VStack(alignment: .leading, spacing: 3) {
                Text(title).auraFont(13.5, .medium).foregroundStyle(disabled ? Color.ink2 : Color.ink)
                if let description, !description.isEmpty {
                    Text(description).auraFont(12.5).foregroundStyle(disabled ? Color.ink3 : Color.ink2)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        Group {
            if stacked {
                VStack(alignment: .leading, spacing: 12) { label; control }
            } else {
                HStack(spacing: 16) {
                    label.layoutPriority(1)
                    Spacer(minLength: 8)
                    control
                }
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 12)
        .frame(minHeight: 50)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct ToggleRow: View {
    var title: String
    var description: String? = nil
    var icon: String? = nil
    var disabled = false
    let isOn: Bool
    let set: (Bool) -> Void

    var body: some View {
        SettingRow(title: title, description: description, icon: icon, disabled: disabled) {
            Toggle("", isOn: Binding(get: { isOn }, set: set)).toggleStyle(.switch).labelsHidden().disabled(disabled)
        }
        .contentShape(Rectangle())
    }
}

/* ───────────────────────── Buttons ───────────────────────── */

enum ButtonKind { case primary, secondary, ghost, danger, dangerGhost }
enum ButtonSize { case small, regular, large }

struct AuraButtonStyle: ButtonStyle {
    var kind: ButtonKind = .secondary
    var size: ButtonSize = .regular
    var fullWidth = false
    func makeBody(configuration: Configuration) -> Body { Body(configuration: configuration, kind: kind, size: size, fullWidth: fullWidth) }

    struct Body: View {
        let configuration: Configuration
        let kind: ButtonKind
        let size: ButtonSize
        let fullWidth: Bool
        @State private var hover = false
        @Environment(\.isEnabled) private var enabled
        @Environment(\.aura) private var t

        var body: some View {
            let h: CGFloat = size == .small ? 26 : size == .large ? 38 : 31
            let shape = RoundedRectangle(cornerRadius: size == .large ? 11 : 9, style: .continuous)
            configuration.label
                .auraFont(size == .small ? 12 : size == .large ? 14 : 13, .semibold)
                .lineLimit(1)
                .padding(.horizontal, size == .small ? 10 : size == .large ? 18 : 13)
                .frame(height: h)
                .frame(maxWidth: fullWidth ? .infinity : nil)
                .foregroundStyle(foreground)
                .background { background.clipShape(shape) }
                .overlay { if kind == .secondary { shape.strokeBorder(Color.inputBorder) } }
                .contentShape(shape)
                .scaleEffect(configuration.isPressed ? 0.975 : 1)
                .opacity(enabled ? 1 : 0.45)
                .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
                .onHover { hover = $0 }
        }

        private var foreground: Color {
            switch kind {
            case .primary, .danger: return .white
            case .secondary, .ghost: return .ink
            case .dangerGhost: return .danger
            }
        }

        @ViewBuilder private var background: some View {
            let lift = hover && enabled
            switch kind {
            case .primary:
                ZStack {
                    t.accent
                    LinearGradient(colors: [.white.opacity(lift ? 0.2 : 0.12), .clear], startPoint: .top, endPoint: .bottom)
                }
            case .danger:
                ZStack { Color.danger; Color.black.opacity(lift ? 0.08 : 0) }
            case .secondary:
                ZStack { Color.glassStrong; Color.washHover.opacity(lift ? 1 : 0) }
            case .ghost, .dangerGhost:
                lift ? Color.washHover : Color.clear
            }
        }
    }
}

extension View {
    func auraButton(_ kind: ButtonKind = .secondary, _ size: ButtonSize = .regular, fullWidth: Bool = false) -> some View {
        buttonStyle(AuraButtonStyle(kind: kind, size: size, fullWidth: fullWidth))
    }
}

/// Button that runs an async action and shows a spinner while it's busy.
struct AsyncButton: View {
    let title: String
    var symbol: String? = nil
    var kind: ButtonKind = .secondary
    var size: ButtonSize = .regular
    var fullWidth = false
    var busy: Bool? = nil
    let action: () async -> Void
    @State private var running = false

    var body: some View {
        let spinning = busy ?? running
        Button {
            guard !spinning else { return }
            running = true
            Task { await action(); running = false }
        } label: {
            HStack(spacing: 6) {
                if spinning {
                    ProgressView().controlSize(.mini).tint(kind == .primary || kind == .danger ? .white : nil)
                } else if let symbol {
                    Image(systemName: symbol)
                }
                Text(title)
            }
        }
        .auraButton(kind, size, fullWidth: fullWidth)
        .allowsHitTesting(!spinning)
    }
}

/// Small round icon button used in rows and toolbars.
struct IconButton: View {
    let symbol: String
    let help: String
    var tint: Color? = nil
    var size: CGFloat = 28
    let action: () -> Void
    @State private var hover = false

    var body: some View {
        Button(action: action) {
            Image(systemName: symbol)
                .auraFont(13, .medium)
                .foregroundStyle(tint ?? (hover ? Color.ink : Color.ink2))
                .frame(width: size, height: size)
                .background(hover ? Color.washHover : .clear, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help(help)
        .accessibilityLabel(help)
        .onHover { hover = $0 }
    }
}

/* ───────────────────────── Segmented, pills, tiles ───────────────────────── */

struct SegOption<V: Hashable>: Identifiable {
    let value: V
    let label: String
    var symbol: String? = nil
    var id: V { value }
}

/// Pill-style segmented control with a sliding selection (web SegmentedControl).
struct Segmented<V: Hashable>: View {
    let options: [SegOption<V>]
    let selection: V
    var small = false
    let onSelect: (V) -> Void
    @Namespace private var ns
    @Environment(\.aura) private var t

    var body: some View {
        HStack(spacing: 2) {
            ForEach(options) { o in
                let on = o.value == selection
                Button {
                    guard !on else { return }
                    withAnimation(t.spring) { onSelect(o.value) }
                } label: {
                    HStack(spacing: 5) {
                        if let s = o.symbol { Image(systemName: s).auraFont(small ? 11 : 12, .semibold) }
                        Text(o.label).auraFont(small ? 12 : 12.5, on ? .semibold : .medium)
                    }
                    .foregroundStyle(on ? Color.ink : Color.ink2)
                    .padding(.horizontal, small ? 9 : 12)
                    .frame(height: small ? 24 : 28)
                    .background {
                        if on {
                            RoundedRectangle(cornerRadius: 7, style: .continuous)
                                .fill(Color.glassStrong)
                                .shadow(color: .black.opacity(0.12), radius: 2, y: 1)
                                .matchedGeometryEffect(id: "sel", in: ns)
                        }
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
        .padding(2)
        .background(Color.washActive, in: RoundedRectangle(cornerRadius: 9, style: .continuous))
    }
}

enum Tone { case accent, neutral, success, warning, danger, info }

struct Pill: View {
    let text: String
    var tone: Tone = .neutral
    var symbol: String? = nil
    @Environment(\.aura) private var t

    var body: some View {
        HStack(spacing: 4) {
            if let symbol { Image(systemName: symbol).auraFont(10, .bold) }
            Text(text).auraFont(11.5, .semibold)
        }
        .foregroundStyle(fg)
        .padding(.horizontal, 8).frame(height: 21)
        .background(bg, in: Capsule())
        .fixedSize()
    }

    private var fg: Color {
        switch tone {
        case .accent: return t.accentText
        case .neutral: return .ink2
        case .success: return .success
        case .warning: return .warning
        case .danger: return .danger
        case .info: return .info
        }
    }
    private var bg: Color {
        switch tone {
        case .accent: return t.accentSoft
        case .neutral: return .washActive
        case .success: return Color.success.opacity(0.14)
        case .warning: return Color.warning.opacity(0.15)
        case .danger: return Color.danger.opacity(0.13)
        case .info: return Color.info.opacity(0.13)
        }
    }
}

/// Status dot + label (web StatusPill)
struct StatusDot: View {
    let label: String
    let color: Color
    var busy = false
    @State private var pulse = false
    var body: some View {
        HStack(spacing: 6) {
            ZStack {
                if busy {
                    Circle().fill(color.opacity(0.5)).frame(width: 8, height: 8).scaleEffect(pulse ? 2 : 1).opacity(pulse ? 0 : 1)
                        .animation(.easeOut(duration: 1.1).repeatForever(autoreverses: false), value: pulse)
                }
                Circle().fill(color).frame(width: 8, height: 8)
            }
            Text(label).auraFont(12, .medium).foregroundStyle(.ink)
        }
        .padding(.horizontal, 9).frame(height: 24)
        .background(Color.washActive, in: Capsule())
        .fixedSize()
        .onAppear { pulse = busy }
    }
}

/// macOS System Settings-style gradient icon tile.
struct IconTile: View {
    let symbol: String
    let tint: (String, String)
    var size: CGFloat = 28
    var body: some View {
        RoundedRectangle(cornerRadius: size * 0.26, style: .continuous)
            .fill(LinearGradient(colors: [Color(hex: tint.0), Color(hex: tint.1)], startPoint: .top, endPoint: .bottom))
            .overlay(RoundedRectangle(cornerRadius: size * 0.26, style: .continuous).strokeBorder(.white.opacity(0.18), lineWidth: 0.5))
            .frame(width: size, height: size)
            .overlay(Image(systemName: symbol).font(.system(size: size * 0.5, weight: .semibold)).foregroundStyle(.white))
            .shadow(color: .black.opacity(0.14), radius: 1, y: 1)
    }
}

/* ───────────────────────── States ───────────────────────── */

struct EmptyState<Action: View>: View {
    let symbol: String
    let title: String
    var message: String? = nil
    @ViewBuilder var action: Action
    @Environment(\.aura) private var t

    var body: some View {
        VStack(spacing: 12) {
            ZStack {
                Circle().fill(t.accentSoft).frame(width: 56, height: 56)
                Image(systemName: symbol).font(.system(size: 22, weight: .medium)).foregroundStyle(t.accentText)
            }
            VStack(spacing: 4) {
                Text(title).auraFont(15, .semibold).foregroundStyle(.ink).multilineTextAlignment(.center)
                if let message {
                    Text(message).auraFont(13).foregroundStyle(.ink2).multilineTextAlignment(.center).frame(maxWidth: 380)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            action.padding(.top, 4)
        }
        .padding(.vertical, 28).padding(.horizontal, 20)
        .frame(maxWidth: .infinity)
    }
}

extension EmptyState where Action == EmptyView {
    init(symbol: String, title: String, message: String? = nil) {
        self.init(symbol: symbol, title: title, message: message, action: { EmptyView() })
    }
}

struct ErrorState: View {
    let title: String
    let message: String
    var retry: (() -> Void)? = nil
    var body: some View {
        VStack(spacing: 12) {
            ZStack {
                Circle().fill(Color.danger.opacity(0.12)).frame(width: 52, height: 52)
                Image(systemName: "exclamationmark.circle").font(.system(size: 22, weight: .medium)).foregroundStyle(.danger)
            }
            VStack(spacing: 4) {
                Text(title).auraFont(14.5, .semibold).foregroundStyle(.ink)
                Text(message).auraFont(12.5).foregroundStyle(.ink2).multilineTextAlignment(.center).frame(maxWidth: 380)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let retry {
                Button { retry() } label: { Label("Try again", systemImage: "arrow.clockwise") }.auraButton(.secondary, .small)
            }
        }
        .padding(.vertical, 26).padding(.horizontal, 20)
        .frame(maxWidth: .infinity)
    }
}

struct LoadingRows: View {
    var rows = 3
    @State private var on = false
    var body: some View {
        SettingsCard {
            ForEach(0..<rows, id: \.self) { _ in
                HStack(spacing: 12) {
                    Circle().fill(Color.washActive).frame(width: 34, height: 34)
                    VStack(alignment: .leading, spacing: 7) {
                        RoundedRectangle(cornerRadius: 4).fill(Color.washActive).frame(width: 160, height: 11)
                        RoundedRectangle(cornerRadius: 4).fill(Color.wash).frame(width: 240, height: 10)
                    }
                    Spacer()
                }
                .padding(16)
            }
        }
        .opacity(on ? 0.55 : 1)
        .animation(.easeInOut(duration: 0.9).repeatForever(), value: on)
        .onAppear { on = true }
    }
}

struct Callout<Content: View>: View {
    var symbol = "info.circle"
    var title: String? = nil
    var tone: Tone = .info
    @ViewBuilder var content: Content
    @Environment(\.aura) private var t

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: symbol).auraFont(15, .semibold).foregroundStyle(iconColor).frame(width: 20).padding(.top, 1)
            VStack(alignment: .leading, spacing: 3) {
                if let title { Text(title).auraFont(13.5, .semibold).foregroundStyle(.ink) }
                content.auraFont(12.5).foregroundStyle(.ink2).fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 16).padding(.vertical, 12)
        .card(14)
    }

    private var iconColor: Color {
        switch tone {
        case .success: return .success
        case .warning: return .warning
        case .danger: return .danger
        case .accent: return t.accentText
        default: return .info
        }
    }
}

/* ───────────────────────── Inputs ───────────────────────── */

/// Rounded input with the web app's focus ring. Supports secure entry with a reveal toggle.
struct AuraField: View {
    let placeholder: String
    @Binding var text: String
    var secure = false
    var mono = false
    var invalid = false
    var disabled = false
    var onSubmit: () -> Void = {}
    var onBlur: (() -> Void)? = nil
    @State private var reveal = false
    @FocusState private var focused: Bool
    @Environment(\.aura) private var t

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 9, style: .continuous)
        HStack(spacing: 6) {
            Group {
                if secure && !reveal {
                    SecureField(placeholder, text: $text)
                } else {
                    TextField(placeholder, text: $text)
                }
            }
            .textFieldStyle(.plain)
            .focused($focused)
            .onSubmit(onSubmit)
            .auraFont(13, design: mono ? .monospaced : .default)
            .disabled(disabled)
            if secure {
                Button { reveal.toggle() } label: {
                    Image(systemName: reveal ? "eye.slash" : "eye").auraFont(12, .medium).foregroundStyle(.ink2)
                }
                .buttonStyle(.plain).help(reveal ? "Hide" : "Show")
            }
        }
        .padding(.horizontal, 10)
        .frame(height: 32)
        .background(Color.inputFill, in: shape)
        .overlay(shape.strokeBorder(invalid ? Color.danger : focused ? t.accent : Color.inputBorder, lineWidth: focused || invalid ? 1.5 : 1))
        .overlay(shape.stroke(t.accent.opacity(focused ? 0.18 : 0), lineWidth: 4).padding(-1))
        .opacity(disabled ? 0.6 : 1)
        .animation(.easeOut(duration: 0.12), value: focused)
        .onChange(of: focused) { _, now in if !now { onBlur?() } }
    }
}

/// Field that commits on Return or when it loses focus (web AutosaveInput).
struct AutosaveField: View {
    let value: String
    var placeholder = ""
    var mono = false
    var disabled = false
    var validate: (String) -> String? = { _ in nil }
    let onSave: (String) -> Void
    @State private var draft = ""
    @State private var error: String?
    @State private var loaded = false

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            AuraField(placeholder: placeholder, text: $draft, mono: mono, invalid: error != nil, disabled: disabled, onSubmit: commit, onBlur: commit)
            if let error { Text(error).auraFont(11.5, .medium).foregroundStyle(.danger) }
        }
        .onAppear { if !loaded { draft = value; loaded = true } }
        .onChange(of: value) { _, v in draft = v }
    }

    private func commit() {
        guard draft != value else { error = nil; return }
        if let e = validate(draft) { error = e; return }
        error = nil
        onSave(draft)
    }
}

struct FormField<Content: View>: View {
    let label: String
    var hint: String? = nil
    var error: String? = nil
    @ViewBuilder var content: Content
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label).auraFont(12.5, .semibold).foregroundStyle(.ink)
            content
            if let error {
                Text(error).auraFont(11.5, .medium).foregroundStyle(.danger)
            } else if let hint {
                Text(hint).auraFont(11.5).foregroundStyle(.ink3).fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// Native pop-up menu styled to sit on glass.
struct MenuPicker<V: Hashable>: View {
    let options: [(V, String)]
    let selection: V
    var width: CGFloat? = 220
    let onSelect: (V) -> Void

    var body: some View {
        Picker("", selection: Binding(get: { selection }, set: onSelect)) {
            ForEach(options.indices, id: \.self) { i in Text(options[i].1).tag(options[i].0) }
        }
        .labelsHidden()
        .pickerStyle(.menu)
        .frame(width: width)
    }
}

struct CopyField: View {
    let value: String
    var mono = true
    @State private var copied = false
    var body: some View {
        HStack(spacing: 8) {
            Text(value).auraFont(12.5, design: mono ? .monospaced : .default).foregroundStyle(.ink).lineLimit(1).truncationMode(.middle)
                .textSelection(.enabled)
            Spacer(minLength: 4)
            Button {
                NSPasteboard.general.clearContents()
                NSPasteboard.general.setString(value, forType: .string)
                copied = true
                Task { try? await Task.sleep(for: .seconds(1.5)); copied = false }
            } label: { Label(copied ? "Copied" : "Copy", systemImage: copied ? "checkmark" : "doc.on.doc") }
                .auraButton(.ghost, .small)
        }
        .padding(.leading, 10).padding(.trailing, 3)
        .frame(height: 32)
        .background(Color.inputFill, in: RoundedRectangle(cornerRadius: 9, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 9, style: .continuous).strokeBorder(Color.inputBorder))
    }
}

/// Large selectable card with an optional preview (web OptionCard).
struct OptionCard<Preview: View>: View {
    let selected: Bool
    let title: String
    var description: String? = nil
    var badge: String? = nil
    var symbol: String? = nil
    var disabled = false
    let action: () -> Void
    @ViewBuilder var preview: Preview
    @Environment(\.aura) private var t
    @State private var hover = false

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 16, style: .continuous)
        Button(action: action) {
            VStack(alignment: .leading, spacing: 0) {
                HStack(alignment: .top, spacing: 12) {
                    if let symbol {
                        Image(systemName: symbol).auraFont(16, .semibold).foregroundStyle(t.accentText)
                            .frame(width: 36, height: 36).background(t.accentSoft, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    }
                    VStack(alignment: .leading, spacing: 3) {
                        HStack(spacing: 8) {
                            Text(title).auraFont(13.5, .semibold).foregroundStyle(.ink)
                            if let badge { Pill(text: badge, tone: .neutral) }
                        }
                        if let description {
                            Text(description).auraFont(12.5).foregroundStyle(.ink2).multilineTextAlignment(.leading)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    Spacer(minLength: 6)
                    ZStack {
                        Circle().strokeBorder(selected ? t.accent : Color.inputBorder, lineWidth: selected ? 5 : 1.5)
                            .frame(width: 18, height: 18)
                    }
                    .padding(.top, 1)
                }
                .padding(.horizontal, 16).padding(.vertical, 14)
                preview
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(hover && !selected ? Color.washHover : Color.wash, in: shape)
            .overlay(shape.strokeBorder(selected ? t.accent : Color.hairline, lineWidth: selected ? 2 : 1))
            .contentShape(shape)
        }
        .buttonStyle(.plain)
        .disabled(disabled)
        .opacity(disabled ? 0.5 : 1)
        .onHover { hover = $0 }
        .animation(.easeOut(duration: 0.15), value: selected)
    }
}

extension OptionCard where Preview == EmptyView {
    init(selected: Bool, title: String, description: String? = nil, badge: String? = nil, symbol: String? = nil, disabled: Bool = false, action: @escaping () -> Void) {
        self.init(selected: selected, title: title, description: description, badge: badge, symbol: symbol, disabled: disabled, action: action, preview: { EmptyView() })
    }
}

/* ───────────────────────── Colour pickers ───────────────────────── */

/// Round swatches for the 11 named accent colours (accent + labels).
struct AccentSwatches: View {
    let selection: String
    var size: CGFloat = 26
    var named: (String) -> Color = { Accent.color($0) }
    let onSelect: (String) -> Void
    @Environment(\.aura) private var t

    var body: some View {
        HStack(spacing: 8) {
            ForEach(Accent.names, id: \.self) { name in
                let on = name == selection
                Button { withAnimation(t.spring) { onSelect(name) } } label: {
                    Circle().fill(named(name))
                        .overlay(Circle().strokeBorder(.white.opacity(0.25), lineWidth: 0.5))
                        .frame(width: size, height: size)
                        .overlay { if on { Image(systemName: "checkmark").font(.system(size: size * 0.45, weight: .heavy)).foregroundStyle(.white) } }
                        .padding(3)
                        .overlay(Circle().strokeBorder(on ? named(name) : .clear, lineWidth: 2))
                        .contentShape(Circle())
                }
                .buttonStyle(.plain)
                .help(Accent.labels[name] ?? name)
            }
        }
    }
}

/// Account colour: preset hex swatches plus a custom colour well.
struct HexColorPicker: View {
    static let presets = ["#0a84ff", "#5e5ce6", "#bf5af2", "#ff375f", "#ff9f0a", "#30d158", "#14b8c4", "#8e8e93"]
    let value: String
    let onChange: (String) -> Void

    var body: some View {
        HStack(spacing: 7) {
            ForEach(Self.presets, id: \.self) { hex in
                let on = hex.lowercased() == value.lowercased()
                Button { onChange(hex) } label: {
                    Circle().fill(Color(hex: hex)).frame(width: 22, height: 22)
                        .overlay { if on { Image(systemName: "checkmark").font(.system(size: 10, weight: .heavy)).foregroundStyle(.white) } }
                        .padding(3)
                        .overlay(Circle().strokeBorder(on ? Color(hex: hex) : .clear, lineWidth: 2))
                }
                .buttonStyle(.plain)
            }
            ColorPicker("", selection: Binding(get: { Color(hex: value) }, set: { onChange($0.hexString) }), supportsOpacity: false)
                .labelsHidden()
                .help("Custom colour")
        }
    }
}

extension Color {
    var hexString: String {
        let c = NSColor(self).usingColorSpace(.sRGB) ?? .systemBlue
        return String(format: "#%02x%02x%02x", Int((c.redComponent * 255).rounded()), Int((c.greenComponent * 255).rounded()), Int((c.blueComponent * 255).rounded()))
    }
}

/* ───────────────────────── Password strength ───────────────────────── */

enum PasswordStrength {
    /// Mirrors client passwordStrength(): score 0–4 and the blocking problem, if any.
    static func check(_ pw: String) -> (score: Int, label: String, problem: String?) {
        if pw.isEmpty { return (0, "", nil) }
        let hasLetter = pw.range(of: "[A-Za-z]", options: .regularExpression) != nil
        let hasDigit = pw.range(of: "[0-9]", options: .regularExpression) != nil
        let problem: String? = pw.count < 8 ? "Use at least 8 characters" : (!hasLetter || !hasDigit) ? "Mix letters and numbers" : nil
        var score = 0
        if pw.count >= 8 { score += 1 }
        if hasLetter && hasDigit { score += 1 }
        if pw.range(of: "[a-z]", options: .regularExpression) != nil && pw.range(of: "[A-Z]", options: .regularExpression) != nil { score += 1 }
        if pw.count >= 12 || pw.range(of: "[^A-Za-z0-9]", options: .regularExpression) != nil { score += 1 }
        if problem != nil { score = min(score, 1) }
        return (score, ["Too weak", "Weak", "Fair", "Good", "Strong"][score], problem)
    }
}

struct StrengthMeter: View {
    let password: String
    var body: some View {
        let s = PasswordStrength.check(password)
        let color: Color = s.score <= 1 ? .danger : s.score == 2 ? .warning : .success
        if password.isEmpty {
            Text("At least 8 characters with letters and numbers.").auraFont(11.5).foregroundStyle(.ink3)
        } else {
            HStack(spacing: 10) {
                HStack(spacing: 4) {
                    ForEach(1...4, id: \.self) { i in
                        Capsule().fill(i <= max(1, s.score) ? color : Color.washActive).frame(height: 4)
                    }
                }
                Text(s.problem ?? s.label).auraFont(11.5, .semibold).foregroundStyle(color)
            }
            .animation(.easeOut(duration: 0.2), value: s.score)
        }
    }
}

/* ───────────────────────── Confirm dialogs ───────────────────────── */

struct ConfirmRequest: Identifiable {
    let id = UUID()
    let title: String
    var message: String? = nil
    var confirmLabel = "Confirm"
    var destructive = false
    let action: () -> Void
}

extension View {
    /// Presents a native confirmation alert for the pending request.
    func confirmation(_ request: Binding<ConfirmRequest?>) -> some View {
        alert(request.wrappedValue?.title ?? "", isPresented: Binding(get: { request.wrappedValue != nil }, set: { if !$0 { request.wrappedValue = nil } }),
              presenting: request.wrappedValue) { r in
            Button(r.confirmLabel, role: r.destructive ? .destructive : nil) { r.action() }
            Button("Cancel", role: .cancel) {}
        } message: { r in
            if let m = r.message { Text(m) }
        }
    }
}

/* ───────────────────────── Sheets ───────────────────────── */

/// Standard sheet chrome: title + description header, scrolling body, footer bar.
struct SheetScaffold<Content: View, Footer: View>: View {
    let title: String
    var subtitle: String? = nil
    var width: CGFloat = 560
    var height: CGFloat? = nil
    @ViewBuilder var content: Content
    @ViewBuilder var footer: Footer
    @Environment(\.aura) private var t

    var body: some View {
        VStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 4) {
                Text(title).auraFont(18, .semibold).foregroundStyle(.ink)
                if let subtitle { Text(subtitle).auraFont(12.5).foregroundStyle(.ink2).fixedSize(horizontal: false, vertical: true) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 24).padding(.top, 22).padding(.bottom, 14)
            ScrollView {
                content.frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 24).padding(.bottom, 18)
            }
            .scrollBounceBehavior(.basedOnSize)
            Rectangle().fill(Color.hairline).frame(height: 1)
            HStack(spacing: 10) { footer }
                .padding(.horizontal, 20).padding(.vertical, 14)
        }
        .frame(width: width)
        .frame(minHeight: 200, idealHeight: height, maxHeight: height ?? 760)
        .background(Color.glassStrong)
    }
}

/* ───────────────────────── Misc ───────────────────────── */

func timeAgo(_ ms: Double?) -> String {
    guard let ms, ms > 0 else { return "never" }
    let f = RelativeDateTimeFormatter()
    f.unitsStyle = .full
    return f.localizedString(for: Date(timeIntervalSince1970: ms / 1000), relativeTo: Date())
}

func fullDate(_ ms: Double?) -> String {
    guard let ms, ms > 0 else { return "—" }
    let f = DateFormatter()
    f.dateStyle = .medium
    return f.string(from: Date(timeIntervalSince1970: ms / 1000))
}

func isValidEmail(_ s: String) -> Bool {
    s.trimmingCharacters(in: .whitespaces).range(of: #"^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$"#, options: .regularExpression) != nil
}

/* ───────────────────────── Password re-prompt ───────────────────────── */

/// A request for the account password before a sensitive change. `submit` returns an error message, or nil on success.
struct PasswordPrompt: Identifiable {
    let id = UUID()
    let title: String
    let message: String
    let submit: (String) async -> String?
    var cancelled: () -> Void = {}
}

struct PasswordPromptSheet: View {
    @Environment(\.dismiss) private var dismiss
    let prompt: PasswordPrompt
    @State private var password = ""
    @State private var error: String?
    @State private var busy = false

    var body: some View {
        SheetScaffold(title: prompt.title, subtitle: prompt.message, width: 440) {
            FormField(label: "Password", error: error) {
                AuraField(placeholder: "Your AuraMail password", text: $password, secure: true, onSubmit: { Task { await go() } })
            }
        } footer: {
            Spacer()
            Button("Cancel") { prompt.cancelled(); dismiss() }.auraButton(.ghost).keyboardShortcut(.cancelAction).disabled(busy)
            AsyncButton(title: "Confirm", symbol: "lock.fill", kind: .primary, busy: busy) { await go() }.disabled(password.isEmpty)
        }
    }

    private func go() async {
        guard !password.isEmpty, !busy else { return }
        busy = true
        defer { busy = false }
        if let e = await prompt.submit(password) { error = e } else { dismiss() }
    }
}
