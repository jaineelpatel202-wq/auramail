import SwiftUI
import AppKit

/// Single-key shortcuts in the mail area, matching the web app (client/src/features/mail/MailPage.tsx):
/// j/↓ next · k/↑ previous · Enter open · Esc clear selection / close · e archive · # or Delete trash (delete forever in
/// Trash/Junk) · u read/unread · s flag · x select · r reply · a reply all · f forward · l labels · / search.
/// Ignored while typing in a text field or when a sheet (e.g. the composer) is in front.
struct MailShortcuts: NSViewRepresentable {
    let model: AppModel
    var openLabels: () -> Void = {}
    var focusSearch: () -> Void = {}

    func makeNSView(context: Context) -> NSView {
        let v = NSView()
        context.coordinator.monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak v] e in
            guard let v, let win = v.window, e.window === win, win.attachedSheet == nil else { return e }
            nonisolated(unsafe) let event = e   // local monitors run on the main thread
            let handled = MainActor.assumeIsolated { context.coordinator.handle(event) }
            return handled ? nil : e
        }
        return v
    }
    func updateNSView(_ nsView: NSView, context: Context) { context.coordinator.parent = self }
    static func dismantleNSView(_ nsView: NSView, coordinator: Coordinator) { if let m = coordinator.monitor { NSEvent.removeMonitor(m) } }
    func makeCoordinator() -> Coordinator { Coordinator(self) }

    @MainActor
    final class Coordinator {
        var parent: MailShortcuts
        var monitor: Any?
        init(_ p: MailShortcuts) { parent = p }

        func handle(_ e: NSEvent) -> Bool {
            let model = parent.model
            guard model.area == .mail, !model.locked, model.compose == nil, model.meeting == nil else { return false }
            let mods = e.modifierFlags.intersection([.command, .option, .control])
            guard mods.isEmpty else { return false }
            if let r = e.window?.firstResponder as? NSTextView, r.isEditable { return false }   // typing in a field
            let ids = model.threads.map(\.threadId)
            let idx = model.selectedThread.flatMap { ids.firstIndex(of: $0) }
            let targets = model.targets
            let latest = { () -> ThreadSummary? in model.threads.first { $0.threadId == model.selectedThread } }
            switch (e.keyCode, e.charactersIgnoringModifiers ?? "") {
            case (125, _), (_, "j"):
                if let next = idx.map({ $0 + 1 }) ?? (ids.isEmpty ? nil : 0), ids.indices.contains(next) { model.checked = []; model.selectedThread = ids[next] }
            case (126, _), (_, "k"):
                if let i = idx, i > 0 { model.checked = []; model.selectedThread = ids[i - 1] }
            case (36, _):
                if model.selectedThread == nil, let first = ids.first { model.selectedThread = first } else { return false }
            case (53, _):
                // Esc closes the innermost thing first: the open file, then a selection, then the conversation.
                if model.attachmentPreview != nil { model.attachmentPreview = nil }
                else if !model.checked.isEmpty { model.checked = [] }
                else if model.selectedThread != nil { model.selectedThread = nil }
                else { return false }
            case (_, "e"): model.act(targets, "archive")
            case (51, _), (117, _), (_, "#"): deleteOrTrash(model, targets)
            case (_, "u"):
                let unread = model.threads.filter { targets.contains($0.threadId) }.contains { $0.unreadCount > 0 }
                model.act(targets, unread ? "read" : "unread")
            case (_, "s"):
                let flagged = model.threads.filter { targets.contains($0.threadId) }.allSatisfy(\.flagged)
                model.act(targets, flagged ? "unflag" : "flag")
            case (_, "x"):
                if let id = model.selectedThread { if model.checked.contains(id) { model.checked.remove(id) } else { model.checked.insert(id) } }
            case (_, "r"), (_, "a"), (_, "f"):
                guard let id = model.selectedThread, latest() != nil else { return false }
                let mode = e.charactersIgnoringModifiers == "r" ? "reply" : e.charactersIgnoringModifiers == "a" ? "replyAll" : "forward"
                Task {
                    if let d = try? await model.api.thread(id), let m = d.messages.last(where: { $0.isDraft != true }) ?? d.messages.last {
                        model.compose = replyDraft(model, m, mode)
                    }
                }
            case (_, "l"): parent.openLabels()
            case (_, "/"): parent.focusSearch()
            default: return false
            }
            return true
        }
    }
}
