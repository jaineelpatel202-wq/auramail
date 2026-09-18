import SwiftUI

/// Message list + reading pane (or the email alone in full-screen reading mode).
struct MailArea: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var t
    @State private var listWidth: CGFloat = 380
    @State private var dragStart: CGFloat?

    var body: some View {
        let fullscreen = model.settings.reading.openMode == "fullscreen"
        HStack(spacing: 0) {
            if !fullscreen || model.selectedThread == nil {
                ThreadListPanel()
                    .frame(width: fullscreen ? nil : listWidth)
                    .frame(maxWidth: fullscreen ? .infinity : nil)
                    .glass(20)
            }
            if !fullscreen {
                // Drag to resize the list.
                Rectangle().fill(Color.clear).frame(width: 10)
                    .contentShape(Rectangle())
                    .onHover { inside in if inside { NSCursor.resizeLeftRight.push() } else { NSCursor.pop() } }
                    .gesture(DragGesture(minimumDistance: 1).onChanged { v in
                        if dragStart == nil { dragStart = listWidth }
                        listWidth = min(620, max(300, (dragStart ?? listWidth) + v.translation.width))
                    }.onEnded { _ in dragStart = nil })
            }
            if !fullscreen || model.selectedThread != nil {
                Group {
                    if let id = model.selectedThread {
                        ThreadView(threadId: id, fullscreen: fullscreen).id(id)
                    } else {
                        EmptyState(symbol: "envelope.open", title: "No conversation selected", message: "Choose an email from the list.")
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .glass(20)
            }
        }
    }
}

struct ThreadListPanel: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var t
    @FocusState private var listFocused: Bool

    var body: some View {
        @Bindable var model = model
        VStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 10) {
                HStack(alignment: .firstTextBaseline) {
                    VStack(alignment: .leading, spacing: 1) {
                        Text(model.searchResults != nil && !model.searchText.isEmpty ? "Search" : model.mailboxTitle).auraFont(20, .bold).foregroundStyle(.ink).lineLimit(1)
                        Text(subtitle).auraFont(12).foregroundStyle(.ink2)
                    }
                    Spacer()
                    IconButton(symbol: model.unreadOnly ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease.circle",
                               help: "Show unread only", tint: model.unreadOnly ? t.accentText : nil) { model.toggleUnreadOnly() }
                    IconButton(symbol: "arrow.clockwise", help: "Refresh (⌘R)") { model.refresh() }
                }
                SearchField(text: $model.searchText, prompt: "Search mail — from:, subject:, has:attachment")
                    .onChange(of: model.searchText) { model.runSearch() }
            }
            .padding(.horizontal, 16).padding(.top, 14).padding(.bottom, 10)
            Rectangle().fill(Color.hairline).frame(height: 1)
            content
        }
    }

    private var subtitle: String {
        if let r = model.searchResults, !model.searchText.isEmpty { return "\(r.count) result\(r.count == 1 ? "" : "s")" }
        if model.unreadOnly { return "Unread only" }
        return model.total.map { "\($0.formatted()) conversation\($0 == 1 ? "" : "s")" } ?? " "
    }

    @ViewBuilder private var content: some View {
        if let results = model.searchResults, !model.searchText.isEmpty {
            if results.isEmpty {
                EmptyState(symbol: "magnifyingglass", title: "No results for “\(model.searchText)”", message: "Try a different word, or operators like from: and has:attachment.")
                    .frame(maxHeight: .infinity)
            } else {
                ScrollView {
                    LazyVStack(spacing: 2) {
                        ForEach(results) { m in
                            SearchRow(m: m, selected: model.selectedThread == m.threadId).onTapGesture { model.selectedThread = m.threadId }
                        }
                    }
                    .padding(6)
                }
            }
        } else if model.threads.isEmpty && model.listLoading {
            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if model.threads.isEmpty, let e = model.listError {
            ErrorState(title: "Couldn’t load mail", message: e) { model.reloadList() }.frame(maxHeight: .infinity)
        } else if model.threads.isEmpty {
            EmptyState(symbol: "tray", title: model.unreadOnly ? "No unread email" : "Nothing here", message: model.unreadOnly ? "You’re all caught up." : "New mail will appear here as it arrives.")
                .frame(maxHeight: .infinity)
        } else {
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(spacing: 2) {
                        ForEach(model.threads) { th in
                            ThreadRow(t: th, selected: model.selectedThread == th.threadId)
                                .id(th.threadId)
                                .onTapGesture { model.selectedThread = th.threadId; listFocused = true }
                                .contextMenu { rowMenu(th) }
                                .onAppear { if th.threadId == model.threads.last?.threadId { model.loadMore() } }
                        }
                        if model.nextCursor != nil { ProgressView().controlSize(.small).frame(maxWidth: .infinity).padding() }
                    }
                    .padding(6)
                }
                .focusable()
                .focused($listFocused)
                .focusEffectDisabled()
                .onKeyPress(.downArrow) { step(1, proxy); return .handled }
                .onKeyPress(.upArrow) { step(-1, proxy); return .handled }
                .onDeleteCommand { if let s = model.selectedThread { model.act([s], "trash") } }
            }
        }
    }

    private func step(_ d: Int, _ proxy: ScrollViewProxy) {
        let ids = model.threads.map(\.threadId)
        guard !ids.isEmpty else { return }
        let i = model.selectedThread.flatMap { ids.firstIndex(of: $0) } ?? (d > 0 ? -1 : ids.count)
        let next = ids[max(0, min(ids.count - 1, i + d))]
        model.selectedThread = next
        proxy.scrollTo(next)
    }

    @ViewBuilder private func rowMenu(_ th: ThreadSummary) -> some View {
        Button(th.unreadCount > 0 ? "Mark as Read" : "Mark as Unread") { model.act([th.threadId], th.unreadCount > 0 ? "read" : "unread") }
        Button(th.flagged ? "Unflag" : "Flag") { model.act([th.threadId], th.flagged ? "unflag" : "flag") }
        Divider()
        Button("Archive") { model.act([th.threadId], "archive") }
        Button("Move to Trash") { model.act([th.threadId], "trash") }
        Button("Report Junk") { model.act([th.threadId], "spam") }
    }
}

struct ThreadRow: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var theme
    let t: ThreadSummary
    let selected: Bool
    @State private var hover = false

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
        let accountColor = model.accounts.count > 1 ? model.account(m.accountId).map { Color(hex: $0.color) } : nil
        HStack(alignment: .top, spacing: 11) {
            ZStack(alignment: .topLeading) {
                Avatar(address: m.isOutgoing ? (m.to.first ?? m.from) : m.from, size: theme.compact ? 30 : 36)
                if unread { Circle().fill(theme.accent).frame(width: 10, height: 10).overlay(Circle().strokeBorder(Color.glassStrong, lineWidth: 2)).offset(x: -3, y: -2) }
            }
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(who).auraFont(13.5, unread ? .bold : .medium).foregroundStyle(.ink).lineLimit(1)
                    if t.messageCount > 1 {
                        Text("\(t.messageCount)").auraFont(10.5, .semibold).foregroundStyle(.ink2)
                            .padding(.horizontal, 5).frame(height: 16).background(Color.washActive, in: Capsule())
                    }
                    Spacer(minLength: 4)
                    if hover {
                        HStack(spacing: 0) {
                            IconButton(symbol: "archivebox", help: "Archive", size: 22) { model.act([t.threadId], "archive") }
                            IconButton(symbol: "trash", help: "Move to Trash", size: 22) { model.act([t.threadId], "trash") }
                        }
                    } else {
                        if t.hasAttachments { Image(systemName: "paperclip").auraFont(11).foregroundStyle(.ink3) }
                        if t.flagged { Image(systemName: "star.fill").auraFont(11).foregroundStyle(.orange) }
                        Text(shortDate(t.lastDate > 0 ? t.lastDate : m.date)).auraFont(11.5, unread ? .semibold : .regular)
                            .foregroundStyle(unread ? theme.accentText : Color.ink3)
                    }
                }
                .frame(height: 20)
                Text(m.subject.isEmpty ? "(no subject)" : m.subject).auraFont(13, unread ? .semibold : .regular).foregroundStyle(.ink).lineLimit(1)
                Text(m.snippet).auraFont(12.5).foregroundStyle(.ink2).lineLimit(theme.compact ? 1 : 2)
                let tags = (t.labelIds ?? []).compactMap { model.label($0) }
                if !tags.isEmpty || (t.isFollowUp && model.settings.reading.showFollowUpTags) || accountColor != nil {
                    HStack(spacing: 5) {
                        if let accountColor { Circle().fill(accountColor).frame(width: 6, height: 6) }
                        if t.isFollowUp && model.settings.reading.showFollowUpTags { LabelChip(name: "Follow-up", color: "violet") }
                        ForEach(tags.prefix(3)) { LabelChip(name: $0.name, color: $0.color) }
                    }
                    .padding(.top, 3)
                }
            }
        }
        .padding(.horizontal, 10).padding(.vertical, theme.rowPad)
        .background {
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .fill(selected ? theme.accentSoft : hover ? Color.washHover : .clear)
                .overlay { if selected { RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(theme.accent.opacity(0.35)) } }
        }
        .contentShape(Rectangle())
        .onHover { hover = $0 }
    }
}

struct SearchRow: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var t
    let m: MessageSummary
    let selected: Bool
    @State private var hover = false

    var body: some View {
        HStack(alignment: .top, spacing: 11) {
            Avatar(address: m.from, size: 32)
            VStack(alignment: .leading, spacing: 2) {
                HStack {
                    Text(m.from.display).auraFont(13.5, m.seen ? .medium : .bold).foregroundStyle(.ink).lineLimit(1)
                    Spacer()
                    Text(shortDate(m.date)).auraFont(11.5).foregroundStyle(.ink3)
                }
                Text(m.subject.isEmpty ? "(no subject)" : m.subject).auraFont(13).foregroundStyle(.ink).lineLimit(1)
                Text(m.snippet).auraFont(12.5).foregroundStyle(.ink2).lineLimit(2)
                if let f = model.folder(m.folderId) { Text("in \(f.name)").auraFont(11.5).foregroundStyle(.ink3) }
            }
        }
        .padding(10)
        .background(selected ? t.accentSoft : hover ? Color.washHover : .clear, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .contentShape(Rectangle())
        .onHover { hover = $0 }
    }
}
