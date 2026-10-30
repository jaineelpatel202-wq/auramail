import SwiftUI
import QuickLook

struct ThreadView: View {
    @Environment(AppModel.self) private var model
    let threadId: String
    var fullscreen = false
    @Environment(\.aura) private var theme
    @State private var detail: ThreadDetail?
    @State private var error: String?

    /*
     * What to draw: the server's answer when it is here, and until then the conversation built from the list
     * row, so clicking shows the conversation instead of a spinner.
     *
     * `detail` stays the only thing anything with an effect reads — reply, forward, and marking read all wait
     * for it. This is for drawing, not for deciding.
     */
    private var shown: ThreadDetail? { detail ?? model.threads.first { $0.threadId == threadId }?.provisionalDetail }
    private var provisional: Bool { detail == nil && shown != nil }
    @State private var expanded: [String: Bool] = [:]
    @State private var movePicker = false

    var body: some View {
        VStack(spacing: 0) {
            actionBar
            Rectangle().fill(Color.hairline).frame(height: 1)
            Group {
                if let d = shown {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 12) {
                            Text(d.subject.isEmpty ? "(no subject)" : d.subject)
                                .auraFont(22, .bold).foregroundStyle(.ink).textSelection(.enabled)
                            let labels = Array(Set(d.messages.flatMap { $0.labelIds ?? [] })).compactMap { model.label($0) }
                            let followUp = model.settings.reading.showFollowUpTags && d.messages.contains { $0.isFollowUp == true }
                            let cat = d.messages.last?.category.flatMap { $0 == "primary" ? nil : categoryMeta[$0] }
                            if !labels.isEmpty || followUp || cat != nil {
                                HStack(spacing: 6) {
                                    if followUp { LabelChip(name: "Follow-up", color: "violet") }
                                    if let cat { LabelChip(name: cat.0, color: cat.1) }
                                    ForEach(labels) { LabelChip(name: $0.name, color: $0.color) }
                                }
                            }
                            if let latest = d.messages.last(where: { !$0.isOutgoing }) ?? d.messages.last, latest.isDraft != true {
                                AIAssistCard(message: latest, threadId: d.threadId, messageCount: d.messages.count).id(latest.id)
                                EventSuggestionCard(message: latest).id("ev-" + latest.id)
                            }
                            // Reading order is a display choice; the messages stay in date order everywhere else.
                            let ordered = model.settings.reading.threadOrder == "oldest" ? d.messages : d.messages.reversed().map { $0 }
                            ForEach(Array(ordered.enumerated()), id: \.element.id) { _, m in
                                let age = d.messages.firstIndex { $0.id == m.id } ?? 0
                                let open = expanded[m.id] ?? (age == d.messages.count - 1 || (!m.seen && age >= d.messages.count - 3))
                                MessageCard(m: m, open: open, thread: d) { expanded[m.id] = !open }
                            }
                            // Reply quotes the message it answers, so these wait for the real bodies rather
                            // than composing from an outline that has none.
                            if let last = d.messages.last, !provisional {
                                HStack(spacing: 8) {
                                    Button { model.compose = replyDraft(model, last, "reply") } label: { Label("Reply", systemImage: "arrowshape.turn.up.left") }
                                        .auraButton(model.settings.sending.defaultReply == "reply" ? .primary : .secondary)
                                    Button { model.compose = replyDraft(model, last, "replyAll") } label: { Label("Reply all", systemImage: "arrowshape.turn.up.left.2") }
                                        .auraButton(model.settings.sending.defaultReply == "replyAll" ? .primary : .secondary)
                                    Button { model.compose = replyDraft(model, last, "forward") } label: { Label("Forward", systemImage: "arrowshape.turn.up.right") }
                                        .auraButton(.secondary)
                                }
                                .padding(.top, 4)
                            }
                        }
                        .padding(24)
                        .frame(maxWidth: 900, alignment: .leading)
                        .frame(maxWidth: .infinity)
                    }
                } else if let error {
                    ErrorState(title: "Couldn’t open this conversation", message: error) { Task { await load() } }
                        .frame(maxHeight: .infinity)
                } else {
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
        }
        .task(id: model.threadReload) { await load() }
        .onExitCommand { if fullscreen { model.selectedThread = nil } }
        .sheet(isPresented: $movePicker) { MovePicker(accountId: shown?.messages.last?.accountId) { id in model.act([threadId], "move", folderId: id) } }
    }

    private var actionBar: some View {
        let flagged = shown?.messages.contains { $0.flagged } == true
        let isJunk = model.folder(shown?.messages.last?.folderId)?.specialUse == "junk"
        let applied = Set(shown?.messages.flatMap { $0.labelIds ?? [] } ?? [])
        return HStack(spacing: 2) {
            if fullscreen {
                Button { model.selectedThread = nil } label: { Label("Back", systemImage: "chevron.left") }.auraButton(.ghost, .small)
                    .keyboardShortcut("[", modifiers: .command)
                Rectangle().fill(Color.hairline).frame(width: 1, height: 18).padding(.horizontal, 6)
            }
            // Reply and forward quote the message they answer, so they wait for the real bodies.
            if let last = detail?.messages.last {
                let mode = model.settings.sending.defaultReply
                IconButton(symbol: mode == "replyAll" ? "arrowshape.turn.up.left.2" : "arrowshape.turn.up.left", help: mode == "replyAll" ? "Reply all" : "Reply") {
                    model.compose = replyDraft(model, last, mode)
                }
                .keyboardShortcut("r", modifiers: [.command, .shift])
                IconButton(symbol: "arrowshape.turn.up.right", help: "Forward") { model.compose = replyDraft(model, last, "forward") }
            }
            if (shown?.messages.count ?? 0) > 1 {
                let newestFirst = model.settings.reading.threadOrder != "oldest"
                IconButton(symbol: newestFirst ? "arrow.down.to.line" : "arrow.up.to.line",
                           help: newestFirst ? "Newest message first — switch to oldest first" : "Oldest message first — switch to newest first") {
                    model.updateSetting("reading", "threadOrder", newestFirst ? "oldest" : "newest")
                }
            }
            Spacer()
            IconButton(symbol: "archivebox", help: "Archive") { model.act([threadId], "archive") }
            IconButton(symbol: model.inTrashOrJunk ? "trash.slash" : "trash", help: model.inTrashOrJunk ? "Delete forever" : "Move to Trash") { deleteOrTrash(model, [threadId]) }
            IconButton(symbol: flagged ? "star.fill" : "star", help: flagged ? "Unflag" : "Flag", tint: flagged ? .orange : nil) { model.act([threadId], flagged ? "unflag" : "flag") }
            Menu {
                Button("Mark as Unread") { model.act([threadId], "unread"); model.selectedThread = nil }
                Button("Move to…") { movePicker = true }
                if !model.labels.isEmpty {
                    Menu("Labels") {
                        ForEach(model.labels) { l in
                            Button { model.act([threadId], applied.contains(l.id) ? "unlabel" : "label", labelId: l.id) } label: {
                                if applied.contains(l.id) { Label(l.name, systemImage: "checkmark") } else { Text(l.name) }
                            }
                        }
                    }
                }
                Menu("Categorize") {
                    ForEach(FilterText.categories, id: \.0) { c in
                        Button { model.act([threadId], "categorize", category: c.0) } label: {
                            if shown?.messages.last?.category == c.0 { Label(c.1, systemImage: "checkmark") } else { Text(c.1) }
                        }
                    }
                }
                Button(isJunk ? "Not Junk" : "Report Junk") { model.act([threadId], isJunk ? "not_spam" : "spam") }
                if model.inTrashOrJunk { Button("Delete Forever", role: .destructive) { model.act([threadId], "delete") } }
            } label: { Image(systemName: "ellipsis.circle").auraFont(14).foregroundStyle(.ink2) }
                .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().padding(.horizontal, 6)
        }
        .padding(.horizontal, 12).frame(height: 48)
    }

    /*
     * Fetch this conversation's attachments while it is being read.
     *
     * The first request for an attachment makes the server download the whole message from the mail provider
     * and parse its entire MIME tree to pull out one part — which is why the first click on a PDF waits and
     * every click after it does not. Doing that work now, unasked, means the click has none left to do.
     *
     * Skipped for anything big: a 40MB file nobody opens is bandwidth and disk spent on a guess. Inline images
     * are skipped too — the body already loads those. One at a time, well behind the reading.
     */
    private func warmAttachments(of thread: ThreadDetail) {
        let wanted = thread.messages.flatMap { m in
            m.attachments.filter { !$0.inline && $0.size <= 8 * 1024 * 1024 }.map { (m.id, $0.id) }
        }
        guard !wanted.isEmpty else { return }
        Task {
            try? await Task.sleep(for: .milliseconds(700))
            for (messageId, attachmentId) in wanted.prefix(6) {
                if Task.isCancelled { return }
                await model.api.warmAttachment(messageId, attachmentId)
            }
        }
    }

    private func load() async {
        error = nil
        // Last time's copy, so a conversation you have read before opens with its text already there.
        if detail == nil, let cached: ThreadDetail = CacheStore.load(ThreadDetail.self, from: "thread|" + threadId) {
            detail = cached
        }
        do {
            let d = try await model.api.thread(threadId)
            detail = d
            CacheStore.save(d, as: "thread|" + threadId)
            warmAttachments(of: d)
            if model.settings.reading.markAsReadOnOpen, d.messages.contains(where: { !$0.seen }) {
                try? await Task.sleep(for: .seconds(model.settings.reading.markAsReadDelaySeconds))
                if !Task.isCancelled { model.act([threadId], "read") }
            }
        } catch is CancellationError {
        } catch {
            self.error = error.localizedDescription
        }
    }
}

struct MessageCard: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var theme
    let m: MessageDetail
    let open: Bool
    /// The conversation this message belongs to, so its attachment chips can step through every file in the thread.
    var thread: ThreadDetail?
    let toggle: () -> Void
    /*
     * The prepared body, worked out once per message rather than on every rebuild.
     *
     * Preparing it scans the whole document, and the view rebuilds for reasons that have nothing to do with the
     * message — a window resize writes this card's height, which re-runs its body. On a long newsletter that
     * was around 176ms of regex each time, which is what made dragging the window edge stutter.
     */
    @State private var prepared: (html: String, hasRemote: Bool, hasQuote: Bool)?
    @State private var allowRemote = false
    @State private var height: CGFloat = 80
    @State private var showDetails = false
    @State private var previewURL: URL?
    @State private var showQuote = false
    /// Filled in when this message's body had to be downloaded on open (oversized, or history still arriving).
    @State private var fetched: MessageDetail?

    /// The message to render: the one we were given, or the one we fetched its body for.
    private var shown: MessageDetail { m.bodyPending == true ? (fetched ?? m) : m }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 12) {
                Avatar(address: m.from, size: 36)
                VStack(alignment: .leading, spacing: 2) {
                    HStack {
                        Text(m.from.display + (m.isOutgoing ? " (you)" : "")).auraFont(14, m.seen ? .semibold : .bold).foregroundStyle(.ink)
                            .lineLimit(1).layoutPriority(1)
                        if open { Text("<\(m.from.address)>").auraFont(12.5).foregroundStyle(.ink2).lineLimit(1).truncationMode(.middle) }
                        Spacer(minLength: 8)
                        Text(shortDate(m.date)).auraFont(12.5).foregroundStyle(.ink2).lineLimit(1).fixedSize()
                            .help(longDate(m.date))
                        if m.isDraft == true {
                            Button { model.compose = ComposeDraft(imapDraft: m) } label: { Label("Continue editing", systemImage: "pencil.line") }
                                .auraButton(.secondary, .small)
                        }
                    }
                    if open {
                        Text("to " + (m.to + m.cc).map { model.ownAddresses.contains($0.address.lowercased()) ? "me" : $0.display }.joined(separator: ", "))
                            .auraFont(12.5).foregroundStyle(.ink2).lineLimit(showDetails ? nil : 1)
                            .onTapGesture { showDetails.toggle() }
                    } else {
                        Text(m.snippet).auraFont(12.5).foregroundStyle(.ink2).lineLimit(1)
                    }
                }
            }
            .padding(14)
            .contentShape(Rectangle())
            .onTapGesture(perform: toggle)

            if open {
                if showDetails { details.padding(.horizontal, 14).padding(.bottom, 8) }
                if let pgp = m.security?.pgp, pgp != "none" {
                    Label(pgp == "decrypted" ? "Decrypted with OpenPGP" : pgp == "signed" ? "Signed\(m.security?.signedBy.map { " by \($0)" } ?? "")" : "OpenPGP: \(pgp)", systemImage: "lock.fill")
                        .auraFont(12.5, .medium).foregroundStyle(theme.accentText).padding(.horizontal, 14).padding(.bottom, 6)
                }
                if m.bodyPending == true && fetched == nil {
                    HStack(spacing: 7) {
                        ProgressView().controlSize(.small).scaleEffect(0.7).frame(width: 14, height: 14)
                        Text("Downloading this message…").auraFont(12.5).foregroundStyle(.ink2)
                    }
                    .padding(.horizontal, 14).padding(.vertical, 18)
                }
                let body = prepared ?? EmailHTML.prepare(shown)
                if body.hasRemote && !allowRemote && model.settings.reading.blockRemoteImages {
                    HStack {
                        Image(systemName: "photo.badge.exclamationmark")
                        Text("Remote images are blocked to protect your privacy.")
                        Spacer()
                        Button("Load images") { allowRemote = true }.buttonStyle(.link)
                    }
                    .auraFont(12.5).foregroundStyle(.ink2).padding(10).background(Color.washActive, in: RoundedRectangle(cornerRadius: 10))
                    .padding(.horizontal, 14).padding(.bottom, 8)
                }
                EmailWebView(api: model.api, html: body.html, allowRemote: allowRemote || !model.settings.reading.blockRemoteImages,
                             dark: theme.dark && model.settings.appearance.emailBodyTheme == "adaptive",
                             hideQuotes: body.hasQuote && !showQuote,
                             onMailto: { model.compose = mailtoDraft($0) }, height: $height)
                    .frame(height: m.bodyPending == true && fetched == nil ? 0 : height)
                    .background(theme.dark && model.settings.appearance.emailBodyTheme == "adaptive" ? Color(hex: "1b1d25") : Color.white)
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                    .padding(.horizontal, 10)
                if body.hasQuote {
                    Button { withAnimation { showQuote.toggle() } } label: {
                        HStack(spacing: 5) { Image(systemName: "ellipsis").auraFont(11, .bold); Text(showQuote ? "Hide quoted text" : "Show quoted text") }
                            .auraFont(12, .medium).foregroundStyle(.ink2).padding(.horizontal, 10).frame(height: 24).background(Color.washActive, in: Capsule())
                    }
                    .buttonStyle(.plain).padding(.horizontal, 14).padding(.top, 8)
                }
                let files = m.attachments.filter { a in
                    !(a.inline && (a.contentId.map { (m.html ?? "").localizedCaseInsensitiveContains($0.trimmingCharacters(in: CharacterSet(charactersIn: "<>"))) } ?? false))
                }
                if !files.isEmpty {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack {
                            ForEach(files) { a in AttachmentChip(messageId: m.id, a: a, thread: thread, previewURL: $previewURL) }
                        }.padding(12)
                    }
                }
                Spacer().frame(height: 10)
            }
        }
        .background(theme.solid ? Color.solidPanel : Color.glassStrong, in: RoundedRectangle(cornerRadius: theme.panelRadius(16, floating: true), style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: theme.panelRadius(16, floating: true), style: .continuous).strokeBorder(theme.solid ? Color.solidBorder : Color.hairline))
        .shadow(color: .black.opacity(theme.solid ? 0 : 0.06), radius: 10, y: 4)
        .quickLookPreview($previewURL)
        .task(id: TaskKey(id: m.id, open: open)) {
            // Fetch the body only when the message is actually open, and only once.
            if open, m.bodyPending == true, fetched == nil {
                fetched = try? await model.api.message(m.id)
            }
            // Scan the body once here rather than on every rebuild of this card.
            if open, prepared == nil { prepared = EmailHTML.prepare(shown) }
        }
        .onChange(of: fetched?.id) { _, _ in
            // The real body has arrived in place of the placeholder; it needs scanning in its own right.
            prepared = EmailHTML.prepare(shown)
        }
        .debugHook(model) { a in if a == "load-images" { allowRemote = true } }
    }

    private var details: some View {
        Grid(alignment: .leading, horizontalSpacing: 10, verticalSpacing: 3) {
            row("From", [m.from]); row("To", m.to); row("Cc", m.cc); row("Bcc", m.bcc); row("Reply-To", m.replyTo)
        }.auraFont(12.5).foregroundStyle(.ink).textSelection(.enabled)
    }

    @ViewBuilder private func row(_ label: String, _ list: [Address]) -> some View {
        if !list.isEmpty {
            GridRow { Text(label).foregroundStyle(.ink3); Text(list.map(\.full).joined(separator: ", ")) }
        }
    }
}

/// Re-runs the body fetch when a different message lands in this card, or when it is opened.
private struct TaskKey: Equatable {
    let id: String
    let open: Bool
}

/// Attachments open in Quick Look from a temporary file that is deleted when the preview closes or the app quits.
struct AttachmentChip: View {
    @Environment(AppModel.self) private var model
    let messageId: String
    let a: AttachmentMeta
    /// The whole conversation, so the pane can step between every file in it.
    var thread: ThreadDetail?
    @Binding var previewURL: URL?
    @State private var busy = false

    var body: some View {
        Button { open() } label: {
            HStack(spacing: 6) {
                if busy { ProgressView().controlSize(.small) } else { Image(systemName: "paperclip") }
                Text(a.filename).lineLimit(1)
                Text(fileSize(a.size)).foregroundStyle(.ink3)
            }
            .padding(.horizontal, 10).padding(.vertical, 6)
            .auraFont(12.5).background(Color.washActive, in: Capsule())
        }
        .buttonStyle(.plain)
        .contextMenu {
            Button("Open in AuraMail") { open() }
            Button("Open in Quick Look") { quickLook() }
            Button("Save As…") { save() }
            let providers = cloudProviders(model.integrations)
            if !providers.isEmpty {
                Divider()
                ForEach(providers, id: \.0) { p in Button("Save to \(p.1)") { saveToCloud(p.0, p.1) } }
            }
        }
        .onChange(of: previewURL) { old, new in if let old, new == nil { try? FileManager.default.removeItem(at: old) } }
    }

    private func download() async throws -> URL {
        let (data, _) = try await model.api.bytes(model.api.attachmentURL(messageId, a.id, disposition: "attachment"))
        let dir = TempFiles.dir
        let safe = a.filename.replacingOccurrences(of: "/", with: "_")
        let url = dir.appendingPathComponent(safe.isEmpty ? "attachment" : safe)
        try Quarantine.write(data, to: url, options: .atomic)
        return url
    }

    /// Read the file beside the conversation rather than in a Quick Look window that floats over everything.
    private func open() {
        model.openAttachment(AttachmentTarget(messageId: messageId, attachment: a), in: thread)
    }

    private func quickLook() {
        busy = true
        Task {
            defer { busy = false }
            do { previewURL = try await download() } catch { model.show(error.localizedDescription) }
        }
    }

    private func saveToCloud(_ provider: String, _ name: String) {
        busy = true
        Task {
            defer { busy = false }
            do {
                let url = try await model.api.saveToCloud(provider: provider, messageId: messageId, attachmentId: a.id)
                model.show("Saved “\(a.filename)” to \(name)", action: url == nil ? nil : "Open") { if let url, let u = URL(string: url), ["https", "http"].contains(u.scheme ?? "") { NSWorkspace.shared.open(u) } }
            } catch { model.show(error.localizedDescription) }
        }
    }

    private func save() {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = a.filename
        guard panel.runModal() == .OK, let dest = panel.url else { return }
        Task {
            do {
                let (data, _) = try await model.api.bytes(model.api.attachmentURL(messageId, a.id, disposition: "attachment"))
                try Quarantine.write(data, to: dest)
            } catch { model.show(error.localizedDescription) }
        }
    }
}

enum TempFiles {
    static var dir: URL {
        let d = FileManager.default.temporaryDirectory.appendingPathComponent("AuraMail-open", isDirectory: true)
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d
    }
    static func wipe() { try? FileManager.default.removeItem(at: dir) }
}

struct MovePicker: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let accountId: String?
    let pick: (String) -> Void
    var body: some View {
        VStack(alignment: .leading) {
            Text("Move to").auraFont(15, .semibold)
            List(model.folders.filter { $0.accountId == accountId && $0.selectable }) { f in
                Button { pick(f.id); dismiss() } label: {
                    Label(f.name, systemImage: mailboxIcon(f.specialUse)).padding(.leading, CGFloat(f.depth) * 12)
                }.buttonStyle(.plain)
            }
            HStack { Spacer(); Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction) }
        }
        .padding(20).frame(width: 340, height: 420)
    }
}

/* ───────────── Reply / forward drafts ───────────── */

@MainActor
func replyDraft(_ model: AppModel, _ m: MessageDetail, _ mode: String) -> ComposeDraft {
    let own = model.ownAddresses
    let account = model.account(m.accountId)?.id ?? model.accounts.first?.id
    let original = (m.html?.isEmpty == false ? m.html! : "<div style=\"white-space:pre-wrap\">\(EmailHTML.escape(m.text ?? ""))</div>")
    if mode == "forward" {
        let header = "<p>---------- Forwarded message ----------<br>From: \(EmailHTML.escape(m.from.full))<br>Date: \(longDate(m.date))<br>" +
            "Subject: \(EmailHTML.escape(m.subject))<br>To: \(EmailHTML.escape(m.to.map(\.full).joined(separator: ", ")))</p>"
        return ComposeDraft(mode: "forward", accountId: account,
                            subject: m.subject.lowercased().hasPrefix("fwd:") ? m.subject : "Fwd: \(m.subject)",
                            quotedHtml: header + original, relatedMessageId: m.id, forwardFrom: m.id,
                            forwardAttachments: m.attachments.filter { !$0.inline })
    }
    let primary = m.isOutgoing ? m.to : (m.replyTo.isEmpty ? [m.from] : m.replyTo)
    var cc: [Address] = []
    if mode == "replyAll" {
        var seen = Set(primary.map { $0.address.lowercased() })
        for a in m.to + m.cc where !own.contains(a.address.lowercased()) && !seen.contains(a.address.lowercased()) {
            seen.insert(a.address.lowercased()); cc.append(a)
        }
    }
    return ComposeDraft(
        mode: mode, accountId: account,
        to: primary.filter { m.isOutgoing || !own.contains($0.address.lowercased()) }, cc: cc,
        subject: m.subject.lowercased().hasPrefix("re:") ? m.subject : "Re: \(m.subject)",
        quotedHtml: "<p>On \(longDate(m.date)), \(EmailHTML.escape(m.from.full)) wrote:</p><blockquote style=\"margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex\">\(original)</blockquote>",
        relatedMessageId: m.id
    )
}

func mailtoDraft(_ url: URL) -> ComposeDraft {
    let c = URLComponents(url: url, resolvingAgainstBaseURL: false)
    let q = Dictionary((c?.queryItems ?? []).map { ($0.name.lowercased(), $0.value ?? "") }, uniquingKeysWith: { a, _ in a })
    return ComposeDraft(to: parseAddresses(c?.path ?? "").0, cc: parseAddresses(q["cc"] ?? "").0, subject: q["subject"] ?? "", body: q["body"] ?? "")
}
