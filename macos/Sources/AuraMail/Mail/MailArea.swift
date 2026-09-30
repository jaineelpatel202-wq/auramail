import SwiftUI

/// Message list + reading pane (or the email alone in full-screen reading mode).
struct MailArea: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var t
    @State private var listWidth: CGFloat = 380
    @State private var dragStart: CGFloat?
    @State private var movePicker = false

    /// Wide enough for an A4 page at a readable size, without squeezing the conversation out.
    private var previewWidth: CGFloat { 520 }

    var body: some View {
        let fullscreen = model.settings.reading.openMode == "fullscreen"
        VStack(spacing: 0) {
            // Outlook puts the actions across the top and never moves them; so do we.
            MailCommandBar(movePicker: $movePicker)
                .glass(20)
                .padding(.bottom, 8)
            content(fullscreen: fullscreen)
        }
        .sheet(isPresented: $movePicker) {
            MovePicker(accountId: commandBarAccount) { id in model.act(model.targets, "move", folderId: id) }
        }
    }

    /// Move only makes sense within one account, so the picker needs the account the targets share.
    private var commandBarAccount: String? {
        let accts = Set(model.threads.filter { model.targets.contains($0.threadId) }.map(\.latest.accountId))
        return accts.count == 1 ? accts.first : nil
    }

    @ViewBuilder private func content(fullscreen: Bool) -> some View {
        HStack(spacing: 0) {
            MailShortcuts(model: model, openLabels: { if !model.targets.isEmpty && !model.labels.isEmpty { model.labelPickerOpen = true } },
                          focusSearch: { model.searchFocusToken += 1 }).frame(width: 0, height: 0)
            if !fullscreen || model.selectedThread == nil {
                ThreadListPanel()
                    .frame(width: fullscreen ? nil : listWidth)
                    .frame(maxWidth: fullscreen ? .infinity : nil)
                    .glass(20)
            }
            if !fullscreen {
                // Drag to resize the list. On the Mac surface the divider is a visible hairline with a wider grab
                // area around it, the way a split view behaves.
                ZStack {
                    Color.clear
                    if t.solid { Rectangle().fill(Color.solidBorder).frame(width: 1) }
                }
                    .frame(width: t.solid ? 7 : 10)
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
            // An attachment opens here, beside the conversation, rather than in a Quick Look window of its own.
            if let target = model.attachmentPreview {
                if t.solid { Rectangle().fill(Color.solidBorder).frame(width: 1) }
                AttachmentPane(target: target, siblings: model.previewSiblings, onSelect: { model.attachmentPreview = $0 }) {
                    model.attachmentPreview = nil
                }
                .frame(width: previewWidth)
                .glass(20)
                .transition(.move(edge: .trailing).combined(with: .opacity))
            }
        }
    }
}

struct ThreadListPanel: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var t
    @State private var movePicker = false

    var body: some View {
        @Bindable var model = model
        VStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 10) {
                HStack(alignment: .firstTextBaseline) {
                    VStack(alignment: .leading, spacing: 1) {
                        Text(model.searchActive ? "Search" : model.mailboxTitle).auraFont(20, .bold).foregroundStyle(.ink).lineLimit(1)
                        Text(subtitle).auraFont(12).foregroundStyle(.ink2)
                    }
                    Spacer()
                    if model.mailbox != .outbox {
                        IconButton(symbol: model.unreadOnly ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease.circle",
                                   help: "Show unread only", tint: model.unreadOnly ? t.accentText : nil) { model.toggleUnreadOnly() }
                    }
                    IconButton(symbol: "arrow.clockwise", help: "Refresh (⌘R)") { model.refresh() }
                }
                if model.mailbox != .outbox {
                    HStack(spacing: 6) {
                        SearchField(text: $model.searchText, prompt: "Search mail — from:, subject:, has:attachment", focusToken: model.searchFocusToken)
                            .onChange(of: model.searchText) { model.runSearch() }
                        IconButton(symbol: model.searchFilters.isActive ? "slider.horizontal.3" : "slider.horizontal.3", help: "Advanced search",
                                   tint: model.showAdvancedSearch || model.searchFilters.isActive ? t.accentText : nil, size: 30) {
                            withAnimation(t.spring) { model.showAdvancedSearch.toggle() }
                        }
                    }
                    if model.showAdvancedSearch { AdvancedSearchPanel().transition(.opacity.combined(with: .move(edge: .top))) }
                    else { CategoryChips() }
                }
            }
            .padding(.horizontal, 16).padding(.top, 14).padding(.bottom, 10)
            // The bulk bar used to slide in here with the same actions the command bar now shows permanently.
            // Two toolbars for one job meant "where is archive" depended on whether anything was ticked.
            Rectangle().fill(Color.hairline).frame(height: 1)
            content
            MailHistoryBar()
        }
        .animation(t.spring, value: model.checked.isEmpty)
        .sheet(isPresented: $model.labelPickerOpen) { LabelPickerSheet(ids: model.targets) }
        .sheet(isPresented: $movePicker) {
            MovePicker(accountId: accountOfTargets) { id in model.act(model.targets, "move", folderId: id) }
        }
    }

    private var accountOfTargets: String? {
        let accts = Set(model.threads.filter { model.targets.contains($0.threadId) }.map(\.latest.accountId))
        return accts.count == 1 ? accts.first : nil
    }

    private var subtitle: String {
        if model.mailbox == .outbox { return model.outboxItems.isEmpty ? "Nothing waiting to send" : "\(model.outboxItems.count) item\(model.outboxItems.count == 1 ? "" : "s")" }
        if model.searchActive {
            let n = model.searchTotal ?? model.searchResults?.count ?? 0
            return "\(n.formatted()) match\(n == 1 ? "" : "es")" + (model.searchTookMs.map { " · \(Int($0)) ms" } ?? "")
        }
        if !model.checked.isEmpty { return "\(model.checked.count) selected" }
        var bits: [String] = []
        if let c = model.category { bits.append(categoryMeta[c]?.0 ?? c) }
        if model.unreadOnly { bits.append("Unread only") }
        if bits.isEmpty { return model.total.map { "\($0.formatted()) conversation\($0 == 1 ? "" : "s")" } ?? " " }
        return bits.joined(separator: " · ")
    }

    @ViewBuilder private var content: some View {
        if model.mailbox == .outbox {
            OutboxList()
        } else if model.searchActive, let results = model.searchResults {
            if results.isEmpty {
                EmptyState(symbol: "magnifyingglass", title: model.searchText.isEmpty ? "No matches" : "No results for “\(model.searchText)”",
                           message: "Try different words, widen the scope to all accounts, or remove some filters.") {
                    if model.searchFilters.isActive { Button("Reset filters") { model.searchFilters = SearchFilters(); model.runSearch() }.auraButton(.secondary, .small) }
                }
                .frame(maxHeight: .infinity)
            } else {
                ScrollView {
                    LazyVStack(spacing: 2) {
                        ForEach(results) { m in
                            SearchRow(m: m, selected: model.selectedThread == m.threadId).onTapGesture { model.selectedThread = m.threadId }
                        }
                        if model.searchCursor != nil {
                            Button(model.searching ? "Loading…" : "Load more") { model.loadMoreSearch() }.auraButton(.secondary, .small).padding(10)
                        }
                    }
                    .padding(6)
                }
            }
        } else if model.threads.isEmpty && model.listLoading {
            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if model.threads.isEmpty, let e = model.listError {
            ErrorState(title: "Couldn’t load mail", message: e) { model.reloadList() }.frame(maxHeight: .infinity)
        } else if model.threads.isEmpty && !(model.inDrafts && !model.serverDrafts.isEmpty) {
            EmptyState(symbol: model.inDrafts ? "doc" : "tray", title: model.unreadOnly ? "No unread email" : model.inDrafts ? "No drafts" : "Nothing here",
                       message: model.unreadOnly ? "You’re all caught up." : model.inDrafts ? "Unsent emails are saved here automatically." : model.category != nil ? "No mail in this category." : "New mail will appear here as it arrives.")
                .frame(maxHeight: .infinity)
        } else {
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(spacing: 2) {
                        if model.inDrafts && !model.serverDrafts.isEmpty { ServerDraftsSection() }
                        ForEach(model.threads) { th in
                            ThreadRow(t: th, selected: model.selectedThread == th.threadId && model.checked.isEmpty, checked: model.checked.contains(th.threadId))
                                .id(th.threadId)
                                .onTapGesture {
                                    let f = NSEvent.modifierFlags
                                    model.click(th.threadId, command: f.contains(.command), shift: f.contains(.shift))
                                }
                                .contextMenu { ThreadActionsMenu(ids: model.checked.contains(th.threadId) ? model.targets : [th.threadId], movePicker: $movePicker) }
                                .onAppear { if th.threadId == model.threads.last?.threadId { model.loadMore() } }
                        }
                        if model.nextCursor != nil { ProgressView().controlSize(.small).frame(maxWidth: .infinity).padding() }
                    }
                    .padding(6)
                }
                .opacity(model.listStale ? 0.55 : 1)
                .animation(.easeOut(duration: 0.15), value: model.listStale)
                .onChange(of: model.selectedThread) { _, id in if let id { withAnimation { proxy.scrollTo(id) } } }
            }
        }
    }
}

/* ───────── How much of the mailbox is actually here ───────── */

/// A permanent line under the message list saying how much mail has been downloaded, and a way to fetch the rest.
/// AuraMail only downloads a window of mail by default, so without this the older half of an account is simply
/// missing with nothing on screen to explain it. It hides itself only when there is genuinely nothing left to fetch.
struct MailHistoryBar: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var t
    @State private var busy = false

    /// The accounts this list is showing: one for a folder, all of them for a unified mailbox.
    private var accounts: [Account] {
        let scoped: String? = {
            if case .folder(let id) = model.mailbox { return model.folders.first { $0.id == id }?.accountId }
            return nil
        }()
        return model.accounts.filter { ($0.syncEnabled ?? true) && (scoped == nil || $0.id == scoped) }
    }

    var body: some View {
        let mine = accounts.compactMap { model.status($0.id) }
        let pending = mine.reduce(0) { $0 + ($1.sync.historyPending ?? 0) }
        let downloading = mine.contains { ($0.sync.historyRunning ?? false) || ($0.sync.inProgress && ($0.sync.historyPending ?? 0) > 0) }
        let stored = mine.reduce(0) { $0 + ($1.sync.messagesStored ?? 0) }
        let limited = accounts.filter { ($0.syncDays ?? 90) > 0 }

        // Everything is here and set to stay that way.
        if !accounts.isEmpty && (pending > 0 || !limited.isEmpty) {
            let loadAll = !limited.isEmpty
            HStack(spacing: 7) {
                if downloading {
                    ProgressView().controlSize(.small).scaleEffect(0.7).frame(width: 14, height: 14)
                } else {
                    Image(systemName: "arrow.down.circle").auraFont(12).foregroundStyle(.ink3)
                }
                let text = message(downloading: downloading, pending: pending, stored: stored, limited: limited)
                Text(text)
                    .auraFont(11.5).foregroundStyle(.ink2).lineLimit(1).truncationMode(.tail)
                    .help(text)
                Spacer(minLength: 4)
                if loadAll || !downloading {
                    Button(busy ? "Starting…" : loadAll ? "Load all mail" : "Resume") { run(loadAll: loadAll) }
                        .buttonStyle(.plain)
                        .auraFont(11.5, .semibold)
                        .foregroundStyle(t.accentText)
                        .disabled(busy)
                }
            }
            .padding(.horizontal, 14).padding(.vertical, 6)
            .overlay(alignment: .top) { Rectangle().fill(Color.hairline).frame(height: 1) }
        }
    }

    private func message(downloading: Bool, pending: Int, stored: Int, limited: [Account]) -> String {
        // The list pane narrows to 300pt, so these stay short; the full sentence is in the tooltip.
        if downloading { return "Downloading older mail — \(stored.formatted()) so far" }
        if pending > 0 { return "Older mail is still to download." }
        if limited.count == 1 { return "Only the last \(windowName(limited[0].syncDays ?? 90)) is downloaded." }
        return "Only recent mail is downloaded."
    }

    private func windowName(_ days: Int) -> String {
        switch days {
        case 7: return "week"
        case 30: return "30 days"
        case 90: return "3 months"
        case 180: return "6 months"
        case 365: return "year"
        case 1825: return "5 years"
        default: return "\(days.formatted()) days"
        }
    }

    /// Accounts already set to all mail only need a nudge; the rest need their window opened up first.
    private func run(loadAll: Bool) {
        busy = true
        let ids = accounts.map(\.id)
        Task {
            for id in ids {
                if loadAll { _ = try? await model.api.downloadHistory(id) } else { try? await model.api.syncAccount(id) }
            }
            model.reloadAccounts()
            model.reloadStatuses()
            busy = false
        }
    }
}

/* ───────── Categories ───────── */

struct CategoryChips: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var t
    var body: some View {
        ScrollViewReader { proxy in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    chip(nil, "All").id("all")
                    ForEach(FilterText.categories, id: \.0) { c in chip(c.0, c.1).id(c.0) }
                }
            }
            .onAppear { proxy.scrollTo(model.category ?? "all", anchor: .center) }
            .onChange(of: model.category) { _, c in withAnimation { proxy.scrollTo(c ?? "all", anchor: .center) } }
        }
    }
    private func chip(_ value: String?, _ label: String) -> some View {
        let on = model.category == value
        return Button { withAnimation(t.spring) { model.setCategory(value) } } label: {
            HStack(spacing: 5) {
                if let value { Circle().fill(Accent.swatch(categoryMeta[value]?.1)).frame(width: 7, height: 7) }
                Text(label)
            }
            .auraFont(12, on ? .semibold : .medium)
            .foregroundStyle(on ? Color.white : Color.ink2)
            .padding(.horizontal, 10).frame(height: 26)
            .background(on ? AnyShapeStyle(t.accent) : AnyShapeStyle(Color.washActive), in: Capsule())
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
    }
}

/* ───────── Bulk actions ───────── */

struct BulkBar: View {
    @Environment(AppModel.self) private var model
    @Binding var movePicker: Bool
    var body: some View {
        let ids = model.targets
        let selected = model.threads.filter { model.checked.contains($0.threadId) }
        let anyUnread = selected.contains { $0.unreadCount > 0 }
        let allFlagged = !selected.isEmpty && selected.allSatisfy(\.flagged)
        HStack(spacing: 2) {
            Button { model.checked = [] } label: { Image(systemName: "xmark").auraFont(11, .bold) }.buttonStyle(.plain).foregroundStyle(.ink2).help("Clear selection (Esc)")
            Text("\(ids.count) selected").auraFont(12.5, .semibold).padding(.leading, 6)
            Button("Select all") { model.checked = Set(model.threads.map(\.threadId)) }.buttonStyle(.plain).auraFont(12, .medium).foregroundStyle(.tint).padding(.leading, 6)
            Spacer()
            IconButton(symbol: anyUnread ? "envelope.open" : "envelope.badge", help: anyUnread ? "Mark as read (U)" : "Mark as unread (U)", size: 26) { model.act(ids, anyUnread ? "read" : "unread") }
            IconButton(symbol: allFlagged ? "star.slash" : "star", help: allFlagged ? "Unflag (S)" : "Flag (S)", size: 26) { model.act(ids, allFlagged ? "unflag" : "flag") }
            IconButton(symbol: "archivebox", help: "Archive (E)", size: 26) { model.act(ids, "archive") }
            IconButton(symbol: model.inTrashOrJunk ? "trash.slash" : "trash", help: model.inTrashOrJunk ? "Delete forever" : "Move to Trash (#)", size: 26) { deleteOrTrash(model, ids) }
            Menu { ThreadActionsMenu(ids: ids, movePicker: $movePicker, compact: true) } label: { Image(systemName: "ellipsis.circle").auraFont(13) }
                .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().padding(.horizontal, 4)
        }
        .padding(.horizontal, 14).frame(height: 38)
        .background(Color.washActive)
    }
}

/*
 * Delete, or move to Trash — and ask first when it is the one that cannot be taken back.
 *
 * Everywhere else in this app, delete means "move to Trash" and the undo toast will bring it back. In Trash and
 * Junk the same key, the same toolbar button and the same hover action mean "remove this from the mail server
 * for good", with no undo and no question asked. The web client has always confirmed this; the Mac did not, so
 * one stray press of the big key in the wrong mailbox destroyed mail permanently.
 *
 * The question lives here rather than at the four call sites so that every route to a permanent delete goes
 * through it.
 */
@MainActor
func deleteOrTrash(_ model: AppModel, _ ids: [String]) {
    guard model.inTrashOrJunk else {
        model.act(ids, "trash")
        return
    }
    let what = ids.count == 1 ? "this conversation" : "\(ids.count) conversations"
    let alert = NSAlert()
    alert.alertStyle = .critical
    alert.messageText = ids.count == 1 ? "Delete this conversation for good?" : "Delete \(ids.count) conversations for good?"
    alert.informativeText = "This removes \(what) from your mail server. It cannot be undone."
    alert.addButton(withTitle: "Delete for good")
    alert.addButton(withTitle: "Cancel")
    alert.buttons.first?.hasDestructiveAction = true
    guard alert.runModal() == .alertFirstButtonReturn else { return }
    model.act(ids, "delete")
}

/// Every action for one or more conversations (context menu, bulk "more" menu).
struct ThreadActionsMenu: View {
    @Environment(AppModel.self) private var model
    let ids: [String]
    @Binding var movePicker: Bool
    var compact = false
    var body: some View {
        let items = model.threads.filter { ids.contains($0.threadId) }
        let anyUnread = items.contains { $0.unreadCount > 0 }
        let allFlagged = !items.isEmpty && items.allSatisfy(\.flagged)
        let applied = Set(items.flatMap { $0.labelIds ?? [] })
        let isJunk = model.inTrashOrJunk && { if case .unified("junk") = model.mailbox { return true }; if case .folder(let id) = model.mailbox { return model.folder(id)?.specialUse == "junk" }; return false }()
        if !compact {
            // The single-key shortcut is shown next to each action, which is how anyone ever learns them.
            Button(anyUnread ? "Mark as Read  U" : "Mark as Unread  U") { model.act(ids, anyUnread ? "read" : "unread") }
            Button(allFlagged ? "Unflag  S" : "Flag  S") { model.act(ids, allFlagged ? "unflag" : "flag") }
            Divider()
            Button("Archive  E") { model.act(ids, "archive") }
        }
        Button("Move to…") { if model.checked.isEmpty, let id = ids.first { model.selectedThread = id }; movePicker = true }
            .disabled(Set(items.map(\.latest.accountId)).count > 1)
        if !model.labels.isEmpty {
            Menu("Labels") {
                ForEach(model.labels) { l in
                    Button { model.act(ids, applied.contains(l.id) ? "unlabel" : "label", labelId: l.id) } label: {
                        if applied.contains(l.id) { Label(l.name, systemImage: "checkmark") } else { Text(l.name) }
                    }
                }
            }
        }
        Menu("Categorize") {
            ForEach(FilterText.categories, id: \.0) { c in
                Button { model.act(ids, "categorize", category: c.0) } label: {
                    if items.allSatisfy({ $0.latest.category == c.0 }) { Label(c.1, systemImage: "checkmark") } else { Text(c.1) }
                }
            }
        }
        Divider()
        Button(isJunk ? "Not Junk" : "Report Junk") { model.act(ids, isJunk ? "not_spam" : "spam") }
        if model.inTrashOrJunk {
            Button("Delete Forever", role: .destructive) { model.act(ids, "delete") }
        } else if !compact {
            Button("Move to Trash") { model.act(ids, "trash") }
        }
    }
}

/* ───────── Outbox ───────── */

struct OutboxList: View {
    @Environment(AppModel.self) private var model
    var body: some View {
        if model.outboxItems.isEmpty {
            EmptyState(symbol: "paperplane", title: "Outbox is empty", message: "Emails waiting for their undo window, sending, or that failed to send show up here.").frame(maxHeight: .infinity)
        } else {
            ScrollView {
                LazyVStack(spacing: 2) {
                    ForEach(model.outboxItems) { item in OutboxRow(item: item) }
                }
                .padding(6)
            }
        }
    }
}

struct OutboxRow: View {
    @Environment(AppModel.self) private var model
    let item: OutboxItem
    @State private var busy = false
    var body: some View {
        let (label, color): (String, Color) = {
            switch item.status {
            case "queued": return ("Waiting to send", .info)
            case "sending": return ("Sending…", .info)
            case "sent": return ("Sent", .success)
            case "failed": return ("Failed", .danger)
            default: return ("Cancelled", .ink3)
            }
        }()
        HStack(alignment: .top, spacing: 11) {
            Image(systemName: item.status == "failed" ? "exclamationmark.triangle.fill" : item.status == "sent" ? "checkmark.circle.fill" : "paperplane.fill")
                .auraFont(14).foregroundStyle(color).frame(width: 30, height: 30).background(color.opacity(0.12), in: Circle())
            VStack(alignment: .leading, spacing: 3) {
                HStack {
                    Text(item.to.map(\.display).joined(separator: ", ").isEmpty ? "(no recipient)" : "To: " + item.to.map(\.display).joined(separator: ", "))
                        .auraFont(13.5, .semibold).lineLimit(1)
                    Spacer()
                    StatusDot(label: label, color: color, busy: item.status == "sending" || item.status == "queued")
                }
                Text(item.subject.isEmpty ? "(no subject)" : item.subject).auraFont(13).foregroundStyle(.ink).lineLimit(1)
                if let e = item.error, item.status == "failed" { Text(e).auraFont(12).foregroundStyle(.danger).fixedSize(horizontal: false, vertical: true) }
                HStack(spacing: 8) {
                    Text(model.account(item.accountId)?.email ?? "").auraFont(11.5).foregroundStyle(.ink3)
                    Text(item.status == "queued" ? "sends \(timeAgo(item.sendAt))" : timeAgo(item.createdAt)).auraFont(11.5).foregroundStyle(.ink3)
                    Spacer()
                    if item.status == "failed" {
                        AsyncButton(title: "Retry", symbol: "arrow.clockwise", kind: .primary, size: .small, busy: busy) {
                            do { try await model.api.retrySend(item.id); model.show("Sending again"); model.loadOutbox() } catch { model.show(error.localizedDescription) }
                        }
                    }
                    if item.status == "queued" {
                        AsyncButton(title: "Cancel", size: .small, busy: busy) {
                            do {
                                let r = try await model.api.cancelSend(item.id)
                                if r.ok, let req = r.request { model.compose = ComposeDraft(sendRequest: req) }
                                model.show(r.ok ? "Sending cancelled — reopened in the composer" : (r.reason ?? "Too late — the email was already sent"))
                                model.loadOutbox()
                            } catch { model.show(error.localizedDescription) }
                        }
                    }
                }
            }
        }
        .padding(10)
        .background(Color.wash, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}

/* ───────── Drafts saved in AuraMail ───────── */

struct ServerDraftsSection: View {
    @Environment(AppModel.self) private var model
    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("SAVED IN AURAMAIL").auraFont(10.5, .bold).foregroundStyle(.ink3).padding(.horizontal, 10).padding(.top, 4).padding(.bottom, 2)
            ForEach(model.serverDrafts) { d in
                HoverRow { hover in
                    HStack(spacing: 11) {
                        Image(systemName: "pencil.and.outline").auraFont(13).foregroundStyle(.tint).frame(width: 30, height: 30).background(Color.washActive, in: Circle())
                        VStack(alignment: .leading, spacing: 2) {
                            Text((d.request.to ?? []).isEmpty ? "No recipients yet" : "To: " + (d.request.to ?? []).map(\.display).joined(separator: ", ")).auraFont(13, .semibold).lineLimit(1)
                            Text((d.request.subject ?? "").isEmpty ? "(no subject)" : d.request.subject!).auraFont(12.5).foregroundStyle(.ink2).lineLimit(1)
                        }
                        Spacer()
                        if hover {
                            IconButton(symbol: "trash", help: "Discard draft", size: 24) {
                                Task { try? await model.api.deleteDraft(d.id); model.loadServerDrafts() }
                            }
                        }
                        Text(shortDate(d.updatedAt)).auraFont(11.5).foregroundStyle(.ink3)
                    }
                    .padding(.horizontal, 10).padding(.vertical, 8)
                    .contentShape(Rectangle())
                    .onTapGesture { model.compose = ComposeDraft(serverDraft: d) }
                }
                .clipShape(RoundedRectangle(cornerRadius: 12))
            }
            Rectangle().fill(Color.hairline).frame(height: 1).padding(.vertical, 6)
        }
    }
}

struct ThreadRow: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var theme
    let t: ThreadSummary
    let selected: Bool
    var checked = false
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
                if checked {
                    Circle().fill(theme.accent).frame(width: theme.compact ? 30 : 36, height: theme.compact ? 30 : 36)
                        .overlay(Image(systemName: "checkmark").font(.system(size: 14, weight: .bold)).foregroundStyle(.white))
                } else {
                    Avatar(address: m.isOutgoing ? (m.to.first ?? m.from) : m.from, size: theme.compact ? 30 : 36)
                }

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
                            IconButton(symbol: model.inTrashOrJunk ? "trash.slash" : "trash", help: model.inTrashOrJunk ? "Delete forever" : "Move to Trash", size: 22) { deleteOrTrash(model, [t.threadId]) }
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
                if !tags.isEmpty || (t.isFollowUp && model.settings.reading.showFollowUpTags) || accountColor != nil || (m.category.map { $0 != "primary" } ?? false) {
                    HStack(spacing: 5) {
                        if let accountColor { Circle().fill(accountColor).frame(width: 6, height: 6) }
                        if t.isFollowUp && model.settings.reading.showFollowUpTags { LabelChip(name: "Follow-up", color: "violet") }
                        if let c = m.category, c != "primary", model.category == nil, let meta = categoryMeta[c] { LabelChip(name: meta.0, color: meta.1) }
                        ForEach(tags.prefix(3)) { LabelChip(name: $0.name, color: $0.color) }
                    }
                    .padding(.top, 3)
                }
            }
        }
        .padding(.horizontal, 10).padding(.vertical, theme.rowPad)
        .background {
            let shape = RoundedRectangle(cornerRadius: theme.rowRadius, style: .continuous)
            ZStack {
                // Unread mail has to be obvious at a glance, so it carries three signals that survive any accent
                // colour and either appearance: a wash, a hairline ring, and a rail down the leading edge.
                if unread && !(selected || checked) {
                    shape.fill(theme.accent.opacity(theme.dark ? 0.24 : 0.14))
                        .overlay(shape.strokeBorder(theme.accent.opacity(theme.dark ? 0.42 : 0.28)))
                        .overlay(alignment: .leading) { Rectangle().fill(theme.accent).frame(width: 3).clipShape(shape) }
                }
                shape.fill(selected || checked ? theme.accentSoft : hover ? Color.washHover : .clear)
                    .overlay { if selected || checked { shape.strokeBorder(theme.accent.opacity(0.35)) } }
            }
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

/// Label picker for one or more conversations (the “l” shortcut): toggles labels, or creates one from the search text.
struct LabelPickerSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let ids: [String]
    @State private var query = ""

    var body: some View {
        let items = model.threads.filter { ids.contains($0.threadId) }
        let everywhere = { (l: MailLabel) in !items.isEmpty && items.allSatisfy { ($0.labelIds ?? []).contains(l.id) } }
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        let shown = model.labels.filter { q.isEmpty || $0.name.lowercased().contains(q) }
        SheetScaffold(title: "Label \(ids.count) conversation\(ids.count == 1 ? "" : "s")", width: 380, height: 440) {
            VStack(alignment: .leading, spacing: 8) {
                SearchField(text: $query, prompt: "Label as…", onSubmit: {
                    if shown.count == 1 { model.act(ids, everywhere(shown[0]) ? "unlabel" : "label", labelId: shown[0].id); dismiss() }
                    else if !q.isEmpty, !model.labels.contains(where: { $0.name.lowercased() == q }) {
                        let name = query.trimmingCharacters(in: .whitespaces)
                        Task {
                            if let l = try? await model.api.createLabel(name: name, color: Accent.names[model.labels.count % Accent.names.count]) {
                                model.reloadLabels(); model.act(ids, "label", labelId: l.id)
                            }
                            dismiss()
                        }
                    }
                }, focusToken: 1)
                ForEach(shown) { l in
                    let on = everywhere(l)
                    Button { model.act(ids, on ? "unlabel" : "label", labelId: l.id) } label: {
                        HStack(spacing: 9) {
                            Image(systemName: on ? "checkmark.square.fill" : "square").foregroundStyle(on ? AnyShapeStyle(.tint) : AnyShapeStyle(Color.ink3))
                            Image(systemName: "tag.fill").foregroundStyle(Accent.swatch(l.color))
                            Text(l.name).auraFont(13.5, .medium)
                            Spacer()
                        }
                        .padding(.horizontal, 8).frame(height: 30).contentShape(Rectangle())
                    }
                    .buttonStyle(HoverRowStyle(radius: 8))
                }
                if !q.isEmpty && !model.labels.contains(where: { $0.name.lowercased() == q }) {
                    Text("Press Return to create “\(query.trimmingCharacters(in: .whitespaces))”").auraFont(12).foregroundStyle(.ink3)
                }
            }
        } footer: {
            Spacer()
            Button("Done") { dismiss() }.auraButton(.primary).keyboardShortcut(.defaultAction)
        }
    }
}

/// Advanced search filters (web SearchPage): scope, from, attachments, unread, date range, category, operators, recent searches.
struct AdvancedSearchPanel: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var t

    var body: some View {
        @Bindable var model = model
        let f = model.searchFilters
        VStack(alignment: .leading, spacing: 9) {
            HStack(spacing: 8) {
                Segmented(options: [.init(value: "all", label: "All mail"), .init(value: "account", label: "Account"), .init(value: "folder", label: "Folder")],
                          selection: f.scope, small: true) { v in
                    model.searchFilters.scope = v
                    if v != "all" && model.searchFilters.accountId == nil { model.searchFilters.accountId = model.accounts.first?.id }
                    if v == "folder" && model.searchFilters.folderId == nil {
                        model.searchFilters.folderId = model.folders.first { $0.accountId == model.searchFilters.accountId && $0.specialUse == "inbox" }?.id
                    }
                    model.runSearch()
                }
                Spacer()
                if f.isActive { Button("Reset") { model.searchFilters = SearchFilters(); model.runSearch() }.buttonStyle(.plain).auraFont(12, .semibold).foregroundStyle(t.accentText) }
            }
            if f.scope != "all" {
                HStack(spacing: 6) {
                    MenuPicker(options: model.accounts.map { ($0.id, $0.title) }, selection: f.accountId ?? "", width: nil) { v in
                        model.searchFilters.accountId = v
                        model.searchFilters.folderId = f.scope == "folder" ? model.folders.first { $0.accountId == v && $0.specialUse == "inbox" }?.id : nil
                        model.runSearch()
                    }
                    if f.scope == "folder" {
                        MenuPicker(options: flattenTree(buildFolderTree(model.folders.filter { $0.accountId == f.accountId && $0.selectable })).map { ($0.0.id, String(repeating: "  ", count: $0.1) + $0.0.name) },
                                   selection: f.folderId ?? "", width: nil) { model.searchFilters.folderId = $0; model.runSearch() }
                    }
                }
            }
            HStack(spacing: 6) {
                AuraField(placeholder: "From", text: $model.searchFilters.from, onSubmit: { model.runSearch() }, onBlur: { model.runSearch() }).frame(maxWidth: 160)
                toggle("paperclip", "Attachments", f.hasAttachment) { model.searchFilters.hasAttachment.toggle(); model.runSearch() }
                toggle("envelope.badge", "Unread", f.unread) { model.searchFilters.unread.toggle(); model.runSearch() }
            }
            HStack(spacing: 6) {
                dateField("After", f.after) { model.searchFilters.after = $0; model.runSearch() }
                dateField("Before", f.before) { model.searchFilters.before = $0; model.runSearch() }
                MenuPicker(options: [("", "Any category")] + FilterText.categories, selection: f.category ?? "", width: nil) {
                    model.searchFilters.category = $0.isEmpty ? nil : $0; model.runSearch()
                }
            }
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 5) {
                    ForEach([("from:", "Sender"), ("to:", "Recipient"), ("subject:", "Subject"), ("has:attachment ", "Files"), ("is:unread ", "Unread"),
                             ("is:flagged ", "Flagged"), ("after:", "After date"), ("before:", "Before date")], id: \.0) { op, help in
                        Button { model.searchText += (model.searchText.isEmpty || model.searchText.hasSuffix(" ") ? "" : " ") + op; model.searchFocusToken += 1 } label: {
                            Text(op.trimmingCharacters(in: .whitespaces)).auraFont(11.5, .medium, design: .monospaced).foregroundStyle(.ink2)
                                .padding(.horizontal, 7).frame(height: 22).background(Color.washActive, in: Capsule())
                        }
                        .buttonStyle(.plain).help(help)
                    }
                }
            }
            if !model.recentSearches.isEmpty {
                HStack(spacing: 5) {
                    Image(systemName: "clock.arrow.circlepath").auraFont(11).foregroundStyle(.ink3)
                    ForEach(model.recentSearches, id: \.self) { r in
                        Button { model.searchText = r } label: {
                            Text(r).auraFont(11.5).foregroundStyle(t.accentText).lineLimit(1).padding(.horizontal, 7).frame(height: 22).background(t.accentSoft, in: Capsule())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
        .padding(10)
        .card(12)
    }

    private func toggle(_ symbol: String, _ label: String, _ on: Bool, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Label(label, systemImage: symbol).auraFont(12, .medium).foregroundStyle(on ? Color.white : Color.ink2)
                .padding(.horizontal, 9).frame(height: 28)
                .background(on ? AnyShapeStyle(t.accent) : AnyShapeStyle(Color.washActive), in: Capsule())
        }
        .buttonStyle(.plain)
    }

    private func dateField(_ label: String, _ value: Date?, _ set: @escaping (Date?) -> Void) -> some View {
        HStack(spacing: 4) {
            if let value {
                DatePicker(label, selection: Binding(get: { value }, set: { set($0) }), displayedComponents: .date).labelsHidden().datePickerStyle(.field)
                Button { set(nil) } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(.ink3) }.buttonStyle(.plain)
            } else {
                Button(label + "…") { set(Calendar.current.date(byAdding: .month, value: label == "After" ? -1 : 0, to: Date())) }.auraButton(.secondary, .small)
            }
        }
    }
}
