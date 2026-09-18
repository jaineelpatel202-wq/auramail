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
                .auraTheme(model.settings.appearance)
                .frame(minWidth: 1020, minHeight: 640)
                .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in model.onForeground() }
        }
        .windowStyle(.hiddenTitleBar)
        .defaultSize(width: 1320, height: 840)
        .commands {
            CommandGroup(replacing: .newItem) {
                Button("New Email") { model.area = .mail; model.compose = ComposeDraft() }.keyboardShortcut("n").disabled(model.phase != .signedIn)
            }
            CommandMenu("Go") {
                ForEach(Array([AppArea.mail, .dashboard, .ask, .contacts, .notifications, .status].enumerated()), id: \.offset) { i, area in
                    Button(area.title) { model.area = area }.keyboardShortcut(KeyEquivalent(Character("\(i + 1)")), modifiers: [.command, .option])
                        .disabled(model.phase != .signedIn)
                }
            }
            CommandMenu("Mailbox") {
                Button("Refresh") { model.refresh() }.keyboardShortcut("r").disabled(model.phase != .signedIn)
                Divider()
                ForEach(Array(AppModel.unified.prefix(9).enumerated()), id: \.offset) { i, box in
                    Button(box.1) { model.area = .mail; model.open(.unified(box.0)) }.keyboardShortcut(KeyEquivalent(Character("\(i + 1)")), modifiers: .command)
                }
                Divider()
                Button("Sign Out") { model.logout() }.disabled(model.phase != .signedIn)
            }
        }

        Settings {
            SettingsRootView()
                .environment(model)
                .auraTheme(model.settings.appearance)
        }
        .windowResizability(.contentMinSize)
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
    @Environment(\.aura) private var t

    var body: some View {
        Group {
            switch model.phase {
            case .loading:
                ZStack {
                    AuraBackdrop().ignoresSafeArea()
                    if let e = model.bootError {
                        VStack(spacing: 4) {
                            ErrorState(title: "Can’t reach your AuraMail server", message: e) { model.boot() }
                            Button("Sign in to another server") { model.api.clearSession(); model.phase = .signedOut }
                                .buttonStyle(.plain).auraFont(12.5, .medium).foregroundStyle(t.accentText).padding(.bottom, 22)
                        }
                        .frame(width: 440).glass(22)
                    } else {
                        VStack(spacing: 14) {
                            AppIconView(size: 64)
                            ProgressView().controlSize(.small)
                        }
                    }
                }
                .background(WindowChrome(hideTitle: true))
            case .setup: SetupView()
            case .signedOut: LoginView()
            case .signedIn: if model.locked { LockView() } else { MainView() }
            }
        }
        .animation(t.spring, value: model.phase)
    }
}
