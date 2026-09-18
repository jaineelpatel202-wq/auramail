import SwiftUI
import UniformTypeIdentifiers

private struct PendingFile: Identifiable {
    let id = UUID()
    var name: String
    var size: Int
    var ref: AttachmentRef?
    var error: String?
}

struct ComposeView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var theme
    @Environment(\.dismiss) private var dismiss
    let draft: ComposeDraft

    @State private var accountId: String?
    @State private var to = ""
    @State private var cc = ""
    @State private var bcc = ""
    @State private var showCc = false
    @State private var subject = ""
    @State private var bodyText = ""
    @State private var includeQuote = true
    @State private var useSignature = true
    @State private var files: [PendingFile] = []
    @State private var sending = false
    @State private var importer = false
    @State private var confirmDiscard = false
    @State private var quoteHeight: CGFloat = 60

    private var isReply: Bool { draft.mode == "reply" || draft.mode == "replyAll" }
    private var signature: Signature? {
        model.signatures.filter { $0.accountId == nil || $0.accountId == accountId }.first { isReply ? $0.isDefaultReply : $0.isDefaultNew }
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Text(["reply": "Reply", "replyAll": "Reply all", "forward": "Forward"][draft.mode] ?? "New email").auraFont(17, .semibold).foregroundStyle(.ink)
                Spacer()
                IconButton(symbol: "paperclip", help: "Attach files") { importer = true }
                Button("Cancel") { close() }.auraButton(.ghost).keyboardShortcut(.cancelAction)
                AsyncButton(title: "Send", symbol: "paperplane.fill", kind: .primary, busy: sending) { send() }
                    .keyboardShortcut(.return, modifiers: .command)
            }
            .padding(.horizontal, 18).padding(.vertical, 14)
            Rectangle().fill(Color.hairline).frame(height: 1)
            VStack(spacing: 0) {
                field("From") {
                    MenuPicker(options: model.accounts.map { ($0.id, "\($0.title) <\($0.email)>") }, selection: accountId ?? "", width: nil) { accountId = $0 }
                        .frame(maxWidth: 420, alignment: .leading)
                    Spacer()
                }
                field("To") {
                    TextField("Recipients", text: $to).textFieldStyle(.plain).auraFont(13.5)
                    if !showCc { Button("Cc / Bcc") { showCc = true }.buttonStyle(.plain).auraFont(12.5, .medium).foregroundStyle(theme.accentText) }
                }
                if showCc {
                    field("Cc") { TextField("", text: $cc).textFieldStyle(.plain).auraFont(13.5) }
                    field("Bcc") { TextField("", text: $bcc).textFieldStyle(.plain).auraFont(13.5) }
                }
                field("Subject", last: true) { TextField("", text: $subject).textFieldStyle(.plain).auraFont(13.5, .medium) }
            }
            .padding(.horizontal, 18)
            if !files.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(files) { f in
                            HStack(spacing: 6) {
                                if f.ref == nil && f.error == nil { ProgressView().controlSize(.mini) } else { Image(systemName: f.error == nil ? "doc.fill" : "exclamationmark.triangle.fill") }
                                Text(f.error.map { "\(f.name) — \($0)" } ?? f.name).lineLimit(1).foregroundStyle(f.error == nil ? Color.ink : Color.danger)
                                if f.size > 0 { Text(fileSize(f.size)).foregroundStyle(.ink3) }
                                Button { remove(f) } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(.ink3) }.buttonStyle(.plain)
                            }
                            .auraFont(12.5)
                            .padding(.horizontal, 10).frame(height: 28).background(Color.washActive, in: Capsule())
                        }
                    }
                    .padding(.horizontal, 18).padding(.vertical, 10)
                }
                Rectangle().fill(Color.hairline).frame(height: 1)
            }
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    TextEditor(text: $bodyText)
                        .font(.system(size: 14 * theme.fontScale))
                        .foregroundStyle(Color(hex: "111318"))
                        .scrollContentBackground(.hidden)
                        .frame(minHeight: 260)
                        .overlay(alignment: .topLeading) {
                            if bodyText.isEmpty { Text("Write your email").font(.system(size: 14 * theme.fontScale)).foregroundStyle(Color(hex: "6b7280")).padding(.leading, 5).allowsHitTesting(false) }
                        }
                    if let s = signature, draft.rawHtml == nil, useSignature {
                        VStack(alignment: .leading, spacing: 4) {
                            Text("— \(s.name)").font(.system(size: 11.5, weight: .medium)).foregroundStyle(Color(hex: "4b5160"))
                            Text(plainText(s.html)).font(.system(size: 12.5)).foregroundStyle(Color(hex: "4b5160")).lineLimit(3)
                        }
                    }
                    if let preview = draft.rawHtml ?? (includeQuote ? draft.quotedHtml : nil) {
                        EmailWebView(api: model.api, html: preview, allowRemote: false, height: $quoteHeight)
                            .frame(height: min(quoteHeight, 600)).clipShape(RoundedRectangle(cornerRadius: 10))
                            .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Color(hex: "e2e5eb")))
                    }
                }
                .padding(18)
            }
            .background(Color.white)
            Rectangle().fill(Color.hairline).frame(height: 1)
            HStack(spacing: 16) {
                if let s = signature, draft.rawHtml == nil { Toggle("Signature: \(s.name)", isOn: $useSignature).toggleStyle(.checkbox) }
                if draft.quotedHtml != nil, draft.rawHtml == nil {
                    Toggle(draft.mode == "forward" ? "Include forwarded message" : "Include original message", isOn: $includeQuote).toggleStyle(.checkbox)
                }
                Spacer()
                Text("⌘↩ to send").foregroundStyle(.ink3)
            }
            .auraFont(12.5).foregroundStyle(.ink2)
            .padding(.horizontal, 18).padding(.vertical, 10)
        }
        .background(Color.glassStrong)
        .frame(minWidth: 680, idealWidth: 760, minHeight: 560, idealHeight: 680)
        .fileImporter(isPresented: $importer, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
            if case .success(let urls) = result { urls.forEach(upload) }
        }
        .confirmationDialog("Discard this email?", isPresented: $confirmDiscard) {
            Button("Discard", role: .destructive) { dismiss() }
            Button("Keep editing", role: .cancel) {}
        } message: { Text("Drafts aren't saved on this Mac.") }
        .onAppear(perform: setup)
    }

    private func field<C: View>(_ label: String, last: Bool = false, @ViewBuilder content: () -> C) -> some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Text(label).auraFont(13).foregroundStyle(.ink2).frame(width: 58, alignment: .leading)
                content()
            }
            .frame(minHeight: 40)
            if !last { Rectangle().fill(Color.hairline).frame(height: 1) }
        }
    }

    private func setup() {
        let fmt: ([Address]) -> String = { $0.map(\.full).joined(separator: ", ") }
        accountId = draft.accountId ?? model.settings.sending.defaultAccountId.flatMap { model.account($0)?.id } ?? model.accounts.first?.id
        to = fmt(draft.to); cc = fmt(draft.cc); bcc = fmt(draft.bcc)
        showCc = !draft.cc.isEmpty || !draft.bcc.isEmpty
        subject = draft.subject
        bodyText = draft.body
        useSignature = draft.rawHtml == nil
        if let mid = draft.forwardFrom {
            files = draft.forwardAttachments.map { PendingFile(name: $0.filename, size: $0.size, ref: .forward(messageId: mid, attachmentId: $0.id)) }
        }
    }

    private var dirty: Bool { !bodyText.isEmpty || subject != draft.subject || files.contains { if case .upload = $0.ref { return true }; return false } }

    private func close() { if dirty && !sending { confirmDiscard = true } else { dismiss() } }

    private func upload(_ url: URL) {
        let f = PendingFile(name: url.lastPathComponent, size: 0)
        files.append(f)
        Task {
            let access = url.startAccessingSecurityScopedResource()
            defer { if access { url.stopAccessingSecurityScopedResource() } }
            do {
                let up = try await model.api.upload(fileURL: url)
                if let i = files.firstIndex(where: { $0.id == f.id }) { files[i].ref = .upload(uploadId: up.id); files[i].size = up.size }
            } catch {
                if let i = files.firstIndex(where: { $0.id == f.id }) { files[i].error = error.localizedDescription }
            }
        }
    }

    private func remove(_ f: PendingFile) {
        files.removeAll { $0.id == f.id }
        if case .upload(let id) = f.ref { Task { await model.api.deleteUpload(id) } }
    }

    private func textToHtml(_ s: String) -> String {
        s.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "" : "<div>" + s.components(separatedBy: "\n").map(EmailHTML.escape).joined(separator: "<br>") + "</div>"
    }

    private func send() {
        guard let acct = accountId else { return model.show("Link a mail account first (Settings → Linked accounts)") }
        let (t, b1) = parseAddresses(to), (c, b2) = parseAddresses(cc), (bc, b3) = parseAddresses(bcc)
        if let bad = (b1 + b2 + b3).first { return model.show("Check this address: \(bad)") }
        if t.isEmpty && c.isEmpty && bc.isEmpty { return model.show("Add at least one recipient") }
        if files.contains(where: { $0.ref == nil && $0.error == nil }) { return model.show("Wait for attachments to finish uploading") }
        var html: String
        if let raw = draft.rawHtml {
            html = bodyText.isEmpty ? raw : textToHtml(bodyText) + raw
        } else {
            html = textToHtml(bodyText)
            if useSignature, let s = signature { html += "<br><div class=\"am-signature\">\(s.html)</div>" }
            if includeQuote, let q = draft.quotedHtml { html += "<br>" + q }
        }
        let req = SendRequest(accountId: acct, to: t, cc: c, bcc: bc, subject: subject, html: html, text: bodyText,
                              mode: draft.mode, relatedMessageId: draft.relatedMessageId, attachments: files.compactMap(\.ref))
        sending = true
        Task {
            do { try await model.send(req) } catch {
                sending = false
                model.show(error.localizedDescription)
            }
        }
    }
}
