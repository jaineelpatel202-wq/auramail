#if DEBUG
import AppKit
import SwiftUI
import WebKit

/// Debug builds only: when AURAMAIL_SNAPSHOT_DIR is set, walk the app's screens and save PNGs of its own windows
/// (no Screen Recording permission needed). AURAMAIL_SNAPSHOT_SET limits the walk: main, settings, sheets, dark or all (default).
/// AURAMAIL_SNAPSHOT_SURFACE ("glass" / "solid") and AURAMAIL_SNAPSHOT_DARK force an appearance for the whole run.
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
            forced = model
            forcedSurface = env["AURAMAIL_SNAPSHOT_SURFACE"]
            forcedDark = env["AURAMAIL_SNAPSHOT_DARK"] != nil
            await applyForced()

            if model.phase != .signedIn {
                await save(dir, "0-signed-out", main: true)
                if want("shortcuts") {
                    model.shortcutsOpen = true
                    try? await Task.sleep(for: .seconds(1.2))
                    await save(dir, "0-shortcuts", main: true)
                }
                NSApp.terminate(nil)
                return
            }

            if let ids = env["AURAMAIL_SNAPSHOT_THREADS"] {
                // Open each thread id and capture it, then again after pressing Load images (remote blocking on, locally only).
                model.settings.reading.blockRemoteImages = true
                mainWindow?.setFrame(NSRect(x: 60, y: 60, width: 1320, height: 840), display: true)
                for (i, id) in ids.split(separator: ",").enumerated() {
                    model.area = .mail
                    model.settings.reading.blockRemoteImages = true   // local only; re-applied since settings refresh from the server
                    model.selectedThread = String(id)
                    try? await Task.sleep(for: .seconds(3.5))
                    await save(dir, "t\(i)-thread", main: true)
                    if env["AURAMAIL_KILL_RENDERER"] != nil && i == 0 {
                        // Ask the test script to SIGKILL the visible bodies' WebContent processes, as macOS does under
                        // memory pressure, then check this email and every later one still renders.
                        let pids = Set(EmailWebView.live.allObjects.filter { $0.window != nil }.map(rendererPID)).filter { $0 > 0 }
                        FileHandle.standardError.write(Data("[kill-now] \(pids.map(String.init).joined(separator: " "))\n".utf8))
                        try? await Task.sleep(for: .seconds(6))
                        await save(dir, "t\(i)-after-renderer-killed", main: true)
                    }
                    model.debugAction = "load-images"
                    try? await Task.sleep(for: .seconds(3))
                    await save(dir, "t\(i)-thread-images", main: true)
                    model.debugAction = nil
                }
            }
            if want("p2") { await walkPhase2(model, dir) }
            if want("p3") { await walkPhase3(model, dir, suffix: "") }
            if want("p3dark") {
                model.settings.appearance.mode = "dark"
                try? await Task.sleep(for: .seconds(1.5))
                await walkPhase3(model, dir, suffix: "-dark")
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
        await save(dir, "m1-inbox\(suffix)", main: true)
        if let first = model.threads.first { model.selectedThread = first.threadId }
        try? await Task.sleep(for: .seconds(3))
        await save(dir, "m2-thread\(suffix)", main: true)
        model.area = .dashboard
        try? await Task.sleep(for: .seconds(3))
        await save(dir, "m3-dashboard\(suffix)", main: true)
        if short { model.area = .mail; return }
        if let w = mainWindow, let scroll = findScroll(w.contentView) {
            scroll.contentView.scroll(to: NSPoint(x: 0, y: 900)); scroll.reflectScrolledClipView(scroll.contentView)
            try? await Task.sleep(for: .seconds(1))
            await save(dir, "m4-dashboard-lower", main: true)
        }
        model.area = .ask
        try? await Task.sleep(for: .seconds(1))
        await save(dir, "m5-placeholder", main: true)
        model.area = .mail
        model.compose = ComposeDraft()
        try? await Task.sleep(for: .seconds(2))
        await save(dir, "m6-compose", main: true)
        model.compose = nil
        try? await Task.sleep(for: .seconds(1))
    }

    /// Phase 3 areas: Ask AI (asks a real question), Contacts, Notifications, Status, Advanced search.
    private static func walkPhase3(_ model: AppModel, _ dir: String, suffix: String) async {
        closeSettings()
        mainWindow?.setFrame(NSRect(x: 60, y: 60, width: 1320, height: 840), display: true)
        model.area = .ask
        try? await Task.sleep(for: .seconds(2))
        if suffix.isEmpty { await save(dir, "q0-ask-empty", main: true) }
        model.debugAction = "ask-demo"
        try? await Task.sleep(for: .seconds(8))
        model.debugAction = nil
        if !suffix.isEmpty { model.settings.appearance.mode = "dark"; try? await Task.sleep(for: .seconds(0.8)) }   // settings may have refreshed from the server
        await save(dir, "q1-ask\(suffix)", main: true)
        model.area = .contacts
        try? await Task.sleep(for: .seconds(2.5))
        model.debugAction = "contact-first"
        try? await Task.sleep(for: .seconds(1.5))
        model.debugAction = nil
        if !suffix.isEmpty { model.settings.appearance.mode = "dark"; try? await Task.sleep(for: .seconds(0.8)) }   // settings may have refreshed from the server
        await save(dir, "q2-contacts\(suffix)", main: true)
        model.area = .notifications
        try? await Task.sleep(for: .seconds(2))
        if !suffix.isEmpty { model.settings.appearance.mode = "dark"; try? await Task.sleep(for: .seconds(0.8)) }   // settings may have refreshed from the server
        await save(dir, "q3-notifications\(suffix)", main: true)
        model.area = .status
        try? await Task.sleep(for: .seconds(2))
        if !suffix.isEmpty { model.settings.appearance.mode = "dark"; try? await Task.sleep(for: .seconds(0.8)) }   // settings may have refreshed from the server
        await save(dir, "q4-status\(suffix)", main: true)
        model.area = .mail
        model.open(.unified("inbox"))
        model.showAdvancedSearch = true
        model.searchFilters.hasAttachment = true
        model.searchText = "budget"
        model.runSearch()
        try? await Task.sleep(for: .seconds(3))
        if let first = model.searchResults?.first { model.selectedThread = first.threadId }
        try? await Task.sleep(for: .seconds(3))
        if !suffix.isEmpty { model.settings.appearance.mode = "dark"; try? await Task.sleep(for: .seconds(0.8)) }   // settings may have refreshed from the server
        await save(dir, "q5-search\(suffix)", main: true)
        model.searchText = ""; model.searchFilters = SearchFilters(); model.showAdvancedSearch = false; model.searchResults = nil
    }

    /// Phase 2 screens: categories, multi-select, AI assist, event card, outbox, server drafts, composer + AI, divert log.
    private static func walkPhase2(_ model: AppModel, _ dir: String) async {
        let env = ProcessInfo.processInfo.environment
        closeSettings()
        mainWindow?.setFrame(NSRect(x: 60, y: 60, width: 1320, height: 840), display: true)
        model.area = .mail
        model.open(.unified("inbox"))
        try? await Task.sleep(for: .seconds(2.5))
        model.checked = Set(model.threads.prefix(3).map(\.threadId))
        try? await Task.sleep(for: .seconds(1))
        await save(dir, "p1-multiselect", main: true)
        model.checked = []
        if let t = env["AURAMAIL_P2_AI_THREAD"] {
            model.selectedThread = t
            try? await Task.sleep(for: .seconds(4))
            model.debugAction = "summarize"
            try? await Task.sleep(for: .seconds(5))
            model.debugAction = nil
            await save(dir, "p2-ai-summary", main: true)
        }
        if let t = env["AURAMAIL_P2_EVENT_THREAD"] {
            model.selectedThread = t
            try? await Task.sleep(for: .seconds(6))
            await save(dir, "p3-event", main: true)
        }
        model.setCategory("promotions")
        try? await Task.sleep(for: .seconds(2.5))
        await save(dir, "p4-category", main: true)
        model.setCategory(nil)
        model.open(.outbox)
        try? await Task.sleep(for: .seconds(2))
        await save(dir, "p5-outbox", main: true)
        model.open(.unified("drafts"))
        try? await Task.sleep(for: .seconds(2.5))
        await save(dir, "p6-drafts", main: true)
        var d = ComposeDraft(to: [Address(name: "Priya Shah", address: "priya@acme-corp.com")], subject: "Design review follow-up")
        d.initialHtml = "<p>Hi Priya,</p><p>Thanks for the <b>review notes</b>. Two quick points:</p><ul><li>Onboarding flow by Thursday</li><li>New icons next week</li></ul>"
        d.aiInstruction = ""
        model.compose = d
        try? await Task.sleep(for: .seconds(3))
        await save(dir, "p7-compose-ai", main: true)
        model.compose = nil
        try? await Task.sleep(for: .seconds(1))
        openSettings()
        try? await Task.sleep(for: .seconds(1.5))
        settingsWindow?.setFrame(NSRect(x: 100, y: 80, width: 1040, height: 780), display: true)
        model.settingsSection = .filters
        try? await Task.sleep(for: .seconds(2))
        model.debugAction = "divert-log"
        try? await Task.sleep(for: .seconds(2.5))
        await save(dir, "p8-divert-log", main: false)
        model.debugAction = "dismiss"
        try? await Task.sleep(for: .seconds(1))
        model.debugAction = nil
        model.settingsSection = .notifications
        try? await Task.sleep(for: .seconds(1.5))
        await save(dir, "p9-notification-settings", main: false)
    }

    private static func walkSettings(_ model: AppModel, _ dir: String, suffix: String, only: [SettingsSection]? = nil) async {
        openSettings()
        try? await Task.sleep(for: .seconds(2))
        settingsWindow?.setFrame(NSRect(x: 100, y: 80, width: 1040, height: 780), display: true)
        for (i, s) in (only ?? SettingsSection.allCases).enumerated() {
            model.settingsSection = s
            try? await Task.sleep(for: .seconds(s == .ai || s == .integrations || s == .filters || s == .security || s == .users ? 2.5 : 1.3))
            await save(dir, "s\(String(format: "%02d", i))-\(s.rawValue)\(suffix)", main: false)
            if s == .accounts, suffix.isEmpty {
                model.debugAction = "expand-account"
                try? await Task.sleep(for: .seconds(1.5))
                await save(dir, "s\(String(format: "%02d", i))-accounts-expanded", main: false)
                model.debugAction = "folders-tab"
                try? await Task.sleep(for: .seconds(1.2))
                await save(dir, "s\(String(format: "%02d", i))-accounts-folders", main: false)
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
            await save(dir, name, main: false)
            if action == "wizard" {
                model.debugAction = "wizard-custom"
                try? await Task.sleep(for: .seconds(1.5))
                await save(dir, "x1-wizard-details", main: false)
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

    /// Waits until every email body has finished loading (bounded), then returns each visible body's own WebKit
    /// snapshot — produced by the out-of-process renderer, unlike cacheDisplay, which can't read WebKit's layer.
    private static func bodySnapshots() async -> [(WKWebView, NSImage?, Int)] {
        for _ in 0..<40 where EmailWebView.live.allObjects.contains(where: { $0.isLoading }) { try? await Task.sleep(for: .milliseconds(250)) }
        var out: [(WKWebView, NSImage?, Int)] = []
        for w in EmailWebView.live.allObjects where w.window != nil && w.bounds.width > 0 {
            let image: NSImage? = await withCheckedContinuation { cont in
                var done = false
                w.takeSnapshot(with: nil) { img, _ in if !done { done = true; cont.resume(returning: img) } }
                DispatchQueue.main.asyncAfter(deadline: .now() + 3) { if !done { done = true; cont.resume(returning: nil) } }
            }
            let chars: Int = await withCheckedContinuation { cont in
                var done = false
                w.evaluateJavaScript("document.body ? document.body.innerText.trim().length : -1") { v, _ in if !done { done = true; cont.resume(returning: v as? Int ?? -2) } }
                DispatchQueue.main.asyncAfter(deadline: .now() + 3) { if !done { done = true; cont.resume(returning: -3) } }
            }
            out.append((w, image, chars))
        }
        return out
    }

    /// An appearance forced from the environment for the whole run. The app refreshes its settings from the server
    /// as it goes, which would otherwise put the saved appearance back between captures.
    private static weak var forced: AppModel?
    private static var forcedSurface: String?
    private static var forcedDark = false

    private static func applyForced() async {
        if let model = forced {
            if let forcedSurface { model.settings.appearance.surface = forcedSurface }
            if forcedDark { model.settings.appearance.mode = "dark" }
        }
        try? await Task.sleep(for: .seconds(1))
    }

    private static func save(_ dir: String, _ name: String, main: Bool) async {
        await applyForced()
        let bodies = await bodySnapshots()
        guard let w = main ? mainWindow : settingsWindow ?? mainWindow else { return }
        // Include an attached sheet if one is showing.
        let target = w.attachedSheet ?? w
        guard let view = target.contentView?.superview ?? target.contentView, let rep = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { return }
        view.cacheDisplay(in: view.bounds, to: rep)
        // Paint each email body's real rendered pixels over its place in the window capture.
        if let ctx = NSGraphicsContext(bitmapImageRep: rep) {
            NSGraphicsContext.saveGraphicsState()
            NSGraphicsContext.current = ctx
            for (web, image, chars) in bodies where web.window === target {
                FileHandle.standardError.write(Data("[snapshot \(name)] body text chars=\(chars) rendered=\(image != nil)\n".utf8))
                guard let image else { continue }
                var r = web.convert(web.bounds, to: nil)          // window coordinates (origin bottom-left)
                r = view.convert(r, from: nil)
                if view.isFlipped { r.origin.y = view.bounds.height - r.maxY }
                image.draw(in: view.isFlipped ? NSRect(x: r.minX, y: r.minY, width: r.width, height: r.height) : r)
            }
            NSGraphicsContext.restoreGraphicsState()
        }
        try? rep.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: "\(dir)/\(name).png"))
    }
}
#endif
