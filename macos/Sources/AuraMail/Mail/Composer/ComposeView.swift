import SwiftUI
import UniformTypeIdentifiers

struct PendingFile: Identifiable {
    let id = UUID()
    var name: String
    var size: Int
    var ref: AttachmentRef?
    var error: String?
    /// Upload id for AI context (uploads only)
    var uploadId: String? { if case .upload(let id) = ref { return id }; return nil }
}

/// The composer: recipient tokens, rich text, signature, local + cloud attachments, encrypt/sign, undo send,
/// autosave to server drafts, and the AI panel (web ComposerWindow).
struct ComposeView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Environment(\.aura) private var theme
    let draft: ComposeDraft

    @State private var editor = EditorController()
    @State private var initialHTML: String?
    @State private var accountId: String?
    @State private var to: [Address] = []
    @State private var cc: [Address] = []
    @State private var bcc: [Address] = []
    @State private var showCc = false
    @State private var subject = ""
    @State private var files: [PendingFile] = []
    @State private var signatureId: String?     // nil = none
    @State private var encrypt = false
    @State private var sign = false
    @State private var sending = false
    @State private var importer = false
    @State private var cloudPicker = false
    @State private var linkPrompt = false
    @State private var linkURL = ""
    @State private var confirmClose = false
    @State private var aiOpen = false
    // Server draft autosave
    @State private var draftId: String?
    @State private var saveStatus: String?
    @State private var saveTask: Task<Void, Never>?
    @State private var dirty = false
    /// The last autosave did not reach the server, so closing must not be silent.
    @State private var saveFailed = false
    /// Edits only count once the initial content has been laid out (setup itself must not autosave).
    @State private var settled = false

    private var isReply: Bool { draft.mode == "reply" || draft.mode == "replyAll" }
    private var signatures: [Signature] { model.signatures.filter { $0.accountId == nil || $0.accountId == accountId } }

    /// The attachment shown beside the editor, if this reply was started from one.
    @State private var viewing: AttachmentTarget?

    var body: some View {
        HStack(spacing: 0) {
            // The file being answered, kept open beside the editor — the reason for reading it in the app at all.
            if let target = viewing {
                AttachmentPane(target: target, onClose: { viewing = nil })
                    .frame(width: 460)
                    .transition(.move(edge: .leading).combined(with: .opacity))
                Rectangle().fill(Color.hairline).frame(width: 1)
            }
            VStack(spacing: 0) {
                header
                Rectangle().fill(Color.hairline).frame(height: 1)
                fields.padding(.horizontal, 18)
                toolbar
                if !files.isEmpty { attachmentsBar }
                ZStack {
                    Color.white
                    if let initialHTML { RichEditor(controller: editor, initialHTML: initialHTML) } else { ProgressView() }
                }
                Rectangle().fill(Color.hairline).frame(height: 1)
                footer
            }
            if aiOpen {
                Rectangle().fill(Color.hairline).frame(width: 1)
                AIComposePanel(editor: editor, mode: draft.mode, relatedMessageId: draft.relatedMessageId, accountId: accountId, files: files,
                               autoInstruction: draft.aiInstruction, subject: $subject) { aiOpen = false }
                    .frame(width: 320)
                    .transition(.move(edge: .trailing).combined(with: .opacity))
            }
        }
        .frame(minWidth: (aiOpen ? 1020 : 700) + (viewing == nil ? 0 : 470),
               idealWidth: (aiOpen ? 1080 : 780) + (viewing == nil ? 0 : 470), minHeight: 600, idealHeight: 720)
        .background(theme.solid ? Color.solidPanel : Color.glassStrong)
        .animation(theme.spring, value: aiOpen)
        .animation(theme.spring, value: viewing)
        .fileImporter(isPresented: $importer, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
            if case .success(let urls) = result { urls.forEach(upload) }
        }
        .sheet(isPresented: $cloudPicker) { CloudPickerSheet { up in files.append(PendingFile(name: up.filename, size: up.size, ref: .upload(uploadId: up.id))); markDirty() } }
        .alert("Insert link", isPresented: $linkPrompt) {
            TextField("https://example.com", text: $linkURL)
            Button("Insert") { insertLink() }
            Button("Cancel", role: .cancel) {}
        } message: { Text("Select text first to turn it into a link, or insert the address itself.") }
        .confirmationDialog("Keep this draft?", isPresented: $confirmClose) {
            Button("Save draft") { Task { await saveDraft(); dismiss() } }
            Button("Discard", role: .destructive) { discard() }
            Button("Keep editing", role: .cancel) {}
        } message: { Text("Drafts are saved on your AuraMail server — never on this Mac.") }
        .onAppear(perform: setup)
        .onChange(of: to) { markDirty() }
        .onChange(of: cc) { markDirty() }
        .onChange(of: bcc) { markDirty() }
        .onChange(of: subject) { markDirty() }
        .onChange(of: accountId) { _, _ in applyDefaultSignatureIfNeeded() }
    }

    /* ───────── Chrome ───────── */

    private var header: some View {
        HStack(spacing: 10) {
            Text(["reply": "Reply", "replyAll": "Reply all", "forward": "Forward"][draft.mode] ?? (draft.replacesMessageId != nil || draft.draftId != nil ? "Draft" : "New email"))
                .auraFont(17, .semibold).foregroundStyle(.ink)
            if let saveStatus { Text(saveStatus).auraFont(12).foregroundStyle(.ink3).transition(.opacity) }
            Spacer()
            Button { aiOpen.toggle() } label: { Label("AI", systemImage: "sparkles") }
                .auraButton(aiOpen ? .primary : .secondary, .small).help("Draft, rewrite and check your writing")
            Button("Close") { close() }.auraButton(.ghost).keyboardShortcut(.cancelAction)
            AsyncButton(title: "Send", symbol: "paperplane.fill", kind: .primary, busy: sending) { await send() }
                .keyboardShortcut(.return, modifiers: .command)
        }
        .padding(.horizontal, 18).padding(.vertical, 12)
    }

    private var fields: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Text("From").auraFont(13).foregroundStyle(.ink2).frame(width: 58, alignment: .leading)
                MenuPicker(options: model.accounts.map { ($0.id, "\($0.title) <\($0.email)>") }, selection: accountId ?? "", width: nil) { accountId = $0 }
                    .frame(maxWidth: 420, alignment: .leading)
                Spacer()
            }
            .frame(minHeight: 40)
            Rectangle().fill(Color.hairline).frame(height: 1)
            RecipientField(label: "To", tokens: $to, trailing: showCc ? nil : AnyView(
                Button("Cc / Bcc") { showCc = true }.buttonStyle(.plain).auraFont(12.5, .medium).foregroundStyle(theme.accentText)))
            if showCc {
                RecipientField(label: "Cc", tokens: $cc)
                RecipientField(label: "Bcc", tokens: $bcc)
            }
            HStack(spacing: 10) {
                Text("Subject").auraFont(13).foregroundStyle(.ink2).frame(width: 58, alignment: .leading)
                TextField("", text: $subject).textFieldStyle(.plain).auraFont(13.5, .medium)
            }
            .frame(minHeight: 40)
        }
    }

    private var toolbar: some View {
        let s = editor.state
        return HStack(spacing: 2) {
            fmt("bold", "Bold (⌘B)", s.bold) { editor.exec("bold") }.keyboardShortcut("b", modifiers: .command)
            fmt("italic", "Italic (⌘I)", s.italic) { editor.exec("italic") }.keyboardShortcut("i", modifiers: .command)
            fmt("underline", "Underline (⌘U)", s.underline) { editor.exec("underline") }.keyboardShortcut("u", modifiers: .command)
            Divider().frame(height: 16).padding(.horizontal, 4)
            fmt("list.bullet", "Bulleted list", s.ul) { editor.exec("insertUnorderedList") }
            fmt("list.number", "Numbered list", s.ol) { editor.exec("insertOrderedList") }
            fmt("text.quote", "Quote", s.quote) { editor.exec("formatBlock", s.quote ? "p" : "blockquote") }
            Divider().frame(height: 16).padding(.horizontal, 4)
            fmt("link", "Insert link (⌘K)", s.link) { linkURL = ""; linkPrompt = true }.keyboardShortcut("k", modifiers: .command)
            fmt("textformat", "Clear formatting", false) { editor.clearFormatting() }
            Spacer()
        }
        .padding(.horizontal, 12).padding(.vertical, 4)
        .background(Color.wash)
        .overlay(alignment: .top) { Rectangle().fill(Color.hairline).frame(height: 1) }
        .overlay(alignment: .bottom) { Rectangle().fill(Color.hairline).frame(height: 1) }
    }

    private func fmt(_ symbol: String, _ help: String, _ on: Bool, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol).auraFont(13, .semibold)
                .foregroundStyle(on ? theme.accentText : Color.ink2)
                .frame(width: 30, height: 28)
                .background(on ? theme.accentSoft : .clear, in: RoundedRectangle(cornerRadius: 7))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain).help(help)
    }

    private var attachmentsBar: some View {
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
            .padding(.horizontal, 18).padding(.vertical, 8)
        }
    }

    private var footer: some View {
        HStack(spacing: 12) {
            Menu {
                Button { importer = true } label: { Label("From this Mac…", systemImage: "folder") }
                Button { cloudPicker = true } label: { Label("From cloud storage…", systemImage: "icloud") }.disabled(cloudProviders(model.integrations).isEmpty)
            } label: { Label("Attach", systemImage: "paperclip") }
                .menuStyle(.borderlessButton).fixedSize()
            Menu {
                Button { signatureId = nil; editor.setSignature(nil) } label: { if signatureId == nil { Label("No signature", systemImage: "checkmark") } else { Text("No signature") } }
                if !signatures.isEmpty { Divider() }
                ForEach(signatures) { s in
                    Button { signatureId = s.id; editor.setSignature(s.html) } label: { if signatureId == s.id { Label(s.name, systemImage: "checkmark") } else { Text(s.name) } }
                }
            } label: { Label(signatures.first { $0.id == signatureId }?.name ?? "No signature", systemImage: "signature") }
                .menuStyle(.borderlessButton).fixedSize()
            Toggle(isOn: $encrypt) { Label("Encrypt", systemImage: "lock.fill") }.toggleStyle(.button).help("Encrypt with OpenPGP (every recipient needs a public key)")
            Toggle(isOn: $sign) { Label("Sign", systemImage: "signature") }.toggleStyle(.button).help("Sign with your OpenPGP key")
            Spacer()
            if draftId != nil || draft.replacesMessageId != nil {
                Button { discard() } label: { Label("Discard", systemImage: "trash") }.buttonStyle(.plain).foregroundStyle(.danger).auraFont(12.5, .medium)
            }
            Text("⌘↩ to send").foregroundStyle(.ink3)
        }
        .auraFont(12.5).foregroundStyle(.ink2)
        .padding(.horizontal, 18).padding(.vertical, 8)
    }

    /* ───────── Setup ───────── */

    private func setup() {
        guard initialHTML == nil else { return }
        accountId = draft.accountId ?? model.settings.sending.defaultAccountId.flatMap { model.account($0)?.id } ?? model.accounts.first?.id
        viewing = draft.viewAttachment
        to = draft.to; cc = draft.cc; bcc = draft.bcc
        showCc = !draft.cc.isEmpty || !draft.bcc.isEmpty
        subject = draft.subject
        draftId = draft.draftId
        encrypt = draft.encrypt ?? model.settings.sending.encryptByDefault
        sign = draft.sign ?? false
        aiOpen = draft.aiInstruction != nil
        if let mid = draft.forwardFrom {
            files = draft.forwardAttachments.map { PendingFile(name: $0.filename, size: $0.size, ref: .forward(messageId: mid, attachmentId: $0.id)) }
        }
        files += draft.restoredAttachments.map { ref in
            if case .forward(let m, let a) = ref, let meta = draft.forwardAttachments.first(where: { $0.id == a }) { return PendingFile(name: meta.filename, size: meta.size, ref: .forward(messageId: m, attachmentId: a)) }
            return PendingFile(name: "Attachment", size: 0, ref: ref)
        }
        if let raw = draft.rawHtml {
            initialHTML = raw.isEmpty ? "<p><br></p>" : raw
            signatureId = nil
        } else {
            var html = draft.initialHtml ?? (draft.body.isEmpty ? "<p><br></p>" : draft.body.components(separatedBy: "\n").map { "<p>\(EmailHTML.escape($0).isEmpty ? "<br>" : EmailHTML.escape($0))</p>" }.joined())
            if let s = defaultSignature { signatureId = s.id; html += "<div class=\"am-signature\">\(s.html)</div>" }
            if let q = draft.quotedHtml { html += "<div class=\"am-quote\">\(q)</div>" }
            initialHTML = html
        }
        editor.onChange = { markDirty() }
        editor.focus()
        Task { try? await Task.sleep(for: .milliseconds(800)); settled = true }
    }

    private var defaultSignature: Signature? {
        let list = signatures
        let pick: (Signature) -> Bool = { isReply || draft.mode == "forward" ? $0.isDefaultReply : $0.isDefaultNew }
        return list.first { $0.accountId == accountId && pick($0) } ?? list.first { $0.accountId == nil && pick($0) }
    }

    /// Changing the From account swaps in that account's default signature (unless the user chose one).
    private func applyDefaultSignatureIfNeeded() {
        guard draft.rawHtml == nil, let current = signatureId, let s = model.signatures.first(where: { $0.id == current }), s.accountId != nil, s.accountId != accountId else { return }
        if let d = defaultSignature { signatureId = d.id; editor.setSignature(d.html) } else { signatureId = nil; editor.setSignature(nil) }
    }

    /* ───────── Attachments ───────── */

    private func upload(_ url: URL) {
        let f = PendingFile(name: url.lastPathComponent, size: 0)
        files.append(f)
        Task {
            let access = url.startAccessingSecurityScopedResource()
            defer { if access { url.stopAccessingSecurityScopedResource() } }
            do {
                let up = try await model.api.upload(fileURL: url)
                if let i = files.firstIndex(where: { $0.id == f.id }) { files[i].ref = .upload(uploadId: up.id); files[i].size = up.size }
                markDirty()
            } catch {
                if let i = files.firstIndex(where: { $0.id == f.id }) { files[i].error = error.localizedDescription }
            }
        }
    }

    private func remove(_ f: PendingFile) {
        files.removeAll { $0.id == f.id }
        if case .upload(let id) = f.ref { Task { await model.api.deleteUpload(id) } }
        markDirty()
    }

    private func insertLink() {
        var u = linkURL.trimmingCharacters(in: .whitespaces)
        guard !u.isEmpty else { return }
        if !u.lowercased().hasPrefix("http://") && !u.lowercased().hasPrefix("https://") && !u.lowercased().hasPrefix("mailto:") {
            u = u.contains("@") && !u.contains("/") ? "mailto:\(u)" : "https://\(u)"
        }
        editor.link(u)
    }

    /* ───────── Drafts ───────── */

    private func markDirty() {
        guard initialHTML != nil, settled else { return }
        dirty = true
        saveTask?.cancel()
        saveTask = Task {
            try? await Task.sleep(for: .seconds(2))
            if !Task.isCancelled && !sending { await saveDraft() }
        }
    }

    private func hasContent() async -> Bool {
        if !files.isEmpty { return true }
        let text = await editor.userText()
        if !text.isEmpty { return true }
        return draft.mode == "new" && (!to.isEmpty || !cc.isEmpty || !bcc.isEmpty || !subject.trimmingCharacters(in: .whitespaces).isEmpty)
    }

    private func buildRequest() async -> DraftRequest {
        let html = await editor.html(), text = await editor.text()
        return DraftRequest(accountId: accountId, to: to, cc: cc, bcc: bcc, subject: subject, html: html, text: text,
                     mode: draft.mode, relatedMessageId: draft.relatedMessageId, attachments: files.compactMap(\.ref), encrypt: encrypt, sign: sign)
    }

    /*
     * Autosave to the server's drafts (POST then PUT) — nothing is written on this Mac.
     *
     * `dirty` is cleared before the request so that edits made WHILE it is in flight are not lost, and put back
     * if the request fails. That restore is the whole of this window's safety: without it, a save that failed
     * left `dirty` false and `draftId` nil, and `close()` — which asks "Keep this draft?" only when one of
     * those is set — dismissed the window without a word. A reply you had spent ten minutes on disappeared
     * because the server hiccuped. Against a host that sleeps when idle and answers in half a second when
     * awake, that is not a rare case.
     */
    private func saveDraft() async {
        guard dirty else { return }
        guard await hasContent() else { return }
        dirty = false
        withAnimation { saveStatus = "Saving…" }
        do {
            let d = try await model.api.saveDraft(id: draftId, accountId: accountId, request: await buildRequest())
            draftId = d.id
            saveFailed = false
            withAnimation { saveStatus = "Draft saved" }
            if model.inDrafts { model.loadServerDrafts() }
        } catch {
            // It never reached the server, so this window is the only copy of it.
            dirty = true
            saveFailed = true
            withAnimation { saveStatus = "Couldn’t save draft — it is still only in this window" }
        }
    }

    private func close() {
        saveTask?.cancel()
        Task {
            let content = await hasContent()
            if content && (dirty || draftId != nil || saveFailed) { confirmClose = true }
            else { dismiss() }
        }
    }

    private func discard() {
        saveTask?.cancel()
        let id = draftId
        let uploads = files.compactMap(\.uploadId)
        Task {
            if let id { try? await model.api.deleteDraft(id); model.loadServerDrafts() }
            for u in uploads where !draft.restoredAttachments.contains(.upload(uploadId: u)) { await model.api.deleteUpload(u) }
        }
        dismiss()
    }

    /* ───────── Send ───────── */

    private func send() async {
        guard let acct = accountId else { return model.show("Link a mail account first (Settings → Linked accounts)") }
        if let bad = (to + cc + bcc).first(where: { !isValidEmail($0.address) }) { return model.show("Check this address: \(bad.address)") }
        if to.isEmpty && cc.isEmpty && bcc.isEmpty { return model.show("Add at least one recipient") }
        if files.contains(where: { $0.ref == nil && $0.error == nil }) { return model.show("Wait for attachments to finish uploading") }
        saveTask?.cancel()
        sending = true
        let html = await editor.html(), text = await editor.text()
        let req = SendRequest(accountId: acct, to: to, cc: cc, bcc: bcc, subject: subject, html: html, text: text,
                              mode: draft.mode, relatedMessageId: draft.relatedMessageId, attachments: files.compactMap(\.ref),
                              encrypt: encrypt, sign: sign, draftId: draftId, replacesMessageId: draft.replacesMessageId)
        do {
            try await model.send(req)
            model.loadServerDrafts()
        } catch {
            sending = false
            model.show(error.localizedDescription)
        }
    }
}

/* ───────── Cloud attachments ───────── */

func cloudProviders(_ s: IntegrationsState?) -> [(String, String)] {
    var out: [(String, String)] = []
    if s?.google.connected == true { out.append(("google_drive", "Google Drive")) }
    if s?.microsoft.connected == true { out.append(("onedrive", "OneDrive")) }
    if s?.dropbox.connected == true { out.append(("dropbox", "Dropbox")) }
    return out
}

/// Pick a file from Google Drive / OneDrive / Dropbox; the server copies it into an upload (POST /cloud/attach).
struct CloudPickerSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let attached: (UploadedFile) -> Void
    @State private var provider = ""
    @State private var query = ""
    @State private var files: [CloudFile] = []
    @State private var loading = false
    @State private var error: String?
    @State private var busy: String?

    var body: some View {
        let providers = cloudProviders(model.integrations)
        SheetScaffold(title: "Attach from cloud storage", subtitle: "The file is copied to your AuraMail server and attached — nothing is stored on this Mac.", width: 560, height: 560) {
            VStack(alignment: .leading, spacing: 12) {
                if providers.count > 1 {
                    Segmented(options: providers.map { SegOption(value: $0.0, label: $0.1) }, selection: provider, small: true) { provider = $0 }
                }
                SearchField(text: $query, prompt: "Search files") { Task { await load() } }
                if let error { Text(error).auraFont(12.5).foregroundStyle(.danger) }
                if loading { ProgressView().frame(maxWidth: .infinity).padding() }
                else if files.isEmpty { Text("No files found.").auraFont(12.5).foregroundStyle(.ink3).padding() }
                VStack(spacing: 1) {
                    ForEach(files) { f in
                        Button { Task { await attach(f) } } label: {
                            HStack(spacing: 10) {
                                Image(systemName: "doc.fill").foregroundStyle(.tint)
                                VStack(alignment: .leading, spacing: 1) {
                                    Text(f.name).auraFont(13, .medium).foregroundStyle(.ink).lineLimit(1)
                                    Text("\(fileSize(f.size)) · \(shortDate(f.modifiedAt))").auraFont(11.5).foregroundStyle(.ink3)
                                }
                                Spacer()
                                if busy == f.id { ProgressView().controlSize(.small) }
                            }
                            .padding(8).contentShape(Rectangle())
                        }
                        .buttonStyle(HoverRowStyle(radius: 8))
                    }
                }
            }
        } footer: {
            Spacer()
            Button("Cancel") { dismiss() }.auraButton(.ghost).keyboardShortcut(.cancelAction)
        }
        .task { provider = providers.first?.0 ?? ""; await load() }
        .onChange(of: provider) { Task { await load() } }
        .onChange(of: query) { Task { try? await Task.sleep(for: .milliseconds(300)); await load() } }
    }

    private func load() async {
        guard !provider.isEmpty else { return }
        loading = true; error = nil
        defer { loading = false }
        do { files = try await model.api.cloudFiles(provider: provider, query: query) } catch { self.error = error.localizedDescription; files = [] }
    }

    private func attach(_ f: CloudFile) async {
        busy = f.id
        defer { busy = nil }
        do { attached(try await model.api.attachFromCloud(provider: f.provider, fileId: f.id)); dismiss() } catch { self.error = error.localizedDescription }
    }
}
