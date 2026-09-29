import SwiftUI

struct ProfileSettings: View {
    @Environment(AppModel.self) private var model
    @State private var current = ""
    @State private var new = ""
    @State private var confirm = ""
    @State private var error: String?
    @State private var busy = false

    var body: some View {
        SectionPage(section: .profile) {
            if let u = model.user {
                hero(u)

                SettingsGroup(title: "Personal information") {
                    SettingsCard {
                        SettingRow(title: "Name", description: "Shown in the app and to other users on this server.") {
                            AutosaveField(value: u.name, placeholder: "Your name", validate: { $0.trimmingCharacters(in: .whitespaces).isEmpty ? "Name can’t be empty" : nil }) { v in
                                Task {
                                    do { model.user = try await model.api.updateProfile(name: v.trimmingCharacters(in: .whitespaces)); model.notify("Name updated") }
                                    catch { model.notify("Couldn’t update your name", error) }
                                }
                            }
                            .frame(width: 260)
                        }
                        SettingRow(title: "Sign-in email", description: u.isAdmin ? "To change it, edit your user under Users." : "Ask an administrator if this needs to change.") {
                            Text(u.email).auraFont(13, .medium).foregroundStyle(.ink).textSelection(.enabled)
                        }
                        SettingRow(title: "Role", description: u.isAdmin ? "You can create users and configure server-wide integrations." : "Standard access to your own mail and settings.") {
                            Pill(text: u.isAdmin ? "Administrator" : "User", tone: u.isAdmin ? .accent : .neutral)
                        }
                    }
                }

                passwordCard(u)

                SettingsGroup(title: "This Mac") {
                    SettingsCard {
                        SettingRow(title: "Server", description: "Mail is loaded live from your server and never saved on this Mac. Only your sign-in token is kept.") {
                            Text(model.api.serverURL.replacingOccurrences(of: "https://", with: "")).auraFont(12.5, .medium).foregroundStyle(.ink2)
                                .lineLimit(1).truncationMode(.middle).frame(maxWidth: 240, alignment: .trailing).textSelection(.enabled)
                        }
                        SettingRow(title: "Version", description: "Quote this if you report a problem — it identifies the exact build.") {
                            Text(APIClient.buildDescription)
                                .auraFont(12, .regular).monospaced()
                                .foregroundStyle(.ink3).textSelection(.enabled)
                        }
                        SettingRow(title: "Sign out", description: "Removes the sign-in token from this Mac.") {
                            Button { model.logout() } label: { Label("Sign out", systemImage: "rectangle.portrait.and.arrow.right") }.auraButton(.secondary, .small)
                        }
                    }
                }
            }
        }
    }

    private func hero(_ u: User) -> some View {
        HStack(spacing: 18) {
            Avatar(address: Address(name: u.name, address: u.email), size: 68)
                .shadow(color: .black.opacity(0.2), radius: 10, y: 6)
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 8) {
                    Text(u.name).auraFont(20, .semibold).foregroundStyle(.ink)
                    Pill(text: u.isAdmin ? "Administrator" : "User", tone: u.isAdmin ? .accent : .neutral, symbol: u.isAdmin ? "checkmark.shield.fill" : nil)
                }
                Text(u.email).auraFont(13.5).foregroundStyle(.ink2)
                Text("Member since \(fullDate(u.createdAt))" + (u.lastLoginAt != nil ? " · Last sign-in \(timeAgo(u.lastLoginAt))" : ""))
                    .auraFont(12).foregroundStyle(.ink3)
            }
            Spacer()
        }
        .padding(.horizontal, 22).padding(.vertical, 20)
        .card(18)
    }

    private func passwordCard(_ u: User) -> some View {
        let s = PasswordStrength.check(new)
        let mismatch = !confirm.isEmpty && confirm != new
        let canSubmit = !current.isEmpty && !new.isEmpty && s.problem == nil && confirm == new && !busy
        return SettingsGroup(title: "Password", description: "Choose a unique password you don’t use anywhere else.") {
            VStack(alignment: .leading, spacing: 16) {
                FormField(label: "Current password") {
                    AuraField(placeholder: "", text: $current, secure: true).frame(maxWidth: 320)
                }
                HStack(alignment: .top, spacing: 16) {
                    FormField(label: "New password") {
                        AuraField(placeholder: "", text: $new, secure: true)
                        StrengthMeter(password: new)
                    }
                    FormField(label: "Confirm new password", error: mismatch ? "Passwords don’t match" : nil) {
                        AuraField(placeholder: "", text: $confirm, secure: true, invalid: mismatch, onSubmit: { if canSubmit { submit() } })
                    }
                }
                if let error { Text(error).auraFont(12.5, .medium).foregroundStyle(.danger) }
                HStack {
                    Spacer()
                    AsyncButton(title: "Change password", symbol: "key.fill", kind: .primary, busy: busy) { submit() }
                        .disabled(!canSubmit)
                }
            }
            .padding(20)
            .card()
        }
    }

    private func submit() {
        busy = true
        error = nil
        Task {
            defer { busy = false }
            do {
                try await model.api.changePassword(current: current, new: new)
                current = ""; new = ""; confirm = ""
                model.notify("Password changed — use your new password the next time you sign in.")
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}
