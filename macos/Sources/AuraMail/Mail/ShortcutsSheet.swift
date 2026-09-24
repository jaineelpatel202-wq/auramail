import SwiftUI

/// Every keyboard shortcut in one place (⌘/ or Help → Keyboard Shortcuts).
///
/// The single-key ones — u to toggle read, s to flag, e to archive — are the fastest way to work through a full
/// inbox, and they were previously documented only in a comment at the top of MailShortcuts.swift. A shortcut
/// nobody can find is a shortcut nobody uses.
struct ShortcutsSheet: View {
    @Environment(\.aura) private var t
    @Environment(\.dismiss) private var dismiss

    struct Item: Identifiable {
        let keys: [String]
        let what: String
        var id: String { keys.joined() + what }
    }

    struct Group: Identifiable {
        let title: String
        let note: String?
        let items: [Item]
        var id: String { title }
    }

    /// Kept in step with MailShortcuts.handle(_:) and the CommandMenus in AuraMailApp.
    static let groups: [Group] = [
        Group(title: "In the message list", note: "Single keys — no modifier. They do nothing while you are typing.", items: [
            Item(keys: ["J"], what: "Next conversation"),
            Item(keys: ["K"], what: "Previous conversation"),
            Item(keys: ["↩"], what: "Open the selected conversation"),
            Item(keys: ["U"], what: "Mark as read / unread"),
            Item(keys: ["S"], what: "Flag / unflag"),
            Item(keys: ["E"], what: "Archive"),
            Item(keys: ["⌫"], what: "Move to Trash (delete for good in Trash or Junk)"),
            Item(keys: ["X"], what: "Tick the conversation, to act on several at once"),
            Item(keys: ["L"], what: "Labels"),
            Item(keys: ["/"], what: "Search"),
            Item(keys: ["⎋"], what: "Close the open file, then the selection, then the conversation"),
        ]),
        Group(title: "Replying", note: nil, items: [
            Item(keys: ["R"], what: "Reply"),
            Item(keys: ["A"], what: "Reply all"),
            Item(keys: ["F"], what: "Forward"),
            Item(keys: ["⇧", "⌘", "R"], what: "Reply to the open conversation"),
        ]),
        Group(title: "Writing", note: nil, items: [
            Item(keys: ["⌘", "N"], what: "New email"),
            Item(keys: ["⇧", "⌘", "N"], what: "New meeting"),
            Item(keys: ["⌘", "↩"], what: "Send"),
            Item(keys: ["⌘", "K"], what: "Insert a link"),
        ]),
        Group(title: "Getting around", note: nil, items: [
            Item(keys: ["⌘", "1"], what: "…through ⌘9 — jump to a mailbox"),
            Item(keys: ["⌥", "⌘", "1"], what: "…through ⌥⌘7 — Mail, Calendar, Dashboard, Ask AI, Contacts, Notifications, Status"),
            Item(keys: ["⌘", "R"], what: "Check for new mail"),
            Item(keys: ["⌘", ","], what: "Settings"),
            Item(keys: ["⌘", "/"], what: "This list"),
        ]),
    ]

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text("Keyboard shortcuts").auraFont(15, .semibold).foregroundStyle(.ink)
                Spacer()
                Button("Done") { dismiss() }.auraButton(.secondary, .small).keyboardShortcut(.defaultAction)
            }
            .padding(.horizontal, 18).padding(.vertical, 13)
            Divider()
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    ForEach(Self.groups) { g in
                        VStack(alignment: .leading, spacing: 7) {
                            Text(g.title.uppercased()).auraFont(10.5, .bold).foregroundStyle(.ink3)
                            if let note = g.note { Text(note).auraFont(12).foregroundStyle(.ink2) }
                            VStack(spacing: 0) {
                                ForEach(Array(g.items.enumerated()), id: \.element.id) { i, item in
                                    HStack(alignment: .firstTextBaseline, spacing: 12) {
                                        HStack(spacing: 3) {
                                            ForEach(item.keys, id: \.self) { KeyCap(key: $0) }
                                        }
                                        .frame(width: 92, alignment: .leading)
                                        Text(item.what).auraFont(13).foregroundStyle(.ink)
                                            .fixedSize(horizontal: false, vertical: true)
                                        Spacer(minLength: 0)
                                    }
                                    .padding(.vertical, 6).padding(.horizontal, 12)
                                    .background(i.isMultiple(of: 2) ? Color.clear : Color.wash)
                                }
                            }
                            .background(Color.wash.opacity(0.5), in: RoundedRectangle(cornerRadius: t.solid ? 6 : 12))
                            .overlay(RoundedRectangle(cornerRadius: t.solid ? 6 : 12).strokeBorder(Color.hairline))
                        }
                    }
                }
                .padding(18)
            }
        }
        .frame(width: 560, height: 620)
        .background(t.solid ? Color.solidPanel : Color.glassStrong)
    }
}

/// One key, drawn like a key.
private struct KeyCap: View {
    let key: String
    var body: some View {
        Text(key)
            .auraFont(11.5, .semibold, design: .rounded)
            .foregroundStyle(.ink)
            .frame(minWidth: 20)
            .padding(.horizontal, 5).padding(.vertical, 2.5)
            .background(Color.glassStrong, in: RoundedRectangle(cornerRadius: 5))
            .overlay(RoundedRectangle(cornerRadius: 5).strokeBorder(Color.inputBorder))
    }
}
