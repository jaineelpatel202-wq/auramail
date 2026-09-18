import SwiftUI
import UniformTypeIdentifiers

/// Notifications centre (web features/notifications): history, mark read, read all, clear. Live via SSE.
struct NotificationsView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var t
    @State private var unreadOnly = false
    @State private var confirm: ConfirmRequest?

    var body: some View {
        let items = model.notificationItems.filter { !unreadOnly || !$0.isRead }
        VStack(spacing: 0) {
            HStack(alignment: .firstTextBaseline) {
                VStack(alignment: .leading, spacing: 1) {
                    Text("Notifications").auraFont(20, .bold)
                    Text(model.unreadNotifications == 0 ? "You’re all caught up" : "\(model.unreadNotifications) unread").auraFont(12).foregroundStyle(.ink2)
                }
                Spacer()
                Segmented(options: [.init(value: false, label: "All"), .init(value: true, label: "Unread")], selection: unreadOnly, small: true) { unreadOnly = $0 }
                Button { Task { try? await model.api.markAllNotificationsRead(); model.loadNotifications() } } label: { Label("Mark all read", systemImage: "checkmark.circle") }
                    .auraButton(.secondary, .small).disabled(model.unreadNotifications == 0)
                Button { askClear() } label: { Label("Clear", systemImage: "trash") }.auraButton(.ghost, .small).disabled(model.notificationItems.isEmpty)
                IconButton(symbol: "arrow.clockwise", help: "Refresh") { model.loadNotifications() }
            }
            .padding(.horizontal, 20).padding(.top, 36).padding(.bottom, 12)
            Rectangle().fill(Color.hairline).frame(height: 1)
            if items.isEmpty {
                EmptyState(symbol: "bell.slash", title: unreadOnly ? "No unread notifications" : "No notifications",
                           message: "New mail, calendar suggestions and delivery problems show up here.").frame(maxHeight: .infinity)
            } else {
                ScrollView {
                    LazyVStack(spacing: 4) { ForEach(items) { NotificationRow(n: $0) } }
                        .padding(10).frame(maxWidth: 820).frame(maxWidth: .infinity)
                }
            }
        }
        .glass(20)
        .confirmation($confirm)
        .task { model.loadNotifications() }
    }

    private func askClear() {
        confirm = ConfirmRequest(title: "Clear all notifications?", message: "Your notification history is removed. Emails are not affected.", confirmLabel: "Clear", destructive: true) {
            Task { try? await model.api.clearNotifications(); model.loadNotifications() }
        }
    }
}

private struct NotificationRow: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var t
    let n: AppNotification

    var body: some View {
        let (symbol, color): (String, Color) = {
            switch n.type {
            case "new_mail": return ("envelope.fill", t.accent)
            case "calendar": return ("calendar", .danger)
            case "send_failed": return ("exclamationmark.triangle.fill", .danger)
            default: return ("info.circle.fill", .info)
            }
        }()
        HoverRow { hover in
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: symbol).auraFont(14).foregroundStyle(color).frame(width: 34, height: 34).background(color.opacity(0.13), in: Circle())
                VStack(alignment: .leading, spacing: 3) {
                    HStack {
                        Text(n.title).auraFont(13.5, n.isRead ? .medium : .bold).foregroundStyle(.ink).lineLimit(1)
                        Spacer()
                        Text(timeAgo(n.createdAt)).auraFont(11.5).foregroundStyle(.ink3)
                        if !n.isRead { Circle().fill(t.accent).frame(width: 8, height: 8) }
                    }
                    Text(n.body).auraFont(12.5).foregroundStyle(.ink2).lineLimit(3).fixedSize(horizontal: false, vertical: true)
                    HStack(spacing: 8) {
                        if let ev = n.event { CalendarButtons(event: ev) }
                        if n.type == "send_failed" { Button("Open Outbox") { go() }.auraButton(.secondary, .small) }
                        Spacer()
                        if hover && !n.isRead { Button("Mark read") { markRead() }.buttonStyle(.plain).auraFont(12, .medium).foregroundStyle(t.accentText) }
                    }
                }
            }
            .padding(12)
            .background(n.isRead ? Color.clear : t.accentSoft.opacity(0.35), in: RoundedRectangle(cornerRadius: 12))
            .contentShape(Rectangle())
            .onTapGesture { go() }
        }
        .clipShape(RoundedRectangle(cornerRadius: 12))
    }

    private func markRead() {
        if let i = model.notificationItems.firstIndex(where: { $0.id == n.id }) { model.notificationItems[i].isRead = true }
        Task { try? await model.api.markNotificationRead(n.id) }
    }

    private func go() {
        if !n.isRead { markRead() }
        if n.type == "send_failed" { model.area = .mail; model.open(.outbox) }
        else if let tid = n.threadId { model.area = .mail; model.selectedThread = tid }
    }
}

/// Add-to-calendar buttons for a detected event (link fallback when the calendar isn't connected) and .ics download.
struct CalendarButtons: View {
    @Environment(AppModel.self) private var model
    let event: CalendarEventDraft
    @State private var busy: String?
    var body: some View {
        HStack(spacing: 6) {
            AsyncButton(title: "Add to Google Calendar", symbol: "calendar.badge.plus", kind: .primary, size: .small, busy: busy == "google") {
                busy = "google"; defer { busy = nil }
                do {
                    let connected = model.integrations?.google.connected == true
                    let r = try await model.api.createEvent(provider: connected ? "google" : "link", event: event)
                    if r.created { model.show("Added to Google Calendar") } else if let u = URL(string: r.templateUrl) { NSWorkspace.shared.open(u) }
                } catch { model.show(error.localizedDescription) }
            }
            AsyncButton(title: ".ics", symbol: "arrow.down.doc", size: .small, busy: busy == "ics") {
                busy = "ics"; defer { busy = nil }
                do {
                    let data = try await model.api.icsFile(event)
                    let panel = NSSavePanel()
                    panel.nameFieldStringValue = "event.ics"
                    panel.allowedContentTypes = [UTType(filenameExtension: "ics") ?? .data]
                    guard panel.runModal() == .OK, let url = panel.url else { return }
                    try Quarantine.write(data, to: url)
                } catch { model.show(error.localizedDescription) }
            }
        }
    }
}
