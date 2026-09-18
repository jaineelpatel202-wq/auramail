#if DEBUG
import AppKit
import SwiftUI

/// Debug builds only: when AURAMAIL_SNAPSHOT_DIR is set, walk the app's screens and save PNGs of its own windows
/// (no Screen Recording permission needed). AURAMAIL_SNAPSHOT_SET limits the walk: main, settings, sheets, dark or all (default).
/// Appearance changes made here are local only — nothing is saved to the server. Compiled out of release builds.
@MainActor
enum DebugSnapshots {
    static func start(_ model: AppModel) {
        let env = ProcessInfo.processInfo.environment
        guard let dir = env["AURAMAIL_SNAPSHOT_DIR"] else { return }
        let set = env["AURAMAIL_SNAPSHOT_SET"] ?? "all"
        let want: (String) -> Bool = { set == "all" || set.split(separator: ",").contains(Substring($0)) }
        Task {
            try? await Task.sleep(for: .seconds(4))
            if let w = mainWindow { w.setFrame(NSRect(x: 60, y: 60, width: 1320, height: 840), display: true) }
            try? await Task.sleep(for: .seconds(1))

            if model.phase != .signedIn {
                save(dir, "0-signed-out", main: true)
                NSApp.terminate(nil)
                return
            }

            if want("main") { await walkMain(model, dir, suffix: "") }
            if want("settings") { await walkSettings(model, dir, suffix: "") }
            if want("sheets") { await walkSheets(model, dir) }
            if want("dark") {
                model.settings.appearance.mode = "dark"
                try? await Task.sleep(for: .seconds(1.5))
                await walkMain(model, dir, suffix: "-dark", short: true)
                await walkSettings(model, dir, suffix: "-dark", only: [.appearance, .accounts, .ai, .filters, .integrations, .labels])
            }
            NSApp.terminate(nil)
        }
    }

    private static func walkMain(_ model: AppModel, _ dir: String, suffix: String, short: Bool = false) async {
        closeSettings()
        model.area = .mail
        try? await Task.sleep(for: .seconds(2.5))
        save(dir, "m1-inbox\(suffix)", main: true)
        if let first = model.threads.first { model.selectedThread = first.threadId }
        try? await Task.sleep(for: .seconds(3))
        save(dir, "m2-thread\(suffix)", main: true)
        model.area = .dashboard
        try? await Task.sleep(for: .seconds(3))
        save(dir, "m3-dashboard\(suffix)", main: true)
        if short { model.area = .mail; return }
        if let w = mainWindow, let scroll = findScroll(w.contentView) {
            scroll.contentView.scroll(to: NSPoint(x: 0, y: 900)); scroll.reflectScrolledClipView(scroll.contentView)
            try? await Task.sleep(for: .seconds(1))
            save(dir, "m4-dashboard-lower", main: true)
        }
        model.area = .ask
        try? await Task.sleep(for: .seconds(1))
        save(dir, "m5-placeholder", main: true)
        model.area = .mail
        model.compose = ComposeDraft()
        try? await Task.sleep(for: .seconds(2))
        save(dir, "m6-compose", main: true)
        model.compose = nil
        try? await Task.sleep(for: .seconds(1))
    }

    private static func walkSettings(_ model: AppModel, _ dir: String, suffix: String, only: [SettingsSection]? = nil) async {
        openSettings()
        try? await Task.sleep(for: .seconds(2))
        settingsWindow?.setFrame(NSRect(x: 100, y: 80, width: 1040, height: 780), display: true)
        for (i, s) in (only ?? SettingsSection.allCases).enumerated() {
            model.settingsSection = s
            try? await Task.sleep(for: .seconds(s == .ai || s == .integrations || s == .filters || s == .security || s == .users ? 2.5 : 1.3))
            save(dir, "s\(String(format: "%02d", i))-\(s.rawValue)\(suffix)", main: false)
            if s == .accounts, suffix.isEmpty {
                model.debugAction = "expand-account"
                try? await Task.sleep(for: .seconds(1.5))
                save(dir, "s\(String(format: "%02d", i))-accounts-expanded", main: false)
                model.debugAction = "folders-tab"
                try? await Task.sleep(for: .seconds(1.2))
                save(dir, "s\(String(format: "%02d", i))-accounts-folders", main: false)
                model.debugAction = nil
            }
        }
    }

    private static func walkSheets(_ model: AppModel, _ dir: String) async {
        openSettings()
        try? await Task.sleep(for: .seconds(1.5))
        for (section, action, name) in [(SettingsSection.accounts, "wizard", "x1-wizard"), (.filters, "new-filter", "x2-filter-builder"),
                                        (.signatures, "new-signature", "x3-signature-editor"), (.labels, "new-label", "x4-label-editor")] {
            model.settingsSection = section
            try? await Task.sleep(for: .seconds(1.5))
            model.debugAction = action
            try? await Task.sleep(for: .seconds(2.5))
            save(dir, name, main: false)
            if action == "wizard" {
                model.debugAction = "wizard-custom"
                try? await Task.sleep(for: .seconds(1.5))
                save(dir, "x1-wizard-details", main: false)
            }
            model.debugAction = "dismiss"
            try? await Task.sleep(for: .seconds(1))
            settingsWindow?.attachedSheet.map { settingsWindow?.endSheet($0) }
            model.debugAction = nil
            try? await Task.sleep(for: .seconds(1))
        }
    }

    /* ───────── Windows ───────── */

    private static var mainWindow: NSWindow? { NSApp.windows.first { $0.isVisible && !$0.title.contains("Settings") && $0.contentView != nil && $0.frame.width > 600 } }
    private static var settingsWindow: NSWindow? { NSApp.windows.first { $0.isVisible && ($0.title.contains("Settings") || $0.identifier?.rawValue.contains("Settings") == true) } }

    private static func openSettings() {
        guard settingsWindow == nil else { return }
        // Use the app menu's “Settings…” (⌘,) item — the same path a person takes.
        let items = NSApp.mainMenu?.items.first?.submenu?.items ?? []
        if let item = items.first(where: { $0.keyEquivalent == "," }), let action = item.action {
            NSApp.sendAction(action, to: item.target, from: item)
        } else {
            NSApp.sendAction(Selector(("showSettingsWindow:")), to: nil, from: nil)
        }
        print("windows:", NSApp.windows.map { "\($0.title)|\($0.identifier?.rawValue ?? "")|\($0.isVisible)" })
    }

    private static func closeSettings() { settingsWindow?.close() }

    /// The widest scroll view in the window (the page content, not the sidebar).
    private static func findScroll(_ v: NSView?) -> NSScrollView? {
        var best: NSScrollView?
        func walk(_ v: NSView) {
            if let s = v as? NSScrollView, s.frame.height > 300, s.frame.width > (best?.frame.width ?? 0) { best = s }
            v.subviews.forEach(walk)
        }
        if let v { walk(v) }
        return best
    }

    private static func save(_ dir: String, _ name: String, main: Bool) {
        guard let w = main ? mainWindow : settingsWindow ?? mainWindow else { return }
        // Include an attached sheet if one is showing.
        let target = w.attachedSheet ?? w
        guard let view = target.contentView?.superview ?? target.contentView, let rep = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { return }
        view.cacheDisplay(in: view.bounds, to: rep)
        try? rep.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: "\(dir)/\(name).png"))
    }
}
#endif
