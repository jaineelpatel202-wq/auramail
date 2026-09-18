import SwiftUI
import AppKit

@main
struct AuraMailApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @State private var model = AppModel()

    var body: some Scene {
        WindowGroup("AuraMail", id: "main") {
            RootView()
                .environment(model)
                .preferredColorScheme(scheme)
                .tint(accent(model.settings.appearance.accent))
                .frame(minWidth: 960, minHeight: 600)
                .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in model.onForeground() }
        }
        .windowToolbarStyle(.unified)
        .commands {
            CommandGroup(replacing: .newItem) {
                Button("New Email") { model.compose = ComposeDraft() }.keyboardShortcut("n").disabled(model.phase != .signedIn)
            }
            CommandMenu("Mailbox") {
                Button("Refresh") { model.refresh() }.keyboardShortcut("r").disabled(model.phase != .signedIn)
                Divider()
                ForEach(Array(AppModel.unified.prefix(9).enumerated()), id: \.offset) { i, box in
                    Button(box.1) { model.open(.unified(box.0)) }.keyboardShortcut(KeyEquivalent(Character("\(i + 1)")), modifiers: .command)
                }
                Divider()
                Button("Sign Out") { model.logout() }.disabled(model.phase != .signedIn)
            }
        }

        Settings {
            SettingsView().environment(model).preferredColorScheme(scheme).tint(accent(model.settings.appearance.accent))
        }
    }

    private var scheme: ColorScheme? {
        switch model.settings.appearance.mode {
        case "dark": return .dark
        case "system": return nil
        default: return .light
        }
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationDidFinishLaunching(_ notification: Notification) {
        TempFiles.wipe()
        NSApp.setActivationPolicy(.regular)
        NSApp.activate(ignoringOtherApps: true)
    }
    func applicationWillTerminate(_ notification: Notification) { TempFiles.wipe() }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
}

struct RootView: View {
    @Environment(AppModel.self) private var model
    var body: some View {
        switch model.phase {
        case .loading:
            if let e = model.bootError {
                ContentUnavailableView { Label("Can't reach your AuraMail server", systemImage: "wifi.exclamationmark") } description: { Text(e) } actions: {
                    Button("Try again") { model.boot() }
                    Button("Sign in to another server") { model.api.clearSession(); model.phase = .signedOut }
                }
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        case .signedOut: LoginView()
        case .signedIn: MainView()
        }
    }
}

struct SettingsView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let s = model.settings
        Form {
            Section("Appearance") {
                Picker("Theme", selection: Binding(get: { s.appearance.mode }, set: { model.updateSetting("appearance", "mode", $0) })) {
                    Text("Light").tag("light"); Text("Dark").tag("dark"); Text("System").tag("system")
                }.pickerStyle(.segmented)
            }
            Section("Reading") {
                Toggle("Mark as read when opened", isOn: Binding(get: { s.reading.markAsReadOnOpen }, set: { model.updateSetting("reading", "markAsReadOnOpen", $0) }))
                Toggle("Block remote images", isOn: Binding(get: { s.reading.blockRemoteImages }, set: { model.updateSetting("reading", "blockRemoteImages", $0) }))
            }
            Section("Linked accounts") {
                if model.accounts.isEmpty { Text("No mail accounts yet. Link them in the AuraMail web app.") }
                ForEach(model.accounts) { a in
                    HStack {
                        Circle().fill(Color(hex: a.color)).frame(width: 9, height: 9)
                        VStack(alignment: .leading) { Text(a.title); Text(a.email).font(.caption).foregroundStyle(.secondary) }
                    }
                }
            }
            Section("Signed in") {
                LabeledContent("User", value: model.user.map { "\($0.name) · \($0.email)" } ?? "—")
                LabeledContent("Server", value: model.api.serverURL)
                Text("Mail is loaded live from your server and never saved on this Mac. Only your sign-in token is kept.")
                    .font(.caption).foregroundStyle(.secondary)
                Button("Sign Out") { model.logout() }.disabled(model.phase != .signedIn)
            }
        }
        .formStyle(.grouped)
        .frame(width: 480, height: 520)
    }
}
