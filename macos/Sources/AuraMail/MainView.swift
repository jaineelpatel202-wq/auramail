import SwiftUI

struct MainView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        @Bindable var model = model
        NavigationSplitView {
            SidebarView().navigationSplitViewColumnWidth(min: 210, ideal: 240, max: 320)
        } content: {
            ThreadListView().navigationSplitViewColumnWidth(min: 300, ideal: 380, max: 520)
        } detail: {
            if let id = model.selectedThread {
                ThreadView(threadId: id).id(id)
            } else {
                ContentUnavailableView("No conversation selected", systemImage: "envelope.open", description: Text("Choose an email from the list."))
            }
        }
        .searchable(text: $model.searchText, placement: .toolbar, prompt: "Search mail — from:, subject:, has:attachment")
        .onChange(of: model.searchText) { model.runSearch() }
        .toolbar {
            ToolbarItemGroup(placement: .primaryAction) {
                Button { model.compose = ComposeDraft() } label: { Label("New email", systemImage: "square.and.pencil") }
                    .keyboardShortcut("n")
                    .help("New email (⌘N)")
            }
        }
        .sheet(item: $model.compose) { draft in ComposeView(draft: draft) }
        .overlay(alignment: .bottom) { ToastView() }
    }
}

struct ToastView: View {
    @Environment(AppModel.self) private var model
    var body: some View {
        if let t = model.toast {
            HStack(spacing: 14) {
                Text(t.text).font(.callout.weight(.medium))
                if let label = t.actionLabel {
                    Button(label) { model.toast = nil; t.action?() }.buttonStyle(.borderless).fontWeight(.semibold)
                }
            }
            .padding(.horizontal, 18).padding(.vertical, 11)
            .background(.regularMaterial, in: Capsule())
            .shadow(color: .black.opacity(0.18), radius: 14, y: 6)
            .padding(.bottom, 22)
            .transition(.move(edge: .bottom).combined(with: .opacity))
            .animation(.spring(duration: 0.3), value: model.toast)
        }
    }
}

struct SidebarView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let selection = Binding<Mailbox?>(get: { model.mailbox }, set: { if let b = $0 { model.searchText = ""; model.open(b) } })
        List(selection: selection) {
            Section("Mailboxes") {
                ForEach(AppModel.unified, id: \.0) { box, title, icon in
                    let count = box == "inbox" ? model.folders.filter { $0.specialUse == "inbox" }.reduce(0) { $0 + $1.unreadCount } : 0
                    Label(title, systemImage: icon).badge(count).tag(Mailbox.unified(box))
                }
            }
            if !model.labels.isEmpty {
                Section("Labels") {
                    ForEach(model.labels) { l in
                        Label { Text(l.name) } icon: { Image(systemName: "tag.fill").foregroundStyle(accent(l.color)) }
                            .badge(l.unreadCount).tag(Mailbox.label(l.id))
                    }
                }
            }
            ForEach(model.accounts) { a in
                Section {
                    ForEach(model.folders.filter { $0.accountId == a.id }) { f in
                        Label(f.name, systemImage: mailboxIcon(f.specialUse))
                            .padding(.leading, CGFloat(f.depth) * 12)
                            .badge(f.unreadCount)
                            .tag(Mailbox.folder(f.id))
                            .selectionDisabled(!f.selectable)
                    }
                } header: {
                    HStack(spacing: 6) {
                        Circle().fill(Color(hex: a.color)).frame(width: 8, height: 8)
                        Text(a.title).lineLimit(1)
                    }
                }
            }
        }
        .listStyle(.sidebar)
        .safeAreaInset(edge: .bottom) {
            HStack(spacing: 10) {
                if let u = model.user { Avatar(address: Address(name: u.name, address: u.email), size: 28) }
                VStack(alignment: .leading, spacing: 0) {
                    Text(model.user?.name ?? "").font(.callout.weight(.medium)).lineLimit(1)
                    Text(model.user?.email ?? "").font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
                Spacer()
                SettingsLink { Image(systemName: "gearshape") }.buttonStyle(.borderless).help("Settings")
            }
            .padding(12)
        }
    }
}

struct ThreadListView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        @Bindable var model = model
        Group {
            if let results = model.searchResults, !model.searchText.isEmpty {
                List(results, selection: $model.selectedThread) { m in
                    SearchRow(m: m).tag(m.threadId)
                }
                .overlay { if results.isEmpty { ContentUnavailableView.search(text: model.searchText) } }
            } else if model.threads.isEmpty && model.listLoading {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if model.threads.isEmpty, let e = model.listError {
                ContentUnavailableView { Label("Couldn't load mail", systemImage: "wifi.exclamationmark") } description: { Text(e) } actions: {
                    Button("Try again") { model.reloadList() }
                }
            } else if model.threads.isEmpty {
                ContentUnavailableView(model.unreadOnly ? "No unread email" : "Nothing here", systemImage: "tray")
            } else {
                List(selection: $model.selectedThread) {
                    ForEach(model.threads) { t in
                        ThreadRow(t: t)
                            .tag(t.threadId)
                            .contextMenu { rowMenu(t) }
                            .swipeActions(edge: .leading) {
                                Button { model.act([t.threadId], "archive") } label: { Label("Archive", systemImage: "archivebox") }.tint(.green)
                            }
                            .swipeActions(edge: .trailing) {
                                Button(role: .destructive) { model.act([t.threadId], "trash") } label: { Label("Trash", systemImage: "trash") }
                            }
                            .onAppear { if t.threadId == model.threads.last?.threadId { model.loadMore() } }
                    }
                    if model.nextCursor != nil { ProgressView().frame(maxWidth: .infinity).padding() }
                }
                .onDeleteCommand { if let s = model.selectedThread { model.act([s], "trash") } }
            }
        }
        .navigationTitle(model.mailboxTitle)
        .navigationSubtitle(model.total.map { "\($0) conversations" } ?? "")
        .toolbar {
            ToolbarItemGroup {
                Button { model.toggleUnreadOnly() } label: {
                    Label("Unread only", systemImage: model.unreadOnly ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease.circle")
                }.help("Show unread only")
                Button { model.refresh() } label: { Label("Refresh", systemImage: "arrow.clockwise") }
                    .keyboardShortcut("r").help("Refresh (⌘R)")
            }
        }
    }

    @ViewBuilder private func rowMenu(_ t: ThreadSummary) -> some View {
        Button(t.unreadCount > 0 ? "Mark as read" : "Mark as unread") { model.act([t.threadId], t.unreadCount > 0 ? "read" : "unread") }
        Button(t.flagged ? "Unflag" : "Flag") { model.act([t.threadId], t.flagged ? "unflag" : "flag") }
        Divider()
        Button("Archive") { model.act([t.threadId], "archive") }
        Button("Move to Trash") { model.act([t.threadId], "trash") }
        Button("Report junk") { model.act([t.threadId], "spam") }
    }
}

struct ThreadRow: View {
    @Environment(AppModel.self) private var model
    let t: ThreadSummary

    var body: some View {
        let m = t.latest
        let unread = t.unreadCount > 0
        let names = t.participants.map { $0.name.isEmpty ? String($0.address.split(separator: "@").first ?? "") : String($0.name.split(separator: " ").first ?? "") }
        let unique = names.reduce(into: [String]()) { if !$0.contains($1) { $0.append($1) } }
        let who: String = {
            if case .unified(let b) = model.mailbox, b == "sent" || b == "drafts" { return "To: " + (m.to.first?.display ?? "(no recipient)") }
            if unique.isEmpty { return m.from.display }
            return unique.count <= 3 ? unique.joined(separator: ", ") : unique.prefix(2).joined(separator: ", ") + " +\(unique.count - 2)"
        }()
        HStack(alignment: .top, spacing: 10) {
            Circle().fill(unread ? Color.accentColor : .clear).frame(width: 8, height: 8).padding(.top, 6)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(who).font(.body.weight(unread ? .bold : .medium)).lineLimit(1)
                    if t.messageCount > 1 { Text("\(t.messageCount)").font(.caption2.weight(.semibold)).padding(.horizontal, 5).padding(.vertical, 1).background(.quaternary, in: Capsule()) }
                    Spacer(minLength: 4)
                    if t.hasAttachments { Image(systemName: "paperclip").font(.caption).foregroundStyle(.secondary) }
                    if t.flagged { Image(systemName: "star.fill").font(.caption).foregroundStyle(.orange) }
                    Text(shortDate(t.lastDate > 0 ? t.lastDate : m.date)).font(.caption).foregroundStyle(unread ? Color.accentColor : .secondary)
                }
                Text(m.subject.isEmpty ? "(no subject)" : m.subject).font(.callout.weight(unread ? .semibold : .regular)).lineLimit(1)
                Text(m.snippet).font(.callout).foregroundStyle(.secondary).lineLimit(2)
                let tags = (t.labelIds ?? []).compactMap { model.label($0) }
                if !tags.isEmpty || t.isFollowUp {
                    HStack(spacing: 5) {
                        if t.isFollowUp { LabelChip(name: "Follow-up", color: "violet") }
                        ForEach(tags.prefix(3)) { LabelChip(name: $0.name, color: $0.color) }
                    }.padding(.top, 2)
                }
            }
        }
        .padding(.vertical, 5)
    }
}

struct SearchRow: View {
    @Environment(AppModel.self) private var model
    let m: MessageSummary
    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Avatar(address: m.from, size: 30)
            VStack(alignment: .leading, spacing: 2) {
                HStack {
                    Text(m.from.display).font(.body.weight(m.seen ? .medium : .bold)).lineLimit(1)
                    Spacer()
                    Text(shortDate(m.date)).font(.caption).foregroundStyle(.secondary)
                }
                Text(m.subject.isEmpty ? "(no subject)" : m.subject).font(.callout).lineLimit(1)
                Text(m.snippet).font(.callout).foregroundStyle(.secondary).lineLimit(2)
                if let f = model.folder(m.folderId) { Text("in \(f.name)").font(.caption2).foregroundStyle(.secondary) }
            }
        }.padding(.vertical, 4)
    }
}
