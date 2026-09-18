import SwiftUI

/// Main window: animated backdrop, a glass sidebar with every app area, and the active area beside it.
struct MainView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var t

    var body: some View {
        @Bindable var model = model
        ZStack {
            AuraBackdrop().ignoresSafeArea()
            HStack(spacing: 10) {
                AppSidebar()
                    .frame(width: 252)
                    .glass(20)
                Group {
                    switch model.area {
                    case .mail: MailArea()
                    case .dashboard: DashboardView()
                    default: AreaPlaceholder(area: model.area).glass(20)
                    }
                }
                .transition(.opacity)
            }
            .padding(10)
            .ignoresSafeArea(.container, edges: .top)
            .animation(t.spring, value: model.area)
        }
        .sheet(item: $model.compose) { draft in ComposeView(draft: draft) }
        .overlay(alignment: .bottom) { ToastBubble(toast: model.toast) { model.toast = nil } }
        .background(WindowChrome(hideTitle: true))
    }
}

/* ───────── Sidebar ───────── */

struct AppSidebar: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var t
    @Environment(\.openSettings) private var openSettings
    @State private var collapsedAccounts = Set<String>()
    @State private var labelEditor: LabelsSettings.LabelSeed?
    @State private var confirm: ConfirmRequest?

    private let areaOrder: [AppArea] = [.mail, .dashboard, .ask, .contacts, .notifications, .status]

    var body: some View {
        VStack(spacing: 0) {
            // Traffic lights float over this strip.
            HStack(spacing: 8) {
                Spacer()
                IconButton(symbol: "square.and.pencil", help: "New email (⌘N)", tint: t.accentText, size: 30) { model.compose = ComposeDraft() }
            }
            .padding(.horizontal, 10).frame(height: 44)

            ScrollView {
                VStack(alignment: .leading, spacing: 1) {
                    ForEach(areaOrder) { a in areaRow(a) }
                    if model.area == .mail { mailSections }
                }
                .padding(.horizontal, 10).padding(.bottom, 14)
            }
            .scrollIndicators(.never)

            userCard
        }
        .sheet(item: $labelEditor) { LabelEditor(label: $0.label) }
        .confirmation($confirm)
    }

    /* Areas */

    private func areaRow(_ a: AppArea) -> some View {
        let on = model.area == a
        let inboxUnread = model.folders.filter { $0.specialUse == "inbox" }.reduce(0) { $0 + $1.unreadCount }
        return Button { withAnimation(t.spring) { model.area = a } } label: {
            HStack(spacing: 10) {
                Image(systemName: a.symbol).auraFont(13, .semibold)
                    .foregroundStyle(on ? Color.white : t.accentText)
                    .frame(width: 26, height: 26)
                    .background(on ? AnyShapeStyle(t.accent) : AnyShapeStyle(t.accentSoft), in: RoundedRectangle(cornerRadius: 7, style: .continuous))
                Text(a.title).auraFont(13.5, on ? .semibold : .medium).foregroundStyle(.ink)
                Spacer(minLength: 4)
                if a == .mail, inboxUnread > 0 { CountBadge(count: inboxUnread, strong: true) }
                if a != .mail && a != .dashboard { Text("Soon").auraFont(10.5, .semibold).foregroundStyle(.ink3) }
            }
            .padding(.horizontal, 6).frame(height: 34)
            .background(on ? Color.washActive : .clear, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(HoverRowStyle(selected: on, radius: 10))
    }

    /* Mail navigation */

    @ViewBuilder private var mailSections: some View {
        let favs = model.settings.sidebar.favorites
        SidebarHeader(title: "Favourites") {
            Button("Edit") { openSettingsAt(.labels) }.buttonStyle(.plain).auraFont(11.5, .semibold).foregroundStyle(t.accentText)
        }
        ForEach(favs, id: \.self) { item in favoriteRow(item) }
        if favs.isEmpty {
            Text("Pin folders and labels here from their right-click menu.").auraFont(12).foregroundStyle(.ink3).padding(.horizontal, 8).padding(.vertical, 4)
        }

        SidebarHeader(title: "Labels") {
            Button { labelEditor = .init(label: nil) } label: { Image(systemName: "plus").auraFont(11.5, .bold).foregroundStyle(.ink2) }
                .buttonStyle(.plain).help("New label")
        }
        ForEach(model.labels) { l in
            NavRow(title: l.name, symbol: "tag.fill", symbolTint: Accent.swatch(l.color), count: l.unreadCount, selected: model.mailbox == .label(l.id)) { open(.label(l.id)) }
                .contextMenu {
                    favoriteToggle(.label(l.id))
                    Button("Rename or Recolour…") { labelEditor = .init(label: l) }
                    Divider()
                    Button("Delete Label…", role: .destructive) { askDeleteLabel(l) }
                }
        }
        if model.labels.isEmpty {
            Text("Tag emails across all your accounts.").auraFont(12).foregroundStyle(.ink3).padding(.horizontal, 8).padding(.vertical, 4)
        }

        ForEach(model.accounts) { a in accountSection(a) }
    }

    private func favoriteRow(_ item: FavoriteItem) -> some View {
        Group {
            switch item {
            case .mailbox(let m):
                if let box = AppModel.unified.first(where: { $0.0 == m }) {
                    let count = favoriteCount(m)
                    NavRow(title: m == "inbox" ? "All inboxes" : box.1, symbol: box.2, count: count.0, strong: count.1, selected: model.mailbox == .unified(m)) { open(.unified(m)) }
                        .contextMenu { favoriteToggle(item) }
                }
            case .folder(let id):
                if let f = model.folder(id) {
                    NavRow(title: f.name, symbol: mailboxIcon(f.specialUse), count: folderCount(f), strong: f.specialUse == "inbox",
                           dot: model.accounts.count > 1 ? model.account(f.accountId).map { Color(hex: $0.color) } : nil,
                           selected: model.mailbox == .folder(id)) { open(.folder(id)) }
                        .help(model.account(f.accountId).map { "\($0.email) · \(f.path)" } ?? f.path)
                        .contextMenu { favoriteToggle(item) }
                }
            case .label(let id):
                if let l = model.label(id) {
                    NavRow(title: l.name, symbol: "tag.fill", symbolTint: Accent.swatch(l.color), count: l.unreadCount, selected: model.mailbox == .label(id)) { open(.label(id)) }
                        .contextMenu { favoriteToggle(item) }
                }
            }
        }
    }

    private func accountSection(_ a: Account) -> some View {
        let folders = model.folders.filter { $0.accountId == a.id }
        let open = !collapsedAccounts.contains(a.id)
        let unread = folders.filter { $0.specialUse == "inbox" }.reduce(0) { $0 + $1.unreadCount }
        return VStack(alignment: .leading, spacing: 1) {
            Button { withAnimation(t.spring) { if open { collapsedAccounts.insert(a.id) } else { collapsedAccounts.remove(a.id) } } } label: {
                HStack(spacing: 7) {
                    Circle().fill(Color(hex: a.color)).frame(width: 8, height: 8)
                    Text(a.title).auraFont(11.5, .semibold).foregroundStyle(.ink2).lineLimit(1)
                    Spacer(minLength: 4)
                    if !open && unread > 0 { CountBadge(count: unread, strong: false) }
                    Image(systemName: "chevron.down").auraFont(9, .bold).foregroundStyle(.ink3).rotationEffect(.degrees(open ? 0 : -90))
                }
                .padding(.horizontal, 8).padding(.top, 16).padding(.bottom, 4)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help(a.email)
            .contextMenu {
                Button("Manage Account…") { openSettingsAt(.accounts) }
                Button("Sync Now") { Task { try? await model.api.syncAccount(a.id); model.show("Sync started") } }
            }
            if open {
                ForEach(flattenTree(buildFolderTree(folders)), id: \.0.id) { f, depth in
                    NavRow(title: f.name, symbol: mailboxIcon(f.specialUse), count: folderCount(f), strong: f.specialUse == "inbox", depth: depth,
                           disabled: !f.selectable, selected: model.mailbox == .folder(f.id)) { if f.selectable { self.open(.folder(f.id)) } }
                        .contextMenu {
                            if f.selectable { favoriteToggle(.folder(f.id)) }
                            Button("Manage Folders…") { openSettingsAt(.accounts) }
                        }
                }
            }
        }
    }

    @ViewBuilder private func favoriteToggle(_ item: FavoriteItem) -> some View {
        Button(model.isFavorite(item) ? "Remove from Favourites" : "Add to Favourites") { model.toggleFavorite(item) }
    }

    private var userCard: some View {
        HStack(spacing: 10) {
            if let u = model.user { Avatar(address: Address(name: u.name, address: u.email), size: 30) }
            VStack(alignment: .leading, spacing: 0) {
                Text(model.user?.name ?? "").auraFont(13, .semibold).foregroundStyle(.ink).lineLimit(1)
                Text(model.user?.email ?? "").auraFont(11.5).foregroundStyle(.ink2).lineLimit(1)
            }
            Spacer(minLength: 4)
            Menu {
                Button("Settings…") { openSettingsAt(model.settingsSection) }
                Button("Profile & Password…") { openSettingsAt(.profile) }
                Divider()
                Button("Sign Out") { model.logout() }
            } label: { Image(systemName: "ellipsis.circle").auraFont(15).foregroundStyle(.ink2) }
                .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
            IconButton(symbol: "gearshape", help: "Settings (⌘,)", size: 28) { openSettingsAt(model.settingsSection) }
        }
        .padding(.horizontal, 12).padding(.vertical, 10)
        .overlay(alignment: .top) { Rectangle().fill(Color.hairline).frame(height: 1) }
    }

    /* Helpers */

    private func open(_ box: Mailbox) {
        model.searchText = ""
        model.searchResults = nil
        model.open(box)
    }

    private func openSettingsAt(_ s: SettingsSection) {
        model.settingsSection = s
        openSettings()
    }

    private func favoriteCount(_ mailbox: String) -> (Int, Bool) {
        let sum: (String, KeyPath<Folder, Int>) -> Int = { special, kp in model.folders.filter { $0.specialUse == special }.reduce(0) { $0 + $1[keyPath: kp] } }
        switch mailbox {
        case "inbox": return (sum("inbox", \.unreadCount), true)
        case "drafts": return (sum("drafts", \.totalCount), false)
        case "junk": return (sum("junk", \.unreadCount), false)
        default: return (0, false)
        }
    }

    private func folderCount(_ f: Folder) -> Int {
        switch f.specialUse {
        case "drafts": return f.totalCount
        case "sent", "trash", "all": return 0
        default: return f.unreadCount
        }
    }

    private func askDeleteLabel(_ l: MailLabel) {
        confirm = ConfirmRequest(title: "Delete the label “\(l.name)”?", message: "The label is removed from every email. The emails themselves are not deleted.",
                                 confirmLabel: "Delete label", destructive: true) {
            Task {
                do {
                    try await model.api.deleteLabel(l.id)
                    if model.isFavorite(.label(l.id)) { model.toggleFavorite(.label(l.id)) }
                    if model.mailbox == .label(l.id) { model.open(.unified("inbox")) }
                    model.reloadLabels()
                } catch { model.show(error.localizedDescription) }
            }
        }
    }
}

struct SidebarHeader<Trailing: View>: View {
    let title: String
    @ViewBuilder var trailing: Trailing
    var body: some View {
        HStack {
            Text(title).auraFont(11.5, .semibold).foregroundStyle(.ink3)
            Spacer()
            trailing
        }
        .padding(.horizontal, 8).padding(.top, 16).padding(.bottom, 4)
    }
}

struct CountBadge: View {
    let count: Int
    var strong = false
    @Environment(\.aura) private var t
    var body: some View {
        Text(count > 999 ? "999+" : "\(count)").auraFont(11, .semibold).monospacedDigit()
            .foregroundStyle(strong ? t.accentText : Color.ink2)
            .padding(.horizontal, 6).frame(minWidth: 20).frame(height: 18)
            .background(strong ? t.accentSoft : Color.washActive, in: Capsule())
    }
}

/// Sidebar navigation row.
struct NavRow: View {
    let title: String
    let symbol: String
    var symbolTint: Color? = nil
    var count = 0
    var strong = false
    var dot: Color? = nil
    var depth = 0
    var disabled = false
    let selected: Bool
    let action: () -> Void
    @Environment(\.aura) private var t

    var body: some View {
        Button(action: action) {
            HStack(spacing: 9) {
                Image(systemName: symbol).auraFont(13, .medium)
                    .foregroundStyle(selected ? Color.white : symbolTint ?? t.accentText)
                    .frame(width: 18)
                Text(title).auraFont(13.5, selected ? .semibold : .regular)
                    .foregroundStyle(selected ? Color.white : disabled ? Color.ink3 : Color.ink)
                    .italic(disabled)
                    .lineLimit(1)
                Spacer(minLength: 4)
                if let dot { Circle().fill(dot).frame(width: 6, height: 6) }
                if count > 0 {
                    Text(count > 999 ? "999+" : "\(count)").auraFont(11.5, strong ? .bold : .medium).monospacedDigit()
                        .foregroundStyle(selected ? Color.white : strong ? t.accentText : Color.ink2)
                }
            }
            .padding(.leading, 8 + CGFloat(depth) * 14).padding(.trailing, 8)
            .frame(height: t.compact ? 28 : 31)
            .background { if selected { RoundedRectangle(cornerRadius: 9, style: .continuous).fill(t.accent) } }
            .contentShape(Rectangle())
        }
        .buttonStyle(HoverRowStyle(selected: selected))
    }
}

/* ───────── Placeholder areas ───────── */

struct AreaPlaceholder: View {
    let area: AppArea
    @Environment(\.aura) private var t

    var body: some View {
        VStack(spacing: 18) {
            ZStack {
                Circle().fill(t.accentSoft).frame(width: 108, height: 108)
                Circle().fill(t.accentSoft).frame(width: 78, height: 78)
                Image(systemName: area.symbol).font(.system(size: 34, weight: .semibold)).foregroundStyle(t.accentText)
            }
            VStack(spacing: 8) {
                Text(area.title).auraFont(26, .bold).foregroundStyle(.ink)
                Text(area.blurb).auraFont(14).foregroundStyle(.ink2).multilineTextAlignment(.center).frame(maxWidth: 440)
            }
            Pill(text: "Coming in the next update", tone: .accent, symbol: "sparkles")
                .scaleEffect(1.1)
        }
        .padding(40)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}
