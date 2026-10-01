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
                .auraTheme(model.appearance)
                .frame(minWidth: 1020, minHeight: 640)
                .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in model.onForeground() }
        }
        .windowStyle(.hiddenTitleBar)
        .defaultSize(width: 1320, height: 840)

        /*
         * The composer is its own window, so it can be moved.
         *
         * It was a sheet, and a sheet is pinned to the middle of the window that owns it: you cannot drag it,
         * cannot put it beside the message you are answering, and cannot see anything else while it is up. Every
         * desktop mail client has opened compose in a window for thirty years, and this is that — draggable,
         * resizable, and with the mailbox still readable behind it.
         */
        Window("New Email", id: "composer") {
            ComposerWindowHost()
                .environment(model)
                .auraTheme(model.appearance)
                .frame(minWidth: 620, minHeight: 460)
        }
        .defaultSize(width: 760, height: 620)
        .defaultPosition(.center)
        .keyboardShortcut(nil)
        .commands {
            CommandGroup(replacing: .newItem) {
                Button("New Email") { model.area = .mail; model.compose = ComposeDraft() }.keyboardShortcut("n").disabled(model.phase != .signedIn)
                Button("New Meeting…") { model.area = .mail; model.meeting = MeetingRequest() }
                    .keyboardShortcut("n", modifiers: [.command, .shift]).disabled(model.phase != .signedIn)
            }
            CommandMenu("Go") {
                ForEach(Array([AppArea.mail, .calendar, .dashboard, .ask, .contacts, .notifications, .status].enumerated()), id: \.offset) { i, area in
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
            CommandGroup(replacing: .help) {
                Button("Keyboard Shortcuts") { model.shortcutsOpen = true }
                    .keyboardShortcut("/", modifiers: .command)
                    .disabled(model.phase != .signedIn)
            }
        }

        MenuBarExtra(isInserted: Binding(get: { model.keepRunning && model.phase == .signedIn }, set: { _ in })) {
            MenuBarContent().environment(model)
        } label: {
            MenuBarLabel().environment(model)
        }

        Settings {
            SettingsRootView()
                .environment(model)
                .auraTheme(model.appearance)
        }
        .windowStyle(.hiddenTitleBar)
        .windowResizability(.contentMinSize)
    }
}

/// Menu bar item shown while AuraMail keeps running in the background.
struct MenuBarLabel: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openWindow) private var openWindow
    var body: some View {
        let unread = model.folders.filter { $0.specialUse == "inbox" }.reduce(0) { $0 + $1.unreadCount }
        Image(systemName: unread > 0 ? "envelope.badge.fill" : "envelope")
            .onAppear { model.openMainWindow = { openWindow(id: "main") } }
    }
}

struct MenuBarContent: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openWindow) private var openWindow
    var body: some View {
        let unread = model.folders.filter { $0.specialUse == "inbox" }.reduce(0) { $0 + $1.unreadCount }
        Text(unread == 0 ? "No unread email" : "\(unread) unread email\(unread == 1 ? "" : "s")")
        Divider()
        Button("Open AuraMail") { NSApp.activate(ignoringOtherApps: true); model.showMainWindow() }
        Button("New Email") { NSApp.activate(ignoringOtherApps: true); model.showMainWindow(); model.area = .mail; model.compose = ComposeDraft() }
        Divider()
        Button("Quit AuraMail") { NSApp.terminate(nil) }.keyboardShortcut("q")
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationDidFinishLaunching(_ notification: Notification) {
        TempFiles.wipe()
        NSApp.setActivationPolicy(.regular)
        NSApp.activate(ignoringOtherApps: true)
    }
    func applicationWillTerminate(_ notification: Notification) {
        TempFiles.wipe()
        // The engine holds IMAP connections; it goes when the app goes.
        Task { @MainActor in AppModel.shared?.sidecar.stop() }
    }
    /// With “Keep running in background” on, closing the window leaves AuraMail in the menu bar so notifications keep arriving.
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        !(UserDefaults.standard.object(forKey: "keepRunning") as? Bool ?? true)
    }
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
                        .frame(width: 440).glass(22, floating: true)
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
            case .secondFactor: SecondFactorView()
            case .signedIn: if model.locked { LockView() } else { MainView() }
            }
        }
        .animation(t.spring, value: model.phase)
    }
}
