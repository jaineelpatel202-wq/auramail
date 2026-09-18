import SwiftUI

/// Divert log (GET/DELETE /filters/diverts): every email a filter forwarded automatically, with its outcome.
struct DivertLogSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openWindow) private var openWindow
    /// Show only one filter's entries (from that filter's row)
    var filter: MailFilter?
    @State private var entries: [DivertLogEntry]?
    @State private var error: String?
    @State private var confirm: ConfirmRequest?

    var body: some View {
        let shown = (entries ?? []).filter { filter == nil || $0.filterId == filter?.id }
        SheetScaffold(title: filter.map { "Divert log — \($0.name)" } ?? "Divert log",
                      subtitle: "Every email your filters forwarded automatically, newest first. Entries are kept for 30 days.", width: 720, height: 640) {
            VStack(alignment: .leading, spacing: 12) {
                if let error {
                    ErrorState(title: "Couldn’t load the divert log", message: error) { Task { await load() } }
                } else if entries == nil {
                    LoadingRows(rows: 3)
                } else if shown.isEmpty {
                    SettingsCard {
                        EmptyState(symbol: "arrowshape.turn.up.right", title: "Nothing forwarded yet",
                                   message: "When a filter with a “Forward to address” action matches new mail, each forward is recorded here.")
                    }
                } else {
                    SettingsCard { ForEach(shown) { row($0) } }
                }
            }
        } footer: {
            Button { askClear() } label: { Label("Clear old entries", systemImage: "trash") }.auraButton(.dangerGhost)
                .help("Removes entries older than 30 days")
            Text("Only entries older than 30 days can be removed — the log is an audit trail of where your mail went.")
                .auraFont(11.5).foregroundStyle(.ink3).fixedSize(horizontal: false, vertical: true)
            Spacer()
            IconButton(symbol: "arrow.clockwise", help: "Refresh") { Task { await load() } }
            Button("Done") { dismiss() }.auraButton(.primary).keyboardShortcut(.defaultAction)
        }
        .confirmation($confirm)
        .task { await load() }
    }

    private func row(_ e: DivertLogEntry) -> some View {
        let (label, color): (String, Color) = {
            switch e.status {
            case "sent": return ("Forwarded", .success)
            case "queued": return ("Queued", .info)
            case "sending": return ("Sending", .info)
            case "failed": return ("Failed", .danger)
            case "cancelled": return ("Cancelled", .ink3)
            default: return ("Skipped", .warning)
            }
        }()
        return HStack(alignment: .top, spacing: 12) {
            Image(systemName: e.status == "sent" ? "arrowshape.turn.up.right.fill" : e.status == "failed" ? "exclamationmark.triangle.fill" : e.status == "skipped" ? "arrow.uturn.right" : "clock")
                .auraFont(13).foregroundStyle(color).frame(width: 30, height: 30).background(color.opacity(0.13), in: Circle())
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 8) {
                    Text(e.subject.isEmpty ? "(no subject)" : e.subject).auraFont(13.5, .semibold).foregroundStyle(.ink).lineLimit(1)
                    Spacer()
                    Pill(text: label, tone: e.status == "sent" ? .success : e.status == "failed" ? .danger : e.status == "skipped" ? .warning : .neutral)
                }
                Text("From \(e.from.display) → \(e.forwardedTo)").auraFont(12.5).foregroundStyle(.ink2).lineLimit(1)
                if let err = e.error, !err.isEmpty { Text(err).auraFont(12).foregroundStyle(e.status == "failed" ? Color.danger : Color.ink2).fixedSize(horizontal: false, vertical: true) }
                HStack(spacing: 8) {
                    Text("“\(e.filterName)”").foregroundStyle(.ink3)
                    Text(fullDateTime(e.sentAt ?? e.createdAt)).foregroundStyle(.ink3)
                    if let acct = model.account(e.accountId) { Text(acct.email).foregroundStyle(.ink3) }
                    Spacer()
                    if let tid = e.threadId {
                        Button("Open original") {
                            model.area = .mail
                            model.open(.unified("all"))
                            model.selectedThread = tid
                            openWindow(id: "main")
                            dismiss()
                        }
                        .buttonStyle(.plain).foregroundStyle(.tint).fontWeight(.medium)
                    } else {
                        Text("Original deleted").foregroundStyle(.ink3)
                    }
                }
                .auraFont(11.5)
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 11)
    }

    private func load() async {
        do { entries = try await model.api.diverts(); error = nil } catch { self.error = error.localizedDescription }
    }

    private func askClear() {
        confirm = ConfirmRequest(title: "Clear old divert log entries?", message: "Entries older than 30 days are removed. Newer entries always stay.", confirmLabel: "Clear old entries", destructive: true) {
            Task {
                do { let n = try await model.api.clearDiverts(); model.notify(n == 0 ? "No entries were older than 30 days" : "Removed \(n) old entr\(n == 1 ? "y" : "ies")"); await load() }
                catch { model.notify("Couldn’t clear the divert log", error) }
            }
        }
    }
}

func fullDateTime(_ ms: Double) -> String { Date(timeIntervalSince1970: ms / 1000).formatted(date: .abbreviated, time: .shortened) }
