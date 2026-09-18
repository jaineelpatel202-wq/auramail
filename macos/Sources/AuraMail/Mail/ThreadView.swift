import SwiftUI
import QuickLook

struct ThreadView: View {
    @Environment(AppModel.self) private var model
    let threadId: String
    @State private var detail: ThreadDetail?
    @State private var error: String?
    @State private var expanded: [String: Bool] = [:]
    @State private var movePicker = false

    var body: some View {
        Group {
            if let d = detail {
                ScrollView {
                    VStack(alignment: .leading, spacing: 12) {
                        Text(d.subject.isEmpty ? "(no subject)" : d.subject)
                            .font(.system(size: 22, weight: .semibold)).textSelection(.enabled)
                        let labels = Array(Set(d.messages.flatMap { $0.labelIds ?? [] })).compactMap { model.label($0) }
                        if !labels.isEmpty { HStack { ForEach(labels) { LabelChip(name: $0.name, color: $0.color) } } }
                        ForEach(Array(d.messages.enumerated()), id: \.element.id) { i, m in
                            let open = expanded[m.id] ?? (i == d.messages.count - 1 || (!m.seen && i >= d.messages.count - 3))
                            MessageCard(m: m, open: open) { expanded[m.id] = !open }
                        }
                        HStack {
                            if let last = d.messages.last {
                                Button { model.compose = replyDraft(model, last, "reply") } label: { Label("Reply", systemImage: "arrowshape.turn.up.left") }
                                Button { model.compose = replyDraft(model, last, "replyAll") } label: { Label("Reply all", systemImage: "arrowshape.turn.up.left.2") }
                                Button { model.compose = replyDraft(model, last, "forward") } label: { Label("Forward", systemImage: "arrowshape.turn.up.right") }
                            }
                        }
                        .controlSize(.large).padding(.top, 4)
                    }
                    .padding(24)
                    .frame(maxWidth: 900, alignment: .leading)
                    .frame(maxWidth: .infinity)
                }
            } else if let error {
                ContentUnavailableView { Label("Couldn't open this conversation", systemImage: "exclamationmark.triangle") } description: { Text(error) } actions: {
                    Button("Try again") { Task { await load() } }
                }
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .background(Color(nsColor: .windowBackgroundColor))
        .task(id: model.threadReload) { await load() }
        .toolbar { toolbar }
        .sheet(isPresented: $movePicker) { MovePicker(accountId: detail?.messages.last?.accountId) { id in model.act([threadId], "move", folderId: id) } }
    }

    @ToolbarContentBuilder private var toolbar: some ToolbarContent {
        let flagged = detail?.messages.contains { $0.flagged } == true
        ToolbarItemGroup {
            if let last = detail?.messages.last {
                Button { model.compose = replyDraft(model, last, "reply") } label: { Label("Reply", systemImage: "arrowshape.turn.up.left") }
                    .keyboardShortcut("r", modifiers: [.command, .shift]).help("Reply")
            }
            Button { model.act([threadId], "archive") } label: { Label("Archive", systemImage: "archivebox") }.help("Archive")
            Button { model.act([threadId], "trash") } label: { Label("Trash", systemImage: "trash") }.help("Move to Trash")
            Button { model.act([threadId], flagged ? "unflag" : "flag") } label: { Label("Flag", systemImage: flagged ? "star.fill" : "star") }.help(flagged ? "Unflag" : "Flag")
            Menu {
                Button("Mark as unread") { model.act([threadId], "unread"); model.selectedThread = nil }
                Button("Move to…") { movePicker = true }
                if !model.labels.isEmpty {
                    Menu("Labels") {
                        let applied = Set(detail?.messages.flatMap { $0.labelIds ?? [] } ?? [])
                        ForEach(model.labels) { l in
                            Button { model.act([threadId], applied.contains(l.id) ? "unlabel" : "label", labelId: l.id) } label: {
                                if applied.contains(l.id) { Label(l.name, systemImage: "checkmark") } else { Text(l.name) }
                            }
                        }
                    }
                }
                let isJunk = model.folder(detail?.messages.last?.folderId)?.specialUse == "junk"
                Button(isJunk ? "Not junk" : "Report junk") { model.act([threadId], isJunk ? "not_spam" : "spam") }
            } label: { Label("More", systemImage: "ellipsis.circle") }
        }
    }

    private func load() async {
        error = nil
        do {
            let d = try await model.api.thread(threadId)
            detail = d
            if model.settings.reading.markAsReadOnOpen, d.messages.contains(where: { !$0.seen }) {
                try? await Task.sleep(for: .seconds(model.settings.reading.markAsReadDelaySeconds ?? 0))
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
    let m: MessageDetail
    let open: Bool
    let toggle: () -> Void
    @State private var allowRemote = false
    @State private var height: CGFloat = 80
    @State private var showDetails = false
    @State private var previewURL: URL?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 12) {
                Avatar(address: m.from, size: 36)
                VStack(alignment: .leading, spacing: 2) {
                    HStack {
                        Text(m.from.display + (m.isOutgoing ? " (you)" : "")).font(.body.weight(m.seen ? .semibold : .bold))
                            .lineLimit(1).layoutPriority(1)
                        if open { Text("<\(m.from.address)>").font(.callout).foregroundStyle(.secondary).lineLimit(1).truncationMode(.middle) }
                        Spacer(minLength: 8)
                        Text(shortDate(m.date)).font(.callout).foregroundStyle(.secondary).lineLimit(1).fixedSize()
                            .help(longDate(m.date))
                    }
                    if open {
                        Text("to " + (m.to + m.cc).map { model.ownAddresses.contains($0.address.lowercased()) ? "me" : $0.display }.joined(separator: ", "))
                            .font(.callout).foregroundStyle(.secondary).lineLimit(showDetails ? nil : 1)
                            .onTapGesture { showDetails.toggle() }
                    } else {
                        Text(m.snippet).font(.callout).foregroundStyle(.secondary).lineLimit(1)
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
                        .font(.callout).foregroundStyle(Color.accentColor).padding(.horizontal, 14).padding(.bottom, 6)
                }
                let prepared = EmailHTML.prepare(m)
                if prepared.hasRemote && !allowRemote && model.settings.reading.blockRemoteImages {
                    HStack {
                        Image(systemName: "photo.badge.exclamationmark")
                        Text("Remote images are blocked to protect your privacy.")
                        Spacer()
                        Button("Load images") { allowRemote = true }.buttonStyle(.link)
                    }
                    .font(.callout).padding(10).background(.quaternary.opacity(0.6), in: RoundedRectangle(cornerRadius: 10))
                    .padding(.horizontal, 14).padding(.bottom, 8)
                }
                EmailWebView(api: model.api, html: prepared.html, allowRemote: allowRemote || !model.settings.reading.blockRemoteImages,
                             onMailto: { model.compose = mailtoDraft($0) }, height: $height)
                    .frame(height: height)
                    .background(Color.white)
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                    .padding(.horizontal, 10)
                let files = m.attachments.filter { a in
                    !(a.inline && (a.contentId.map { (m.html ?? "").localizedCaseInsensitiveContains($0.trimmingCharacters(in: CharacterSet(charactersIn: "<>"))) } ?? false))
                }
                if !files.isEmpty {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack {
                            ForEach(files) { a in AttachmentChip(messageId: m.id, a: a, previewURL: $previewURL) }
                        }.padding(12)
                    }
                }
                Spacer().frame(height: 10)
            }
        }
        .background(Color(nsColor: .controlBackgroundColor), in: RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(.separator.opacity(0.6)))
        .quickLookPreview($previewURL)
    }

    private var details: some View {
        Grid(alignment: .leading, horizontalSpacing: 10, verticalSpacing: 3) {
            row("From", [m.from]); row("To", m.to); row("Cc", m.cc); row("Bcc", m.bcc); row("Reply-To", m.replyTo)
        }.font(.callout).textSelection(.enabled)
    }

    @ViewBuilder private func row(_ label: String, _ list: [Address]) -> some View {
        if !list.isEmpty {
            GridRow { Text(label).foregroundStyle(.secondary); Text(list.map(\.full).joined(separator: ", ")) }
        }
    }
}

/// Attachments open in Quick Look from a temporary file that is deleted when the preview closes or the app quits.
struct AttachmentChip: View {
    @Environment(AppModel.self) private var model
    let messageId: String
    let a: AttachmentMeta
    @Binding var previewURL: URL?
    @State private var busy = false

    var body: some View {
        Button { open() } label: {
            HStack(spacing: 6) {
                if busy { ProgressView().controlSize(.small) } else { Image(systemName: "paperclip") }
                Text(a.filename).lineLimit(1)
                Text(fileSize(a.size)).foregroundStyle(.secondary)
            }
            .padding(.horizontal, 10).padding(.vertical, 6)
            .background(.quaternary.opacity(0.7), in: Capsule())
        }
        .buttonStyle(.plain)
        .contextMenu { Button("Save As…") { save() } }
        .onChange(of: previewURL) { old, new in if let old, new == nil { try? FileManager.default.removeItem(at: old) } }
    }

    private func download() async throws -> URL {
        let (data, _) = try await model.api.bytes(model.api.attachmentURL(messageId, a.id, disposition: "attachment"))
        let dir = TempFiles.dir
        let safe = a.filename.replacingOccurrences(of: "/", with: "_")
        let url = dir.appendingPathComponent(safe.isEmpty ? "attachment" : safe)
        try data.write(to: url, options: .atomic)
        return url
    }

    private func open() {
        busy = true
        Task {
            defer { busy = false }
            do { previewURL = try await download() } catch { model.show(error.localizedDescription) }
        }
    }

    private func save() {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = a.filename
        guard panel.runModal() == .OK, let dest = panel.url else { return }
        Task {
            do {
                let (data, _) = try await model.api.bytes(model.api.attachmentURL(messageId, a.id, disposition: "attachment"))
                try data.write(to: dest)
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
            Text("Move to").font(.headline)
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
