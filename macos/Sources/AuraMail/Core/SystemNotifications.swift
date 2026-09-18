import Foundation
import AppKit
import UserNotifications

/// Posts macOS notifications for new mail and failed sends (SSE `notification:new`) while AuraMail runs,
/// following the account's notification settings. Clicking one opens the conversation.
@MainActor
final class SystemNotifications: NSObject, UNUserNotificationCenterDelegate {
    static let shared = SystemNotifications()
    private weak var model: AppModel?
    private var authorized: Bool?

    /// UserNotifications needs a real app bundle; the bare debug binary has none, so fall back to in-app toasts.
    private var available: Bool { Bundle.main.bundleIdentifier != nil && Bundle.main.bundleURL.pathExtension == "app" }

    func configure(_ model: AppModel) {
        self.model = model
        guard available else { return }
        UNUserNotificationCenter.current().delegate = self
    }

    private func ensureAuthorized() async -> Bool {
        if let authorized { return authorized }
        let ok = (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])) ?? false
        authorized = ok
        return ok
    }

    func post(_ n: AppNotification, model: AppModel) {
        let s = model.settings.notifications
        guard s.enabled, n.type == "new_mail" || n.type == "send_failed" else { return }
        // “Show alerts while AuraMail is open” off: the in-app toast is enough when the app is in front.
        if NSApp.isActive && !s.showWhileOpen && n.type == "new_mail" { return }
        #if DEBUG
        FileHandle.standardError.write(Data("[notify] \(n.type) “\(s.showPreview ? n.title : "New email")” thread=\(n.threadId ?? "-") sound=\(s.sound) system=\(available)\n".utf8))
        #endif
        guard available else { return }
        Task {
            guard await ensureAuthorized() else { return }
            let c = UNMutableNotificationContent()
            if n.type == "send_failed" {
                c.title = n.title.isEmpty ? "Couldn’t send your email" : n.title
                c.body = n.body
            } else if s.showPreview {
                c.title = n.title
                c.body = n.body
            } else {
                c.title = "New email"
                c.body = "Open AuraMail to read it."
            }
            if s.sound { c.sound = .default }
            c.userInfo = ["threadId": n.threadId ?? "", "notificationId": n.id, "type": n.type]
            c.threadIdentifier = n.threadId ?? n.type
            try? await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: n.id, content: c, trigger: nil))
        }
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        let info = response.notification.request.content.userInfo
        let threadId = info["threadId"] as? String ?? ""
        let type = info["type"] as? String ?? ""
        let nid = info["notificationId"] as? String
        await MainActor.run {
            guard let model = self.model else { return }
            NSApp.activate(ignoringOtherApps: true)
            model.showMainWindow()
            model.area = .mail
            if type == "send_failed" { model.open(.outbox) }
            else if !threadId.isEmpty { model.selectedThread = threadId }
            if let nid { Task { try? await model.api.markNotificationRead(nid) } }
        }
    }
}
