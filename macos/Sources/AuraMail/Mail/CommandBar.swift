import SwiftUI

/**
 The actions for the mail in front of you, always in the same place.

 They were spread across the conversation's own header, the hover buttons on a row and the bulk bar that appeared
 when you ticked something — so the answer to "how do I archive this" depended on where the pointer happened to
 be. Outlook has kept these across the top for twenty years, and the value is not the icons but that they never
 move: the position is learned once.

 Acts on the ticked conversations when there are any and on the open one otherwise, and greys out when there is
 neither rather than disappearing. A toolbar that comes and goes cannot be learned.
 */
struct MailCommandBar: View {
    @Environment(AppModel.self) private var model
    @Binding var movePicker: Bool

    private var ids: [String] {
        model.checked.isEmpty ? (model.selectedThread.map { [$0] } ?? []) : Array(model.checked)
    }
    private var rows: [ThreadSummary] { model.threads.filter { ids.contains($0.threadId) } }
    private var none: Bool { ids.isEmpty }
    private var single: Bool { ids.count == 1 }
    private var anyUnread: Bool { rows.contains { $0.unreadCount > 0 } }
    private var allFlagged: Bool { !rows.isEmpty && rows.allSatisfy(\.flagged) }
    private var suffix: String { ids.count > 1 ? " (\(ids.count))" : "" }

    var body: some View {
        HStack(spacing: 2) {
            IconButton(symbol: "arrowshape.turn.up.left", help: "Reply") { reply("reply") }.disabled(!single)
            IconButton(symbol: "arrowshape.turn.up.left.2", help: "Reply all") { reply("replyAll") }.disabled(!single)
            IconButton(symbol: "arrowshape.turn.up.right", help: "Forward") { reply("forward") }.disabled(!single)

            divider

            IconButton(symbol: "archivebox", help: "Archive" + suffix) { model.act(ids, "archive") }.disabled(none)
            IconButton(symbol: model.inTrashOrJunk ? "trash.slash" : "trash",
                       help: (model.inTrashOrJunk ? "Delete for ever" : "Move to Trash") + suffix) { deleteOrTrash(model, ids) }
                .disabled(none)
            IconButton(symbol: "folder", help: "Move to…" + suffix) {
                if model.checked.isEmpty, let id = ids.first { model.selectedThread = id }
                movePicker = true
            }
            .disabled(none)

            divider

            IconButton(symbol: anyUnread ? "envelope.open" : "envelope.badge",
                       help: (anyUnread ? "Mark as read" : "Mark as unread") + suffix) { model.act(ids, anyUnread ? "read" : "unread") }
                .disabled(none)
            IconButton(symbol: allFlagged ? "flag.slash" : "flag", help: (allFlagged ? "Remove flag" : "Flag") + suffix) {
                model.act(ids, allFlagged ? "unflag" : "flag")
            }
            .disabled(none)
            IconButton(symbol: "exclamationmark.shield",
                       help: (model.inTrashOrJunk ? "Not junk" : "Mark as junk") + suffix) { model.act(ids, model.inTrashOrJunk ? "not_spam" : "spam") }
                .disabled(none)

            Spacer(minLength: 8)

            if !model.checked.isEmpty {
                Text("\(model.checked.count) selected").auraFont(12, .medium).foregroundStyle(.ink3)
                Button(model.checked.count == model.threads.count ? "Select none" : "Select all") {
                    model.checked = model.checked.count == model.threads.count ? [] : Set(model.threads.map(\.threadId))
                }
                .auraButton(.ghost, .small)
                Button("Clear") { model.checked = [] }.auraButton(.ghost, .small)
            }
        }
        .padding(.horizontal, 8)
        .frame(height: 38)
    }

    private var divider: some View {
        Rectangle().fill(Color.hairline).frame(width: 1, height: 18).padding(.horizontal, 5)
    }

    /*
     * Reply needs the message it is answering, so that the quoted original is the real thing.
     *
     * The list row carries a summary, not a body, so this asks for the conversation first. The cache usually has
     * it — a conversation you have open you have already read — and when it does not, this is one request
     * instead of a reply that quotes nothing.
     */
    private func reply(_ mode: String) {
        guard let id = ids.first else { return }
        Task {
            if let cached: ThreadDetail = CacheStore.load(ThreadDetail.self, from: "thread|" + id), let last = cached.messages.last {
                model.compose = replyDraft(model, last, mode)
                return
            }
            guard let d = try? await model.api.thread(id), let last = d.messages.last else { return }
            model.compose = replyDraft(model, last, mode)
        }
    }
}
