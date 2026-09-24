import SwiftUI

/// Signed-in devices (GET/DELETE /auth/sessions, POST /auth/sessions/revoke-others) and this Mac's app lock.
struct DevicesSettings: View {
    @Environment(AppModel.self) private var model
    @State private var sessions: [DeviceSession]?
    @State private var loadError: String?
    @State private var confirm: ConfirmRequest?

    var body: some View {
        SectionPage(section: .devices) {
            SettingsGroup(title: "This Mac", description: "Stored on this Mac only — it protects the app here, not your account.") {
                SettingsCard {
                    ToggleRow(title: "Lock AuraMail", description: AppModel.canLock ? "Require Touch ID or your Mac password to open AuraMail, and again after a period of inactivity."
                                                                                      : "This Mac has no Touch ID or password set up, so the app can’t be locked.",
                              icon: "touchid", disabled: !AppModel.canLock && !model.lockEnabled, isOn: model.lockEnabled) { on in
                        Task {
                            // Confirm the person at the keyboard can unlock before turning the lock on or off.
                            if await model.authenticate(on ? "turn on the AuraMail app lock" : "turn off the AuraMail app lock") { model.lockEnabled = on }
                        }
                    }
                    if model.lockEnabled {
                        SettingRow(title: "Lock after inactivity", description: "AuraMail locks itself when you haven’t used it for this long.") {
                            MenuPicker(options: [(1, "1 minute"), (5, "5 minutes"), (15, "15 minutes"), (30, "30 minutes"), (60, "1 hour")], selection: model.lockMinutes, width: 150) { model.lockMinutes = $0 }
                        }
                        SettingRow(title: "Lock now", description: "Hide your mail until you unlock again.") {
                            Button { model.locked = true } label: { Label("Lock", systemImage: "lock.fill") }.auraButton(.secondary, .small)
                        }
                    }
                }
            }

            SettingsGroup(title: "Signed-in devices", description: "Every browser and app currently signed in to your account.") {
                if (sessions?.filter { !$0.current }.count ?? 0) > 0 {
                    Button { askRevokeOthers() } label: { Label("Sign out all other devices", systemImage: "rectangle.portrait.and.arrow.right") }.auraButton(.secondary, .small)
                }
            } content: {
                if let loadError {
                    SettingsCard { ErrorState(title: "Couldn’t load your devices", message: loadError) { Task { await load() } } }
                } else if let sessions {
                    SettingsCard {
                        ForEach(sessions) { s in row(s) }
                    }
                } else {
                    LoadingRows(rows: 2)
                }
            }
            Callout(symbol: "exclamationmark.shield.fill", title: "Don’t recognise a device?") {
                Text("Sign it out, then change your password under Profile & password. Changing your password also signs out every other device.")
            }
        }
        .confirmation($confirm)
        .task { await load() }
    }

    private func row(_ s: DeviceSession) -> some View {
        HStack(spacing: 13) {
            Image(systemName: s.current ? "laptopcomputer" : icon(s.label)).auraFont(16, .medium).foregroundStyle(.ink2)
                .frame(width: 38, height: 38).background(Color.washActive, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 8) {
                    Text(s.label).auraFont(13.5, .semibold).foregroundStyle(.ink).lineLimit(1)
                    if s.current { Pill(text: "This Mac", tone: .success, symbol: "checkmark") }
                }
                Text("Signed in \(fullDate(s.createdAt)) · Last active \(s.current ? "now" : timeAgo(s.lastSeenAt))").auraFont(12).foregroundStyle(.ink2)
            }
            Spacer()
            if !s.current {
                Button("Sign out") { askRevoke(s) }.auraButton(.secondary, .small)
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 12)
    }

    private func icon(_ label: String) -> String {
        let l = label.lowercased()
        if l.contains("auramail-mac") || l.contains("mac") { return "laptopcomputer" }
        if l.contains("android") || l.contains("iphone") || l.contains("ios") { return "iphone" }
        return "globe"
    }

    private func load() async {
        do { sessions = try await model.api.sessions(); loadError = nil } catch { loadError = error.localizedDescription }
    }

    private func askRevoke(_ s: DeviceSession) {
        confirm = ConfirmRequest(title: "Sign out “\(s.label)”?", message: "That device will need to sign in again.", confirmLabel: "Sign out", destructive: true) {
            Task {
                do { try await model.api.revokeSession(s.id); model.notify("Device signed out"); await load() }
                catch { model.notify("Couldn’t sign that device out", error) }
            }
        }
    }

    private func askRevokeOthers() {
        confirm = ConfirmRequest(title: "Sign out all other devices?", message: "Every browser and app except this Mac will need to sign in again.",
                                 confirmLabel: "Sign out others", destructive: true) {
            Task {
                do { let n = try await model.api.revokeOtherSessions(); model.notify("Signed out \(n) other device\(n == 1 ? "" : "s")"); await load() }
                catch { model.notify("Couldn’t sign the other devices out", error) }
            }
        }
    }
}

/// Full-window lock screen shown instead of any mail while the app lock is engaged.
struct LockView: View {
    @Environment(AppModel.self) private var model
    var body: some View {
        ZStack {
            AuraBackdrop().ignoresSafeArea()
            VStack(spacing: 18) {
                AppIconView(size: 70)
                VStack(spacing: 5) {
                    Text("AuraMail is locked").auraFont(22, .bold).foregroundStyle(.ink)
                    if let u = model.user { Text(u.email).auraFont(13.5).foregroundStyle(.ink2) }
                }
                Button { model.unlock() } label: { Label("Unlock", systemImage: "touchid") }.auraButton(.primary, .large).keyboardShortcut(.defaultAction)
                Button("Sign out") { model.locked = false; model.logout() }.buttonStyle(.plain).auraFont(12.5, .medium).foregroundStyle(.ink2)
            }
            .padding(34)
            .glass(26, strong: true, floating: true)
        }
        .background(WindowChrome(hideTitle: true))
        .onAppear { model.unlock() }
    }
}
