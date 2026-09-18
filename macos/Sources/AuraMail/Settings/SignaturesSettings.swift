import SwiftUI

struct SignaturesSettings: View {
    @Environment(AppModel.self) private var model
    @State private var editing: SignatureSeed?
    @State private var confirm: ConfirmRequest?

    struct SignatureSeed: Identifiable {
        let id = UUID()
        var signature: Signature?
        var accountId: String?
    }

    var body: some View {
        let list = model.signatures
        SectionPage(section: .signatures) {
            if !list.isEmpty {
                Button { editing = SignatureSeed(accountId: nil) } label: { Label("New signature", systemImage: "plus") }.auraButton(.primary)
            }
        } content: {
            if list.isEmpty {
                SettingsCard {
                    EmptyState(symbol: "signature", title: "No signatures yet",
                               message: "Create one for all accounts, or a different signature for each account. You can paste HTML from any signature generator.") {
                        Button { editing = SignatureSeed(accountId: nil) } label: { Label("Create signature", systemImage: "plus") }.auraButton(.primary)
                    }
                }
            } else {
                let orphans = list.filter { s in s.accountId != nil && !model.accounts.contains { $0.id == s.accountId } }
                group(account: nil, items: list.filter { $0.accountId == nil } + orphans)
                ForEach(model.accounts) { a in group(account: a, items: list.filter { $0.accountId == a.id }) }
            }
        }
        .sheet(item: $editing) { SignatureEditor(seed: $0) }
        .debugHook(model) { a in if a == "new-signature" { editing = SignatureSeed(accountId: nil) } else if a == "dismiss" { editing = nil } }
        .confirmation($confirm)
        .task { model.reloadSignatures() }
    }

    private func group(account: Account?, items: [Signature]) -> some View {
        SettingsGroup {
            HStack(spacing: 8) {
                if let account { Circle().fill(Color(hex: account.color)).frame(width: 9, height: 9) } else { Image(systemName: "globe").auraFont(12).foregroundStyle(.ink2) }
                Text(account?.title ?? "All accounts").auraFont(13, .semibold).foregroundStyle(.ink)
                if let account, !account.displayName.isEmpty { Text(account.email).auraFont(12.5).foregroundStyle(.ink3) }
                Spacer()
                Button { editing = SignatureSeed(accountId: account?.id) } label: { Label("Add", systemImage: "plus") }.auraButton(.ghost, .small)
            }
            .padding(.horizontal, 4)
        } content: {
            SettingsCard {
                if items.isEmpty {
                    Text(account == nil ? "No shared signatures — each account uses its own." : "Uses the “All accounts” signatures.")
                        .auraFont(12.5).foregroundStyle(.ink3).padding(16)
                } else {
                    ForEach(items) { s in row(s) }
                }
            }
        }
    }

    private func row(_ s: Signature) -> some View {
        HoverRow { hover in
            HStack(spacing: 12) {
                Button { editing = SignatureSeed(signature: s) } label: {
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 7) {
                            Text(s.name).auraFont(13.5, .medium).foregroundStyle(.ink)
                            if s.isDefaultNew { Pill(text: "Default · new", tone: .accent) }
                            if s.isDefaultReply { Pill(text: "Default · replies", tone: .accent) }
                        }
                        let text = plainText(s.html)
                        Text(text.isEmpty ? "Image or empty signature" : text).auraFont(12.5).foregroundStyle(.ink2).lineLimit(1)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                if hover {
                    IconButton(symbol: "pencil", help: "Edit \(s.name)") { editing = SignatureSeed(signature: s) }
                    IconButton(symbol: "trash", help: "Delete \(s.name)") { askDelete(s) }
                }
            }
            .padding(.horizontal, 16).padding(.vertical, 12)
        }
    }

    private func askDelete(_ s: Signature) {
        confirm = ConfirmRequest(title: "Delete “\(s.name)”?", message: "Messages you already sent keep their signature.", confirmLabel: "Delete", destructive: true) {
            Task {
                do { try await model.api.deleteSignature(s.id); model.signatures.removeAll { $0.id == s.id }; model.notify("Signature deleted") }
                catch { model.notify("Couldn’t delete the signature", error) }
            }
        }
    }
}

/// Row wrapper that tracks hover so actions can appear on hover.
struct HoverRow<Content: View>: View {
    @ViewBuilder var content: (Bool) -> Content
    @State private var hover = false
    var body: some View {
        content(hover)
            .background(hover ? Color.washHover.opacity(0.6) : .clear)
            .onHover { hover = $0 }
    }
}

func plainText(_ html: String) -> String {
    var s = html.replacingOccurrences(of: "<(style|script)[^>]*>[\\s\\S]*?</\\1>", with: " ", options: [.regularExpression, .caseInsensitive])
    s = s.replacingOccurrences(of: "<br\\s*/?>|</(p|div|tr|li)>", with: " ", options: [.regularExpression, .caseInsensitive])
    s = s.replacingOccurrences(of: "<[^>]+>", with: "", options: .regularExpression)
    s = s.replacingOccurrences(of: "&nbsp;", with: " ").replacingOccurrences(of: "&amp;", with: "&").replacingOccurrences(of: "&lt;", with: "<").replacingOccurrences(of: "&gt;", with: ">")
    return s.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression).trimmingCharacters(in: .whitespaces)
}

/* ───────── Editor ───────── */

private let starterSignature = """
<table cellpadding="0" cellspacing="0" style="font-family:-apple-system,Segoe UI,Arial,sans-serif;font-size:14px;color:#111318">
  <tr>
    <td style="padding-right:14px;border-right:2px solid #0a6cff">
      <strong style="font-size:15px">Your Name</strong><br>
      <span style="color:#4b5160">Role · Company</span>
    </td>
    <td style="padding-left:14px;color:#4b5160">
      <a href="mailto:you@example.com" style="color:#0a6cff;text-decoration:none">you@example.com</a><br>
      +1 555 010 0000
    </td>
  </tr>
</table>
"""

struct SignatureEditor: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let seed: SignaturesSettings.SignatureSeed

    @State private var name = ""
    @State private var accountId: String?
    @State private var html = ""
    @State private var isDefaultNew = false
    @State private var isDefaultReply = false
    @State private var initial = ""
    @State private var saving = false
    @State private var error: String?
    @State private var previewHeight: CGFloat = 140
    @State private var confirm: ConfirmRequest?

    private var snapshot: String { [name, accountId ?? "", html, "\(isDefaultNew)", "\(isDefaultReply)"].joined(separator: "\u{1}") }

    var body: some View {
        let existing = seed.signature
        let scope = accountId.flatMap { model.account($0)?.email } ?? "all accounts"
        SheetScaffold(title: existing == nil ? "New signature" : "Edit signature",
                      subtitle: "Paste or write HTML — the preview shows exactly what recipients will see.", width: 900, height: 700) {
            VStack(alignment: .leading, spacing: 18) {
                HStack(alignment: .top, spacing: 14) {
                    FormField(label: "Name") { AuraField(placeholder: "e.g. Work — full", text: $name) }
                    FormField(label: "Use with") {
                        MenuPicker(options: [("", "All accounts")] + model.accounts.map { ($0.id, $0.label) }, selection: accountId ?? "", width: nil) { accountId = $0.isEmpty ? nil : $0 }
                    }
                    .frame(width: 290)
                }
                HStack(spacing: 22) {
                    Toggle(isOn: $isDefaultNew) { Text("Default for new messages ") + Text("(\(scope))").foregroundStyle(Color.ink3) }
                    Toggle(isOn: $isDefaultReply) { Text("Default for replies & forwards ") + Text("(\(scope))").foregroundStyle(Color.ink3) }
                }
                .toggleStyle(.checkbox).auraFont(12.5)

                HStack(alignment: .top, spacing: 18) {
                    VStack(alignment: .leading, spacing: 8) {
                        HStack {
                            Label("HTML code", systemImage: "chevron.left.forwardslash.chevron.right").auraFont(12.5, .semibold).foregroundStyle(.ink2)
                            Spacer()
                            if html.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                                Button("Start from a template") { html = starterSignature }.auraButton(.ghost, .small)
                            }
                        }
                        TextEditor(text: $html)
                            .font(.system(size: 12, design: .monospaced))
                            .scrollContentBackground(.hidden)
                            .padding(8)
                            .frame(minHeight: 320)
                            .background(Color.inputFill, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Color.inputBorder))
                            .overlay(alignment: .topLeading) {
                                if html.isEmpty {
                                    Text("<p>Best,<br><strong>Your name</strong></p>").font(.system(size: 12, design: .monospaced)).foregroundStyle(.ink3)
                                        .padding(.horizontal, 13).padding(.vertical, 8).allowsHitTesting(false)
                                }
                            }
                    }
                    .frame(maxWidth: .infinity)
                    VStack(alignment: .leading, spacing: 8) {
                        Label("Preview", systemImage: "eye").auraFont(12.5, .semibold).foregroundStyle(.ink2).frame(height: 26)
                        VStack(spacing: 0) {
                            (Text("Hi Sam,").foregroundStyle(Color(hex: "111318")) + Text(" thanks for the update — talk soon.").foregroundStyle(Color(hex: "4b5160")))
                                .font(.system(size: 12)).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 18).padding(.vertical, 10)
                            Rectangle().fill(Color(hex: "e6e8ee")).frame(height: 1)
                            if html.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                                Text("Your signature will appear here.").font(.system(size: 12.5)).foregroundStyle(Color(hex: "4b5160"))
                                    .frame(maxWidth: .infinity, minHeight: 140)
                            } else {
                                EmailWebView(api: model.api, html: html, allowRemote: false, height: $previewHeight)
                                    .frame(height: min(max(previewHeight, 80), 420))
                            }
                        }
                        .background(Color.white, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Color.hairline))
                        .shadow(color: .black.opacity(0.1), radius: 14, y: 8)
                        Text("Remote images are not loaded in the preview.").auraFont(11.5).foregroundStyle(.ink3)
                    }
                    .frame(maxWidth: .infinity)
                }
            }
        } footer: {
            if existing != nil {
                Button { askDelete() } label: { Label("Delete", systemImage: "trash") }.auraButton(.dangerGhost)
            }
            Spacer()
            if let error { Text(error).auraFont(12.5, .medium).foregroundStyle(.danger) }
            Button("Cancel") { requestClose() }.auraButton(.ghost).keyboardShortcut(.cancelAction)
            AsyncButton(title: existing == nil ? "Create signature" : "Save signature", kind: .primary, busy: saving) { await save() }
        }
        .confirmation($confirm)
        .onAppear {
            let s = seed.signature
            name = s?.name ?? ""
            accountId = s != nil ? s?.accountId : seed.accountId
            html = s?.html ?? ""
            isDefaultNew = s?.isDefaultNew ?? false
            isDefaultReply = s?.isDefaultReply ?? false
            initial = snapshot
        }
    }

    private func save() async {
        if name.trimmingCharacters(in: .whitespaces).isEmpty { error = "Give this signature a name"; return }
        if html.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { error = "The signature is empty"; return }
        saving = true; error = nil
        defer { saving = false }
        let body: [String: Any] = ["name": name.trimmingCharacters(in: .whitespaces), "accountId": accountId.map { $0 as Any } ?? NSNull(),
                                   "html": html, "isDefaultNew": isDefaultNew, "isDefaultReply": isDefaultReply]
        do {
            if let s = seed.signature { _ = try await model.api.updateSignature(s.id, body) } else { _ = try await model.api.createSignature(body) }
            model.signatures = try await model.api.signatures()
            model.notify(seed.signature == nil ? "Signature created" : "Signature saved")
            dismiss()
        } catch { self.error = error.localizedDescription }
    }

    private func requestClose() {
        guard snapshot != initial, !saving else { dismiss(); return }
        confirm = ConfirmRequest(title: "Discard changes?", message: "Your edits to this signature haven’t been saved.", confirmLabel: "Discard", destructive: true) { dismiss() }
    }

    private func askDelete() {
        guard let s = seed.signature else { return }
        confirm = ConfirmRequest(title: "Delete “\(s.name)”?", confirmLabel: "Delete signature", destructive: true) {
            Task {
                do {
                    try await model.api.deleteSignature(s.id)
                    model.signatures.removeAll { $0.id == s.id }
                    model.notify("Signature deleted")
                    dismiss()
                } catch { model.notify("Couldn’t delete the signature", error) }
            }
        }
    }
}
