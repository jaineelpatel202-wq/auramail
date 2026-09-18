import SwiftUI
import UniformTypeIdentifiers

func formatFingerprint(_ fp: String) -> String {
    let clean = fp.uppercased().filter { $0.isHexDigit }
    let groups = stride(from: 0, to: clean.count, by: 4).map { i -> String in
        let s = clean.index(clean.startIndex, offsetBy: i)
        return String(clean[s..<clean.index(s, offsetBy: min(4, clean.count - i))])
    }
    return groups.count > 5 ? groups.prefix(5).joined(separator: " ") + "  " + groups.dropFirst(5).joined(separator: " ") : groups.joined(separator: " ")
}

struct SecuritySettings: View {
    @Environment(AppModel.self) private var model
    @State private var keys: [PgpKey]?
    @State private var loadError: String?
    @State private var generate = false
    @State private var importing = false

    var body: some View {
        let own = (keys ?? []).filter { $0.kind == "own" }
        let contacts = (keys ?? []).filter { $0.kind == "contact" }
        SectionPage(section: .security) {
            HStack(alignment: .top, spacing: 12) {
                explainer("externaldrive.fill.badge.checkmark", "Encrypted at rest", .success,
                          "Every message, attachment, contact and setting is stored encrypted with **AES-256-GCM** using a key unique to your user. Search uses a private blind index.")
                explainer("lock.fill", "End-to-end with OpenPGP", .accent,
                          "Encrypt mail so only recipients holding the private key can read it, sign outgoing messages, and automatically decrypt and verify mail sent to you.")
            }
            .fixedSize(horizontal: false, vertical: true)

            if let loadError {
                SettingsCard { ErrorState(title: "Couldn’t load your encryption keys", message: loadError) { Task { await load() } } }
            } else if keys == nil {
                LoadingRows(rows: 2)
            } else {
                SettingsGroup(title: "Your keys", description: "Your private key decrypts mail sent to you. Share the public key so people can encrypt to you.") {
                    Button { generate = true } label: { Label("Generate key pair", systemImage: "plus") }.auraButton(own.isEmpty ? .primary : .secondary, .small)
                } content: {
                    SettingsCard {
                        if own.isEmpty {
                            EmptyState(symbol: "key.fill", title: "No key pair yet", message: "Generate one for each address you want to receive encrypted mail on.")
                        }
                        ForEach(own) { KeyRow(key: $0) { await load() } }
                    }
                }
                SettingsGroup(title: "Contacts’ public keys", description: "Mail to these people can be encrypted end-to-end.") {
                    Button { importing = true } label: { Label("Import public key", systemImage: "square.and.arrow.down") }.auraButton(.secondary, .small)
                } content: {
                    SettingsCard {
                        if contacts.isEmpty {
                            Text("No contact keys yet. Import a key someone shared with you — keys attached to incoming signed mail can also appear here.")
                                .auraFont(12.5).foregroundStyle(.ink3).padding(16)
                        }
                        ForEach(contacts) { KeyRow(key: $0) { await load() } }
                    }
                }
            }
        }
        .sheet(isPresented: $generate) { GenerateKeySheet { await load() } }
        .sheet(isPresented: $importing) { ImportKeySheet { await load() } }
        .task { await load() }
    }

    private func load() async {
        do { keys = try await model.api.pgpKeys(); loadError = nil } catch { loadError = error.localizedDescription }
    }

    private func explainer(_ symbol: String, _ title: String, _ tone: Tone, _ text: String) -> some View {
        Callout(symbol: symbol, title: title, tone: tone) { Text(.init(text)) }.frame(maxHeight: .infinity)
    }
}

private struct KeyRow: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var t
    let key: PgpKey
    let changed: () async -> Void
    @State private var busy = false
    @State private var confirm: ConfirmRequest?

    var body: some View {
        let expired = key.expiresAt.map { $0 < Date().timeIntervalSince1970 * 1000 } ?? false
        HStack(alignment: .top, spacing: 13) {
            Image(systemName: key.kind == "own" ? "key.fill" : "person.crop.circle.badge.checkmark").auraFont(15, .semibold)
                .foregroundStyle(key.kind == "own" ? t.accentText : Color.ink2)
                .frame(width: 36, height: 36)
                .background(key.kind == "own" ? t.accentSoft : Color.washActive, in: Circle())
            VStack(alignment: .leading, spacing: 5) {
                HStack(spacing: 8) {
                    Text(key.name.isEmpty ? key.email : key.name).auraFont(13.5, .semibold).foregroundStyle(.ink)
                    if !key.name.isEmpty { Text(key.email).auraFont(12.5).foregroundStyle(.ink2) }
                    if key.hasPrivate { Pill(text: "Private key", tone: .accent) }
                    if expired { Pill(text: "Expired", tone: .danger) }
                }
                HStack(spacing: 6) {
                    Image(systemName: "touchid").auraFont(11).foregroundStyle(.ink3)
                    Text(formatFingerprint(key.fingerprint)).auraFont(11.5, design: .monospaced).foregroundStyle(.ink2).textSelection(.enabled)
                }
                .help(key.fingerprint)
                Text("\(key.algorithm) · Created \(fullDate(key.createdAt)) · \(key.expiresAt.map { expired ? "Expired \(timeAgo($0))" : "Expires \(timeAgo($0))" } ?? "Never expires")")
                    .auraFont(12).foregroundStyle(.ink3)
            }
            Spacer(minLength: 8)
            if busy { ProgressView().controlSize(.small) }
            IconButton(symbol: "doc.on.doc", help: "Copy public key") { Task { await copy() } }.disabled(busy)
            IconButton(symbol: "square.and.arrow.up", help: "Export public key (.asc)") { Task { await export() } }.disabled(busy)
            IconButton(symbol: "trash", help: "Delete key") { askDelete() }
        }
        .padding(.horizontal, 16).padding(.vertical, 13)
        .confirmation($confirm)
    }

    private func copy() async {
        busy = true
        defer { busy = false }
        do {
            let armored = try await model.api.publicKey(key.id)
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(armored, forType: .string)
            model.notify("Public key copied")
        } catch { model.notify("Couldn’t copy the public key", error) }
    }

    private func export() async {
        busy = true
        defer { busy = false }
        do {
            let armored = try await model.api.publicKey(key.id)
            let panel = NSSavePanel()
            panel.nameFieldStringValue = "\(key.email.replacingOccurrences(of: "[^A-Za-z0-9@._-]", with: "_", options: .regularExpression))-public.asc"
            panel.allowedContentTypes = [UTType(filenameExtension: "asc") ?? .plainText]
            guard panel.runModal() == .OK, let url = panel.url else { return }
            try Quarantine.write(Data(armored.utf8), to: url)
            model.notify("Public key saved")
        } catch { model.notify("Couldn’t export the public key", error) }
    }

    private func askDelete() {
        confirm = ConfirmRequest(title: "Delete the key for \(key.email)?",
                                 message: key.kind == "own" && key.hasPrivate
                                    ? "Without this private key you won’t be able to read mail that was encrypted to it — including messages you already received. Export a backup first if unsure."
                                    : "You won’t be able to encrypt mail to this contact until you import their key again.",
                                 confirmLabel: "Delete key", destructive: true) {
            Task {
                do { try await model.api.deleteKey(key.id); model.notify("Key deleted"); await changed() }
                catch { model.notify("Couldn’t delete the key", error) }
            }
        }
    }
}

private struct GenerateKeySheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let done: () async -> Void
    @State private var name = ""
    @State private var email = ""
    @State private var passphrase = ""
    @State private var confirmPass = ""
    @State private var busy = false
    @State private var error: String?

    private var options: [(email: String, accountId: String?, label: String)] {
        var list = model.accounts.map { (email: $0.email, accountId: Optional($0.id), label: $0.displayName.isEmpty ? $0.email : "\($0.email) (\($0.displayName))") }
        if let u = model.user, !list.contains(where: { $0.email.lowercased() == u.email.lowercased() }) { list.append((u.email, nil, "\(u.email) (sign-in email)")) }
        return list
    }

    var body: some View {
        SheetScaffold(title: "Generate a key pair", subtitle: "Creates a modern OpenPGP key (Curve25519) stored encrypted on this server.", width: 520) {
            VStack(alignment: .leading, spacing: 16) {
                FormField(label: "Name on the key") { AuraField(placeholder: "", text: $name) }
                FormField(label: "Email address", hint: "Pick one of your linked accounts.") {
                    MenuPicker(options: options.map { ($0.email, $0.label) }, selection: email, width: nil) { email = $0 }
                }
                HStack(alignment: .top, spacing: 14) {
                    FormField(label: "Passphrase (optional)", hint: "Adds a second lock on the private key.") { AuraField(placeholder: "", text: $passphrase, secure: true) }
                    FormField(label: "Confirm passphrase", error: !confirmPass.isEmpty && passphrase != confirmPass ? "Doesn’t match" : nil) {
                        AuraField(placeholder: "", text: $confirmPass, secure: true, disabled: passphrase.isEmpty)
                    }
                }
                Callout(symbol: "checkmark.shield.fill", tone: .success) {
                    Text("If you set a passphrase, you’ll need it to decrypt mail. It can’t be recovered if you forget it.")
                }
            }
        } footer: {
            if let error { Text(error).auraFont(12.5, .medium).foregroundStyle(.danger) }
            Spacer()
            Button("Cancel") { dismiss() }.auraButton(.ghost).keyboardShortcut(.cancelAction).disabled(busy)
            AsyncButton(title: busy ? "Generating…" : "Generate", symbol: "key.fill", kind: .primary, busy: busy) { await submit() }
        }
        .onAppear { name = model.user?.name ?? ""; email = options.first?.email ?? "" }
    }

    private func submit() async {
        if name.trimmingCharacters(in: .whitespaces).isEmpty || email.isEmpty { error = "Enter a name and choose an address"; return }
        if passphrase != confirmPass { error = "Passphrases don’t match"; return }
        busy = true; error = nil
        defer { busy = false }
        do {
            let key = try await model.api.generateKey(name: name.trimmingCharacters(in: .whitespaces), email: email,
                                                      accountId: options.first { $0.email == email }?.accountId, passphrase: passphrase)
            model.notify("Key pair generated — \(key.email)")
            await done()
            dismiss()
        } catch { self.error = error.localizedDescription }
    }
}

private struct ImportKeySheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let done: () async -> Void
    @State private var armored = ""
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        let looksValid = armored.contains("-----BEGIN PGP PUBLIC KEY BLOCK-----")
        SheetScaffold(title: "Import a public key", subtitle: "Paste the armored key or choose an .asc file someone shared with you.", width: 560) {
            VStack(alignment: .leading, spacing: 10) {
                TextEditor(text: $armored)
                    .font(.system(size: 11.5, design: .monospaced))
                    .scrollContentBackground(.hidden)
                    .padding(8)
                    .frame(height: 240)
                    .background(Color.inputFill, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Color.inputBorder))
                    .overlay(alignment: .topLeading) {
                        if armored.isEmpty {
                            Text("-----BEGIN PGP PUBLIC KEY BLOCK-----\n\n…\n-----END PGP PUBLIC KEY BLOCK-----").font(.system(size: 11.5, design: .monospaced))
                                .foregroundStyle(.ink3).padding(.horizontal, 13).padding(.vertical, 8).allowsHitTesting(false)
                        }
                    }
                HStack {
                    Text(armored.isEmpty ? "Nothing pasted yet." : looksValid ? "Looks like a public key block." : "Doesn’t look like an armored public key.")
                        .auraFont(12).foregroundStyle(!armored.isEmpty && !looksValid ? Color.warning : Color.ink3)
                    Spacer()
                    Button { chooseFile() } label: { Label("Choose file…", systemImage: "doc") }.auraButton(.secondary, .small)
                }
            }
        } footer: {
            if let error { Text(error).auraFont(12.5, .medium).foregroundStyle(.danger).lineLimit(2) }
            Spacer()
            Button("Cancel") { dismiss() }.auraButton(.ghost).keyboardShortcut(.cancelAction).disabled(busy)
            AsyncButton(title: "Import key", kind: .primary, busy: busy) { await submit() }.disabled(armored.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
    }

    private func chooseFile() {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = ["asc", "gpg", "pub", "txt"].compactMap { UTType(filenameExtension: $0) }
        panel.allowsMultipleSelection = false
        guard panel.runModal() == .OK, let url = panel.url, let text = try? String(contentsOf: url, encoding: .utf8) else { return }
        armored = text
    }

    private func submit() async {
        let a = armored.trimmingCharacters(in: .whitespacesAndNewlines)
        if a.isEmpty { error = "Paste a public key first"; return }
        if a.contains("PRIVATE KEY BLOCK") { error = "That’s a private key. Only import public keys from your contacts."; return }
        busy = true; error = nil
        defer { busy = false }
        do {
            let key = try await model.api.importKey(armored: a)
            model.notify("Public key imported — \(key.email)")
            await done()
            dismiss()
        } catch { self.error = error.localizedDescription }
    }
}
