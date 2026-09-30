import SwiftUI

struct DataSettings: View {
    @State private var byteSize = Self.formatted(CacheStore.sizeOnDisk())

    static func formatted(_ bytes: Int) -> String {
        bytes == 0 ? "Nothing stored" : ByteCountFormatter.string(fromByteCount: Int64(bytes), countStyle: .file)
    }

    @Environment(AppModel.self) private var model
    @State private var pending: FlushScope?

    struct FlushScope: Identifiable {
        let id: String
        let title: String
        let description: String
        let consequence: String
        let symbol: String
        var danger = false
    }

    static let scopes: [FlushScope] = [
        .init(id: "mail", title: "Mail cache", description: "Deletes downloaded messages, attachments and the search index. Your linked accounts stay, and mail re-syncs from the servers.",
              consequence: "All downloaded mail, attachments and the search index will be removed and re-downloaded from your mail servers. This can take a while for large mailboxes.", symbol: "envelope.badge.shield.half.filled"),
        .init(id: "ai", title: "AI data", description: "Clears cached AI responses, learned writing style, reply suggestions and Ask AI conversations.",
              consequence: "Cached responses, your learned writing style and all Ask AI conversations will be deleted. Suggestions will start learning again from scratch.", symbol: "sparkles"),
        .init(id: "contacts", title: "Contacts", description: "Removes your contact book, including notes and favorites. Contacts are rebuilt automatically from new mail.",
              consequence: "Every contact, note and favorite will be deleted.", symbol: "person.crop.rectangle.stack"),
        .init(id: "notifications", title: "Notifications", description: "Clears your notification history. Push settings stay as they are.",
              consequence: "Your notification history will be cleared.", symbol: "bell"),
        .init(id: "everything", title: "Everything", description: "Start fresh: removes linked accounts and all of their mail, signatures, filters, contacts, AI data and notifications, and resets your preferences. Your sign-in, OpenPGP keys and connected integrations stay.",
              consequence: "Every linked account and all data that belongs to your user — mail, signatures, filters, contacts, AI data and notifications — will be permanently deleted, and your preferences reset from this server. Mail on your providers is not touched.",
              symbol: "flame.fill", danger: true),
    ]

    var body: some View {
        SectionPage(section: .data) {
            Callout(symbol: "exclamationmark.triangle.fill", title: "These actions can’t be undone", tone: .warning) {
                Text("Flushing only affects **your** data on this AuraMail server. Messages stored at Gmail, Outlook or your other providers are never deleted.")
            }
            SettingsGroup(title: "Clear data") {
                SettingsCard { ForEach(Self.scopes.filter { !$0.danger }) { row($0) } }
            }
            SettingsGroup(title: "Danger zone") {
                Rows { ForEach(Self.scopes.filter(\.danger)) { row($0) } }
                    .background(Color.wash, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Color.danger.opacity(0.4)))
            }
            SettingsGroup(title: "This Mac") {
                SettingsCard {
                    SettingRow(title: "Mail kept on this Mac",
                               description: CacheStore.available
                                 ? "Your conversation list and the conversations you open are stored here, encrypted with a key in your login keychain, so the app opens without waiting for the server. Anything running as you could still ask the keychain for that key — this protects a copy of the files taken elsewhere, not a compromised account."
                                 : "Off. Your login keychain would not hold a key, and mail is never written unencrypted, so nothing is stored.") {
                        HStack(spacing: 8) {
                            Text(CacheStore.available ? byteSize : "Unavailable")
                                .auraFont(12, .regular).monospaced().foregroundStyle(.ink3)
                            if CacheStore.available {
                                Button { CacheStore.clearMail(); byteSize = Self.formatted(CacheStore.sizeOnDisk()) } label: { Text("Clear") }
                                    .auraButton(.secondary, .small)
                            }
                        }
                    }
                    SettingRow(title: "Sign out", description: "Removes your sign-in token, and the mail kept on this Mac along with the key that reads it.") {
                        Button { model.logout() } label: { Label("Sign out", systemImage: "rectangle.portrait.and.arrow.right") }.auraButton(.secondary, .small)
                    }
                }
            }
        }
        .sheet(item: $pending) { FlushSheet(scope: $0) }
    }

    private func row(_ s: FlushScope) -> some View {
        HStack(alignment: .center, spacing: 14) {
            Image(systemName: s.symbol).auraFont(15, .semibold)
                .foregroundStyle(s.danger ? Color.white : Color.ink2)
                .frame(width: 36, height: 36)
                .background(s.danger ? Color.danger : Color.washActive, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            VStack(alignment: .leading, spacing: 3) {
                Text(s.title).auraFont(13.5, .medium).foregroundStyle(.ink)
                Text(s.description).auraFont(12.5).foregroundStyle(.ink2).fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 12)
            Button(s.danger ? "Flush everything…" : "Flush…") { pending = s }.auraButton(s.danger ? .danger : .secondary, .small)
        }
        .padding(.horizontal, 16).padding(.vertical, 14)
    }
}

private struct FlushSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let scope: DataSettings.FlushScope
    @State private var typed = ""
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        let ready = typed.trimmingCharacters(in: .whitespaces) == "FLUSH"
        SheetScaffold(title: "Flush \(scope.title.lowercased())?", width: 460) {
            VStack(alignment: .leading, spacing: 16) {
                HStack(alignment: .top, spacing: 10) {
                    Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(.danger)
                    Text(scope.consequence).auraFont(12.5).foregroundStyle(.ink2).fixedSize(horizontal: false, vertical: true)
                }
                .padding(14).card(12)
                FormField(label: "Type FLUSH to confirm", error: error) {
                    AuraField(placeholder: "FLUSH", text: $typed, mono: true, onSubmit: { if ready { submit() } })
                }
            }
        } footer: {
            Spacer()
            Button("Cancel") { dismiss() }.auraButton(.ghost).keyboardShortcut(.cancelAction).disabled(busy)
            AsyncButton(title: "Flush permanently", kind: .danger, busy: busy) { submit() }.disabled(!ready)
        }
    }

    private func submit() {
        busy = true
        error = nil
        Task {
            defer { busy = false }
            do {
                try await model.api.flush(scope: scope.id)
                model.notify(scope.id == "everything" ? "All your data was flushed" : "\(scope.title) flushed")
                model.loadChrome()
                model.refresh()
                dismiss()
            } catch { self.error = error.localizedDescription }
        }
    }
}
