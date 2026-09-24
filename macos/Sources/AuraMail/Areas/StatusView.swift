import SwiftUI

/// Connection status (web features/status): per-account IMAP/SMTP health and sync progress, live from SSE.
struct StatusView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var t
    @Environment(\.openSettings) private var openSettings
    @State private var checking = Set<String>()
    @State private var refreshing = false

    var body: some View {
        let statuses = model.accounts.compactMap { a in model.status(a.id).map { (a, $0) } }
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                summary(statuses.map(\.1))
                if model.accounts.isEmpty {
                    EmptyState(symbol: "waveform.path.ecg", title: "No accounts to monitor yet", message: "Link an email account in Settings → Linked accounts.").glass(20)
                }
                ForEach(statuses, id: \.0.id) { a, s in card(a, s) }
            }
            .padding(.horizontal, 6).padding(.top, 36).padding(.bottom, 24)
            .frame(maxWidth: 1000).frame(maxWidth: .infinity)
        }
        .task { model.reloadStatuses() }
    }

    private func summary(_ list: [AccountStatus]) -> some View {
        let attention = list.filter { $0.imap.state == "error" || $0.smtp.state == "error" }.count
        let working = list.filter { $0.sync.inProgress || $0.imap.state == "syncing" }.count
        let paused = !list.isEmpty && list.allSatisfy { $0.imap.state == "disabled" }
        let (title, text, symbol, color): (String, String, String, Color) =
            attention > 0 ? ("\(attention) account\(attention == 1 ? " needs" : "s need") attention", "Open the account below to see the exact error from the server.", "exclamationmark.circle.fill", .danger)
            : working > 0 ? ("Syncing \(working) account\(working == 1 ? "" : "s")", "Everything is connected — new mail is being downloaded.", "arrow.triangle.2.circlepath", .info)
            : paused ? ("Sync is paused", "Turn sync back on for an account in Settings → Linked accounts.", "pause.circle.fill", .ink3)
            : ("All systems operational", "\(list.count) account\(list.count == 1 ? "" : "s") connected for receiving and sending.", "checkmark.circle.fill", .success)
        return HStack(spacing: 14) {
            Image(systemName: symbol).font(.system(size: 26, weight: .semibold)).foregroundStyle(color)
            VStack(alignment: .leading, spacing: 3) {
                Text(title).auraFont(20, .bold)
                Text(text).auraFont(13).foregroundStyle(.ink2)
            }
            Spacer()
            StatusDot(label: "Live", color: .success, busy: true).help("Status changes stream in instantly")
            AsyncButton(title: "Refresh", symbol: "arrow.clockwise", size: .small, busy: refreshing) {
                refreshing = true; defer { refreshing = false }
                if let s = try? await model.api.statuses() { model.statuses = s }
            }
        }
        .padding(18)
        .glass(20, strong: true)
    }

    private func card(_ a: Account, _ s: AccountStatus) -> some View {
        let sv = describeStatus(s, syncEnabled: a.syncEnabled ?? true)
        return VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 12) {
                Circle().fill(Color(hex: a.color)).frame(width: 36, height: 36).overlay(Text(String(a.title.prefix(1)).uppercased()).auraFont(14, .bold).foregroundStyle(.white))
                VStack(alignment: .leading, spacing: 1) {
                    Text(a.title).auraFont(15, .semibold)
                    Text(a.email).auraFont(12.5).foregroundStyle(.ink2)
                }
                Spacer()
                StatusDot(label: sv.label, color: sv.color, busy: sv.busy)
                AsyncButton(title: checking.contains(a.id) ? "Checking…" : "Check now", symbol: "stethoscope", size: .small, busy: checking.contains(a.id)) {
                    checking.insert(a.id); defer { checking.remove(a.id) }
                    do {
                        let next = try await model.api.checkStatus(a.id)
                        if let i = model.statuses.firstIndex(where: { $0.accountId == a.id }) { model.statuses[i] = next }
                        let problem = next.imap.lastError ?? next.smtp.lastError
                        model.show(next.imap.state == "error" || next.smtp.state == "error" ? "Problems found: \(problem ?? a.email)" : "\(a.email) looks healthy")
                    } catch { model.show(error.localizedDescription) }
                }
                IconButton(symbol: "gearshape", help: "Edit account") { model.settingsSection = .accounts; openSettings() }
            }
            HStack(alignment: .top, spacing: 12) {
                protocolPanel("Incoming · IMAP", "arrow.down.to.line", s.imap.host ?? "", imapPill(s), s.imap.lastError) {
                    metric("Latency", s.imap.latencyMs.map { "\($0) ms" } ?? "—")
                    metric("Push (IDLE)", s.imap.idleSupported == true ? "Supported" : "Polling")
                    metric("Last connected", s.imap.lastConnectedAt.map(timeAgo) ?? "—")
                    metric("Last event", s.imap.lastEventAt.map(timeAgo) ?? "None yet")
                }
                protocolPanel("Outgoing · SMTP", "paperplane", s.smtp.host ?? "", smtpPill(s), s.smtp.lastError) {
                    metric("Latency", s.smtp.latencyMs.map { "\($0) ms" } ?? "—")
                    metric("Last checked", s.smtp.lastCheckedAt.map(timeAgo) ?? "—")
                }
            }
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 18) {
                    metric("Last sync", s.sync.lastSyncAt.map(timeAgo) ?? "—")
                    metric("Next sync", s.sync.inProgress ? "Now" : s.sync.nextSyncAt.map { $0 <= Date().timeIntervalSince1970 * 1000 ? "Any moment" : timeAgo($0) } ?? (s.imap.idleSupported == true ? "On new mail" : "—"))
                    metric("Messages stored", (s.sync.messagesStored ?? 0).formatted())
                    metric("Folders", "\(s.sync.folderCount ?? 0)")
                }
                if let p = s.sync.progress, s.sync.inProgress {
                    ProgressView(value: p.total > 0 ? Double(p.done) / Double(p.total) : 0) {
                        Text("\(p.phase == "older" ? "Downloading older mail in" : "Syncing") \(p.folder) · \(p.done)/\(p.total)")
                            .auraFont(12).foregroundStyle(.ink2)
                    }
                    .tint(t.accent)
                }
            }
            .padding(12).card(12)
        }
        .padding(18)
        .glass(20)
    }

    private func imapPill(_ s: AccountStatus) -> (String, Color) {
        switch s.imap.state {
        case "idle": return ("Live (IDLE)", .success)
        case "connected": return ("Connected", .success)
        case "syncing": return ("Syncing", .info)
        case "connecting": return ("Connecting", .warning)
        case "error": return ("Error", .danger)
        case "disabled": return ("Paused", .ink3)
        default: return ("Offline", .ink3)
        }
    }
    private func smtpPill(_ s: AccountStatus) -> (String, Color) {
        switch s.smtp.state {
        case "ok": return ("Ready", .success)
        case "error": return ("Error", .danger)
        case "checking": return ("Checking", .info)
        default: return ("Not checked", .ink3)
        }
    }

    private func protocolPanel<C: View>(_ title: String, _ symbol: String, _ host: String, _ pill: (String, Color), _ error: String?, @ViewBuilder content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Image(systemName: symbol).auraFont(12, .semibold).foregroundStyle(.ink2)
                Text(title).auraFont(13.5, .semibold)
                Spacer()
                StatusDot(label: pill.0, color: pill.1, busy: pill.0 == "Live (IDLE)" || pill.0 == "Syncing")
            }
            Text(host).auraFont(12, design: .monospaced).foregroundStyle(.ink2).textSelection(.enabled)
            if let error, !error.isEmpty {
                Text(error).auraFont(12).foregroundStyle(.danger).padding(8).frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color.danger.opacity(0.08), in: RoundedRectangle(cornerRadius: 8)).textSelection(.enabled)
            }
            LazyVGrid(columns: [GridItem(.flexible(), alignment: .leading), GridItem(.flexible(), alignment: .leading)], spacing: 10) { content() }
        }
        .padding(12).frame(maxWidth: .infinity, alignment: .leading).card(12)
    }

    private func metric(_ label: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(label).auraFont(11).foregroundStyle(.ink3)
            Text(value).auraFont(13, .semibold).foregroundStyle(.ink).lineLimit(1)
        }
    }
}
