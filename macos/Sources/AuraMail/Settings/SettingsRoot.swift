import SwiftUI

/// The Settings window: searchable, grouped sidebar + one page per section, all over the animated backdrop.
struct SettingsRootView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var t

    var body: some View {
        ZStack {
            AuraBackdrop().ignoresSafeArea()
            if model.locked {
                LockView()
            } else if model.phase == .signedIn, model.user != nil {
                HStack(spacing: t.paneGap) {
                    SettingsSidebar()
                        .frame(width: 256)
                        .glass(18, sidebar: true)
                    SettingsContent()
                        .glass(18)
                }
                .padding(t.paneInset)
                .ignoresSafeArea(.container, edges: .top)
            } else {
                EmptyState(symbol: "person.crop.circle.badge.exclamationmark", title: "Sign in to change settings",
                           message: "Settings are stored on your AuraMail server. Sign in from the main window first.")
                    .frame(width: 420)
                    .glass(18)
            }
        }
        .overlay(alignment: .bottom) { ToastBubble(toast: model.settingsToast) { model.settingsToast = nil } }
        .background(WindowChrome(hideTitle: true))
        .frame(minWidth: 900, idealWidth: 1000, minHeight: 620, idealHeight: 740)
    }
}

/* ───────── Sidebar ───────── */

struct SettingsSidebar: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var t
    @State private var query = ""

    private var visible: [SettingsSection] {
        SettingsSection.allCases.filter { !$0.adminOnly || model.user?.isAdmin == true }
    }

    var body: some View {
        let q = query.trimmingCharacters(in: .whitespaces)
        let found = visible.filter { $0.matches(q) }
        VStack(spacing: 0) {
            // Leaves room for the window's traffic lights, which float over this panel.
            Color.clear.frame(height: 30)
            SearchField(text: $query, prompt: "Search settings") {
                if let first = found.first { select(first) }
            }
            .padding(.horizontal, 12).padding(.bottom, 8)

            ScrollView {
                VStack(alignment: .leading, spacing: 2) {
                    if q.isEmpty, let u = model.user { profileCard(u) }
                    ForEach(SettingsGroupId.allCases, id: \.self) { g in
                        let items = found.filter { $0.group == g && (!q.isEmpty || $0 != .profile) }
                        if !items.isEmpty {
                            Text(g == .admin && model.user?.isAdmin != true ? "Your data" : g.label)
                                .auraFont(11.5, .semibold).foregroundStyle(.ink3)
                                .padding(.horizontal, 10).padding(.top, 12).padding(.bottom, 4)
                            ForEach(items) { s in navRow(s) }
                        }
                    }
                    if found.isEmpty {
                        VStack(spacing: 6) {
                            Image(systemName: "magnifyingglass").font(.system(size: 20)).foregroundStyle(.ink3)
                            Text("No settings match “\(q)”").auraFont(13, .medium).foregroundStyle(.ink)
                            Text("Try words like “password”, “dark”, “IMAP” or “signature”.").auraFont(12).foregroundStyle(.ink2)
                                .multilineTextAlignment(.center)
                        }
                        .frame(maxWidth: .infinity).padding(.vertical, 30).padding(.horizontal, 12)
                    }
                }
                .padding(.horizontal, 10).padding(.bottom, 14)
            }
            .scrollIndicators(.never)
        }
    }

    private func select(_ s: SettingsSection) {
        withAnimation(t.spring) { model.settingsSection = s }
    }

    private func profileCard(_ u: User) -> some View {
        let on = model.settingsSection == .profile
        return Button { select(.profile) } label: {
            HStack(spacing: 11) {
                Avatar(address: Address(name: u.name, address: u.email), size: 38)
                VStack(alignment: .leading, spacing: 1) {
                    Text(u.name).auraFont(13.5, .semibold).foregroundStyle(on ? Color.white : Color.ink).lineLimit(1)
                    Text("Profile & password").auraFont(12).foregroundStyle(on ? Color.white.opacity(0.9) : Color.ink2)
                }
                Spacer(minLength: 0)
                Image(systemName: "chevron.right").auraFont(11, .bold).foregroundStyle(on ? Color.white : Color.ink3)
            }
            .padding(.horizontal, 10).padding(.vertical, 9)
            .background { navHighlight(on, radius: 12) }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .padding(.top, 2).padding(.bottom, 4)
    }

    private func navRow(_ s: SettingsSection) -> some View {
        let on = model.settingsSection == s
        return Button { select(s) } label: {
            HStack(spacing: 10) {
                IconTile(symbol: s.symbol, tint: s.tint, size: 24)
                Text(s.label).auraFont(13, .medium).foregroundStyle(on ? Color.white : Color.ink).lineLimit(1)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 7).frame(height: 34)
            .background { navHighlight(on, radius: 9) }
            .contentShape(Rectangle())
        }
        .buttonStyle(HoverRowStyle(selected: on))
    }

    @Namespace private var ns
    @ViewBuilder private func navHighlight(_ on: Bool, radius: CGFloat) -> some View {
        if on {
            RoundedRectangle(cornerRadius: radius, style: .continuous).fill(t.accent)
                .matchedGeometryEffect(id: "settings-nav", in: ns)
        }
    }
}

/// Row button style with a soft hover wash (unless selected).
struct HoverRowStyle: ButtonStyle {
    var selected = false
    var radius: CGFloat = 9
    func makeBody(configuration: Configuration) -> Body { Body(configuration: configuration, selected: selected, radius: radius) }
    struct Body: View {
        let configuration: Configuration
        let selected: Bool
        let radius: CGFloat
        @State private var hover = false
        var body: some View {
            configuration.label
                .background { if hover && !selected { RoundedRectangle(cornerRadius: radius, style: .continuous).fill(Color.washHover) } }
                .opacity(configuration.isPressed ? 0.85 : 1)
                .onHover { hover = $0 }
        }
    }
}

/* ───────── Content ───────── */

struct SettingsContent: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var t

    var body: some View {
        let section = model.settingsSection == .users && model.user?.isAdmin != true ? .profile : model.settingsSection
        ScrollViewReader { proxy in
            ScrollView {
                VStack(spacing: 0) {
                    Color.clear.frame(height: 1).id("top")
                    page(section)
                        .id(section)
                        .transition(t.reduceMotion ? .opacity : .opacity.combined(with: .offset(y: 10)))
                        .frame(maxWidth: 780)
                        .padding(.horizontal, 36).padding(.top, 36).padding(.bottom, 48)
                        .frame(maxWidth: .infinity)
                }
            }
            .scrollIndicators(.automatic)
            .onChange(of: model.settingsSection) { proxy.scrollTo("top", anchor: .top) }
        }
        .overlay(alignment: .topTrailing) { SaveIndicator().padding(14) }
        .animation(t.spring, value: section)
    }

    @ViewBuilder private func page(_ s: SettingsSection) -> some View {
        switch s {
        case .profile: ProfileSettings()
        case .accounts: AccountsSettings()
        case .signatures: SignaturesSettings()
        case .filters: FiltersSettings()
        case .labels: LabelsSettings()
        case .reading: ReadingSettings()
        case .sending: SendingSettings()
        case .sync: SyncSettings()
        case .appearance: AppearanceSettings()
        case .notifications: NotificationSettings()
        case .ai: AISettings()
        case .spam: SpamSettings()
        case .integrations: IntegrationsSettings()
        case .security: SecuritySettings()
        case .devices: DevicesSettings()
        case .users: UsersSettings()
        case .data: DataSettings()
        }
    }
}

/// Page chrome: gradient tile, title, description and optional header actions.
struct SectionPage<Content: View, Actions: View>: View {
    let section: SettingsSection
    @ViewBuilder var actions: Actions
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 28) {
            HStack(alignment: .top, spacing: 16) {
                IconTile(symbol: section.symbol, tint: section.tint, size: 46)
                VStack(alignment: .leading, spacing: 5) {
                    Text(section.label).auraFont(24, .bold).foregroundStyle(.ink)
                    Text(section.blurb).auraFont(13.5).foregroundStyle(.ink2).fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 12)
                actions.padding(.top, 6)
            }
            .padding(.trailing, 60)
            content
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

extension SectionPage where Actions == EmptyView {
    init(section: SettingsSection, @ViewBuilder content: () -> Content) {
        self.init(section: section, actions: { EmptyView() }, content: content)
    }
}

struct SaveIndicator: View {
    @Environment(AppModel.self) private var model
    var body: some View {
        Group {
            switch model.saveState {
            case .saving:
                HStack(spacing: 6) { ProgressView().controlSize(.mini); Text("Saving…") }
                    .auraFont(12, .medium).foregroundStyle(.ink2)
            case .saved:
                HStack(spacing: 5) { Image(systemName: "checkmark").foregroundStyle(.success); Text("Saved") }
                    .auraFont(12, .semibold).foregroundStyle(.ink2)
                    .padding(.horizontal, 9).frame(height: 24).background(Color.wash, in: Capsule())
            case .failed:
                HStack(spacing: 5) { Image(systemName: "exclamationmark.circle"); Text("Not saved") }
                    .auraFont(12, .semibold).foregroundStyle(.danger)
            case .idle:
                EmptyView()
            }
        }
        .animation(.easeOut(duration: 0.2), value: model.saveState)
    }
}

/// Search box used in sidebars.
struct SearchField: View {
    @Binding var text: String
    var prompt = "Search"
    var onSubmit: () -> Void = {}
    var focusToken = 0
    @FocusState private var focused: Bool
    @Environment(\.aura) private var t

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 9, style: .continuous)
        HStack(spacing: 6) {
            Image(systemName: "magnifyingglass").auraFont(12, .semibold).foregroundStyle(.ink3)
            TextField(prompt, text: $text).textFieldStyle(.plain).auraFont(13).focused($focused).onSubmit(onSubmit)
                .onExitCommand { text = "" }
            if !text.isEmpty {
                Button { text = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(.ink3) }.buttonStyle(.plain)
            }
        }
        .padding(.horizontal, 9).frame(height: 30)
        .background(Color.inputFill, in: shape)
        .overlay(shape.strokeBorder(focused ? t.accent : Color.inputBorder, lineWidth: focused ? 1.5 : 1))
        .onChange(of: focusToken) { focused = true }
    }
}
