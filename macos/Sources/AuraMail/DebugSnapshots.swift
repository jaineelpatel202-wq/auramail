#if DEBUG
import AppKit

/// Debug builds only: when AURAMAIL_SNAPSHOT_DIR is set, walk a few screens and save PNGs of the app's own window.
/// Used for automated visual checks; compiled out of release builds.
@MainActor
enum DebugSnapshots {
    static func start(_ model: AppModel) {
        guard let dir = ProcessInfo.processInfo.environment["AURAMAIL_SNAPSHOT_DIR"] else { return }
        Task {
            try? await Task.sleep(for: .seconds(5))
            save(dir, "1-inbox")
            if let first = model.threads.first { model.selectedThread = first.threadId }
            try? await Task.sleep(for: .seconds(4))
            save(dir, "2-thread")
            model.compose = ComposeDraft()
            try? await Task.sleep(for: .seconds(2))
            save(dir, "3-compose")
            model.compose = nil
            if let t = model.threads.first(where: { $0.hasAttachments }) { model.selectedThread = t.threadId }
            try? await Task.sleep(for: .seconds(4))
            save(dir, "5-attachments")
            if ProcessInfo.processInfo.environment["AURAMAIL_TEST_SEND"] != nil, let acct = model.accounts.first {
                do {
                    try await model.send(SendRequest(accountId: acct.id, to: [Address(name: "Sam", address: "sam@aura.test")], cc: [], bcc: [],
                                                     subject: "Hello from AuraMail for Mac", html: "<div>Sent by the native Mac app.</div>",
                                                     text: "Sent by the native Mac app.", mode: "new", relatedMessageId: nil, attachments: []))
                    print("SEND OK")
                } catch { print("SEND FAILED", error) }
                try? await Task.sleep(for: .seconds(1))
                save(dir, "6-sent-toast")
            }
            model.settings.appearance.mode = "dark"
            try? await Task.sleep(for: .seconds(2))
            save(dir, "4-dark")
            NSApp.terminate(nil)
        }
    }

    private static func save(_ dir: String, _ name: String) {
        for (i, w) in NSApp.windows.enumerated() where w.isVisible {
            guard let view = w.contentView?.superview ?? w.contentView, let rep = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { continue }
            view.cacheDisplay(in: view.bounds, to: rep)
            try? rep.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: "\(dir)/\(name)-\(i).png"))
        }
    }
}
#endif
