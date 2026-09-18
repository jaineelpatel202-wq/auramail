import SwiftUI

func generatePassword(length: Int = 14) -> String {
    let lower = Array("abcdefghjkmnpqrstuvwxyz"), upper = Array("ABCDEFGHJKLMNPQRSTUVWXYZ"), digits = Array("23456789"), symbols = Array("-_.!@#")
    let all = lower + upper + digits + symbols
    var chars = (0..<length).map { _ in all.randomElement()! }
    chars[0] = lower.randomElement()!; chars[1] = upper.randomElement()!; chars[2] = digits.randomElement()!; chars[3] = symbols.randomElement()!
    return String(chars.shuffled())
}

struct UsersSettings: View {
    @Environment(AppModel.self) private var model
    @State private var users: [User]?
    @State private var loadError: String?
    @State private var creating = false
    @State private var editing: User?

    var body: some View {
        let me = model.user
        SectionPage(section: .users) {
            if me?.isAdmin == true {
                Button { creating = true } label: { Label("Create user", systemImage: "person.badge.plus") }.auraButton(.primary)
            }
        } content: {
            if me?.isAdmin != true {
                SettingsCard { EmptyState(symbol: "checkmark.shield", title: "Administrators only", message: "Ask an administrator if you need an account for someone else.") }
            } else {
                Callout(symbol: "checkmark.shield.fill", title: "Every user is fully separate", tone: .success) {
                    Text("Each person gets their own linked accounts, mail, contacts, filters, AI data and settings — encrypted with a key unique to them. Administrators can’t read other users’ mail.")
                }
                if let loadError {
                    SettingsCard { ErrorState(title: "Couldn’t load users", message: loadError) { Task { await load() } } }
                } else if let users {
                    let list = users.sorted { a, b in a.id == me?.id ? true : b.id == me?.id ? false : a.name.localizedCaseInsensitiveCompare(b.name) == .orderedAscending }
                    VStack(spacing: 0) {
                        HStack(spacing: 14) {
                            Text("User").frame(maxWidth: .infinity, alignment: .leading)
                            Text("Role").frame(width: 100, alignment: .leading)
                            Text("Status").frame(width: 90, alignment: .leading)
                            Text("Last sign-in").frame(width: 120, alignment: .leading)
                            Color.clear.frame(width: 64)
                        }
                        .auraFont(11.5, .semibold).foregroundStyle(.ink3)
                        .padding(.horizontal, 16).padding(.top, 12).padding(.bottom, 8)
                        Rectangle().fill(Color.hairline).frame(height: 1)
                        Rows {
                            ForEach(list) { u in UserRow(user: u, isMe: u.id == me?.id, edit: { editing = u }, changed: { await load() }) }
                        }
                    }
                    .card()
                } else {
                    LoadingRows()
                }
            }
        }
        .sheet(isPresented: $creating) { CreateUserSheet { await load() } }
        .sheet(item: $editing) { u in EditUserSheet(user: u, isMe: u.id == me?.id) { await load() } }
        .task { if me?.isAdmin == true { await load() } }
    }

    private func load() async {
        do { users = try await model.api.users(); loadError = nil } catch { loadError = error.localizedDescription }
    }
}

private struct UserRow: View {
    @Environment(AppModel.self) private var model
    let user: User
    let isMe: Bool
    let edit: () -> Void
    let changed: () async -> Void
    @State private var confirm: ConfirmRequest?

    var body: some View {
        HStack(spacing: 14) {
            HStack(spacing: 11) {
                Avatar(address: Address(name: user.name, address: user.email), size: 34)
                VStack(alignment: .leading, spacing: 1) {
                    HStack(spacing: 6) {
                        Text(user.name).auraFont(13.5, .semibold).foregroundStyle(.ink).lineLimit(1)
                        if isMe { Pill(text: "You", tone: .accent) }
                    }
                    Text(user.email).auraFont(12.5).foregroundStyle(.ink2).lineLimit(1)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Pill(text: user.isAdmin ? "Admin" : "User", tone: user.isAdmin ? .accent : .neutral).frame(width: 100, alignment: .leading)
            HStack(spacing: 6) {
                Circle().fill(user.disabled == true ? Color.danger : Color.success).frame(width: 7, height: 7)
                Text(user.disabled == true ? "Disabled" : "Active").auraFont(12.5, .medium).foregroundStyle(user.disabled == true ? Color.danger : Color.ink2)
            }
            .frame(width: 90, alignment: .leading)
            Text(user.lastLoginAt != nil ? timeAgo(user.lastLoginAt) : "Never").auraFont(12.5).foregroundStyle(user.lastLoginAt != nil ? Color.ink2 : Color.ink3)
                .frame(width: 120, alignment: .leading)
            HStack(spacing: 0) {
                IconButton(symbol: "pencil", help: "Edit \(user.name)", action: edit)
                IconButton(symbol: "trash", help: isMe ? "You can’t delete yourself" : "Delete \(user.name)") { askDelete() }.disabled(isMe).opacity(isMe ? 0.35 : 1)
            }
            .frame(width: 64, alignment: .trailing)
        }
        .padding(.horizontal, 16).padding(.vertical, 11)
        .confirmation($confirm)
    }

    private func askDelete() {
        confirm = ConfirmRequest(title: "Delete \(user.name)?",
                                 message: "This permanently deletes \(user.email)’s sign-in and all of their data on this server — linked accounts, downloaded mail, contacts and settings. Mail on their providers isn’t touched.",
                                 confirmLabel: "Delete user", destructive: true) {
            Task {
                do { try await model.api.deleteUser(user.id); model.notify("User deleted — \(user.email)"); await changed() }
                catch { model.notify("Couldn’t delete the user", error) }
            }
        }
    }
}

private struct RolePicker: View {
    let role: String
    var locked = false
    let onChange: (String) -> Void
    var body: some View {
        if locked { Pill(text: role == "admin" ? "Administrator" : "User", tone: role == "admin" ? .accent : .neutral) }
        else { Segmented(options: [.init(value: "user", label: "User"), .init(value: "admin", label: "Administrator")], selection: role, onSelect: onChange) }
    }
}

private struct CreateUserSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let done: () async -> Void
    @State private var name = ""
    @State private var email = ""
    @State private var password = generatePassword()
    @State private var role = "user"
    @State private var busy = false
    @State private var error: String?
    @State private var created: User?

    var body: some View {
        SheetScaffold(title: created == nil ? "Create a user" : "User created",
                      subtitle: created == nil ? "They’ll sign in with this email and temporary password." : "Share these sign-in details privately. Ask them to change the password after signing in.",
                      width: 540) {
            if let created {
                VStack(alignment: .leading, spacing: 16) {
                    HStack(spacing: 12) {
                        Avatar(address: Address(name: created.name, address: created.email), size: 40)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(created.name).auraFont(13.5, .semibold)
                            Text(created.email).auraFont(12.5).foregroundStyle(.ink2)
                        }
                        Spacer()
                        Image(systemName: "checkmark.circle.fill").font(.system(size: 22)).foregroundStyle(.success)
                    }
                    .padding(14).card(14)
                    FormField(label: "Temporary password") { CopyField(value: password) }
                }
            } else {
                VStack(alignment: .leading, spacing: 16) {
                    HStack(alignment: .top, spacing: 14) {
                        FormField(label: "Full name") { AuraField(placeholder: "", text: $name) }
                        FormField(label: "Sign-in email", error: !email.isEmpty && !isValidEmail(email) ? "Not a valid email address" : nil) { AuraField(placeholder: "", text: $email) }
                    }
                    FormField(label: "Temporary password") {
                        HStack(spacing: 6) {
                            AuraField(placeholder: "", text: $password, secure: true, mono: true)
                            IconButton(symbol: "arrow.clockwise", help: "Generate a new password", size: 32) { password = generatePassword() }
                            IconButton(symbol: "doc.on.doc", help: "Copy password", size: 32) { copy(password); model.notify("Password copied") }
                        }
                        StrengthMeter(password: password)
                    }
                    FormField(label: "Role", hint: role == "admin" ? "Can manage users and server-wide integrations." : "Manages only their own mail and settings.") {
                        RolePicker(role: role) { role = $0 }
                    }
                }
            }
        } footer: {
            if let created {
                Button { copy("AuraMail sign-in\nURL: \(model.api.serverURL)\nEmail: \(created.email)\nTemporary password: \(password)"); model.notify("Sign-in details copied") } label: {
                    Label("Copy sign-in details", systemImage: "doc.on.doc")
                }
                .auraButton(.secondary)
                Spacer()
                Button("Done") { dismiss() }.auraButton(.primary).keyboardShortcut(.defaultAction)
            } else {
                if let error { Text(error).auraFont(12.5, .medium).foregroundStyle(.danger).lineLimit(2) }
                Spacer()
                Button("Cancel") { dismiss() }.auraButton(.ghost).keyboardShortcut(.cancelAction).disabled(busy)
                AsyncButton(title: "Create user", symbol: "person.badge.plus", kind: .primary, busy: busy) { await submit() }
            }
        }
    }

    private func submit() async {
        let strength = PasswordStrength.check(password)
        if name.trimmingCharacters(in: .whitespaces).isEmpty { error = "Enter a name"; return }
        if !isValidEmail(email) { error = "Enter a valid email address"; return }
        if let p = strength.problem { error = p; return }
        busy = true; error = nil
        defer { busy = false }
        do {
            created = try await model.api.createUser(name: name.trimmingCharacters(in: .whitespaces), email: email.trimmingCharacters(in: .whitespaces), password: password, role: role)
            await done()
        } catch { self.error = error.localizedDescription }
    }
}

private struct EditUserSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let user: User
    let isMe: Bool
    let done: () async -> Void
    @State private var name = ""
    @State private var email = ""
    @State private var role = "user"
    @State private var disabled = false
    @State private var resetting = false
    @State private var password = ""
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        SheetScaffold(title: "Edit \(user.name)", subtitle: user.email, width: 540) {
            VStack(alignment: .leading, spacing: 16) {
                HStack(alignment: .top, spacing: 14) {
                    FormField(label: "Full name") { AuraField(placeholder: "", text: $name) }
                    FormField(label: "Sign-in email", error: !email.isEmpty && !isValidEmail(email) ? "Not a valid email address" : nil) { AuraField(placeholder: "", text: $email) }
                }
                FormField(label: "Role", hint: isMe ? "You can’t remove your own administrator role." : nil) {
                    RolePicker(role: role, locked: isMe) { role = $0 }
                }
                SettingsCard {
                    ToggleRow(title: "Disable sign-in", description: isMe ? "You can’t disable your own account." : "They can’t sign in until you enable them again. Their data is kept.",
                              disabled: isMe, isOn: disabled) { disabled = $0 }
                    SettingRow(title: "Password", description: resetting ? "Set a new temporary password and share it privately." : "Reset it if they’ve forgotten it. Signs them out everywhere.", stacked: resetting) {
                        if resetting {
                            VStack(alignment: .leading, spacing: 6) {
                                HStack(spacing: 6) {
                                    AuraField(placeholder: "", text: $password, secure: true, mono: true)
                                    IconButton(symbol: "arrow.clockwise", help: "Generate a new password", size: 32) { password = generatePassword() }
                                    IconButton(symbol: "doc.on.doc", help: "Copy password", size: 32) { copy(password); model.notify("Password copied") }
                                }
                                StrengthMeter(password: password)
                                Button("Keep current password") { resetting = false; password = "" }.auraButton(.ghost, .small)
                            }
                        } else {
                            Button("Reset password…") { resetting = true; password = generatePassword() }.auraButton(.secondary, .small)
                        }
                    }
                }
            }
        } footer: {
            if let error { Text(error).auraFont(12.5, .medium).foregroundStyle(.danger).lineLimit(2) }
            Spacer()
            Button("Cancel") { dismiss() }.auraButton(.ghost).keyboardShortcut(.cancelAction).disabled(busy)
            AsyncButton(title: "Save changes", kind: .primary, busy: busy) { await submit() }
        }
        .onAppear { name = user.name; email = user.email; role = user.role ?? "user"; disabled = user.disabled ?? false }
    }

    private func submit() async {
        var patch: [String: Any] = [:]
        let n = name.trimmingCharacters(in: .whitespaces), e = email.trimmingCharacters(in: .whitespaces)
        if n.isEmpty { error = "Enter a name"; return }
        if !isValidEmail(e) { error = "Enter a valid email address"; return }
        if n != user.name { patch["name"] = n }
        if e != user.email { patch["email"] = e }
        if role != (user.role ?? "user") { patch["role"] = role }
        if disabled != (user.disabled ?? false) { patch["disabled"] = disabled }
        if resetting {
            if let p = PasswordStrength.check(password).problem { error = p; return }
            patch["password"] = password
        }
        guard !patch.isEmpty else { dismiss(); return }
        busy = true; error = nil
        defer { busy = false }
        do {
            let updated = try await model.api.updateUser(user.id, patch)
            if isMe { model.user = updated }
            model.notify(resetting ? "User saved — share the new password privately" : "User saved")
            await done()
            dismiss()
        } catch { self.error = error.localizedDescription }
    }
}

func copy(_ s: String) {
    NSPasteboard.general.clearContents()
    NSPasteboard.general.setString(s, forType: .string)
}
