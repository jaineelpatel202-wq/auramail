import SwiftUI

/* ───────── Status helpers (web accountUi.describeStatus) ───────── */

struct AccountStatusSummary { let label: String; let color: Color; let detail: String?; let busy: Bool; let problem: Bool }

func describeStatus(_ status: AccountStatus?, syncEnabled: Bool) -> AccountStatusSummary {
    if !syncEnabled { return .init(label: "Paused", color: .ink3, detail: "Sync is turned off for this account.", busy: false, problem: false) }
    guard let s = status else { return .init(label: "Waiting", color: .ink3, detail: nil, busy: false, problem: false) }
    if s.sync.inProgress || s.imap.state == "syncing" {
        let pct = s.sync.progress.flatMap { $0.total > 0 ? Int((Double($0.done) / Double($0.total) * 100).rounded()) : nil }
        return .init(label: pct.map { "Syncing \($0)%" } ?? "Syncing", color: .info, detail: s.sync.progress.map { "Syncing \($0.folder)" }, busy: true, problem: false)
    }
    switch s.imap.state {
    case "error": return .init(label: "Connection error", color: .danger, detail: s.imap.lastError, busy: false, problem: true)
    case "connecting": return .init(label: "Connecting", color: .warning, detail: nil, busy: true, problem: false)
    case "disconnected": return .init(label: "Offline", color: .ink3, detail: s.imap.lastError, busy: false, problem: false)
    case "disabled": return .init(label: "Paused", color: .ink3, detail: nil, busy: false, problem: false)
    default: break
    }
    if s.smtp.state == "error" { return .init(label: "Sending issue", color: .warning, detail: s.smtp.lastError.map { "SMTP: \($0)" } ?? "SMTP check failed", busy: false, problem: true) }
    return .init(label: s.imap.state == "idle" ? "Live" : "Connected", color: .success, detail: s.imap.idleSupported == true ? "Receiving new mail instantly (IDLE)" : nil, busy: false, problem: false)
}

func lastSyncText(_ ms: Double?) -> String { ms.map { "Synced \(timeAgo($0))" } ?? "Not synced yet" }

let providerNames = ["gmail": "Gmail", "outlook": "Outlook", "yahoo": "Yahoo", "icloud": "iCloud", "zoho": "Zoho", "fastmail": "Fastmail", "gmx": "GMX", "custom": "IMAP"]

let saveToSentModes: [(String, String, String)] = [
    ("auto", "Automatic", "Skips the copy for providers that already file sent mail themselves (like Gmail and Outlook) so nothing is duplicated."),
    ("always", "Always", "Uploads a copy of every message you send to this account’s Sent folder."),
    ("never", "Never", "Doesn’t upload a copy — choose this if your server already saves sent mail."),
]

/* ───────── Section ───────── */

struct AccountsSettings: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var t
    @State private var expanded: String?
    @State private var wizard = false

    var body: some View {
        SectionPage(section: .accounts) {
            if !model.accounts.isEmpty {
                Button { wizard = true } label: { Label("Add account", systemImage: "plus") }.auraButton(.primary)
            }
        } content: {
            if model.accounts.isEmpty {
                SettingsCard {
                    EmptyState(symbol: "envelope.badge.fill", title: "Link your first email account",
                               message: "Gmail, Outlook, iCloud, Yahoo or any IMAP/SMTP mailbox. Everything syncs into one unified inbox.") {
                        Button { wizard = true } label: { Label("Add account", systemImage: "plus") }.auraButton(.primary, .large)
                    }
                    .padding(.vertical, 16)
                }
            } else {
                VStack(spacing: 12) {
                    ForEach(Array(model.accounts.enumerated()), id: \.element.id) { i, a in
                        AccountCard(account: a, index: i, count: model.accounts.count, expanded: expanded == a.id) {
                            withAnimation(t.spring) { expanded = expanded == a.id ? nil : a.id }
                        } move: { dir in reorder(a, dir) }
                    }
                }
                Text("Click an account to edit it, check its servers or manage its folders. The switch pauses syncing; the arrows set the order in the sidebar.")
                    .auraFont(12).foregroundStyle(.ink3).padding(.horizontal, 4)
            }
            Callout(symbol: "lock.fill", title: "Your passwords stay on this server") {
                Text("Account passwords are encrypted with AES-256-GCM and are never sent back to this app. Where your provider supports it, use an app password instead of your main password.")
            }
        }
        .sheet(isPresented: $wizard) { AccountWizard() }
        .task { model.reloadStatuses(); model.reloadAccounts() }
        .debugHook(model) { a in
            if a == "wizard" { wizard = true }
            if a == "dismiss" { wizard = false }
            if a == "expand-account" { expanded = model.accounts.first?.id }
        }
    }

    /// Swaps sort order with the neighbour and saves both (PATCH /accounts/:id { sortOrder }).
    private func reorder(_ a: Account, _ dir: Int) {
        var list = model.accounts
        guard let i = list.firstIndex(of: a), list.indices.contains(i + dir) else { return }
        list.swapAt(i, i + dir)
        for (n, _) in list.enumerated() { list[n].sortOrder = n }
        withAnimation(t.spring) { model.accounts = list }
        Task {
            do {
                for (n, acct) in list.enumerated() { _ = try await model.api.updateAccount(acct.id, ["sortOrder": n]) }
            } catch { model.notify("Couldn’t reorder accounts", error) }
            model.reloadAccounts()
        }
    }
}

/* ───────── Card ───────── */

struct AccountCard: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var t
    let account: Account
    let index: Int
    let count: Int
    let expanded: Bool
    let toggle: () -> Void
    let move: (Int) -> Void
    @State private var tab = "general"
    @State private var hover = false

    var body: some View {
        let status = model.status(account.id)
        let sv = describeStatus(status, syncEnabled: account.syncEnabled ?? true)
        let folders = model.folders.filter { $0.accountId == account.id }
        VStack(spacing: 0) {
            HStack(spacing: 12) {
                Button(action: toggle) {
                    HStack(spacing: 13) {
                        Circle()
                            .fill(LinearGradient(colors: [Color(hex: account.color), Color(hex: account.color).opacity(0.72)], startPoint: .topLeading, endPoint: .bottomTrailing))
                            .frame(width: 40, height: 40)
                            .overlay(Text(String(account.title.prefix(1)).uppercased()).auraFont(15, .semibold).foregroundStyle(.white))
                        VStack(alignment: .leading, spacing: 3) {
                            HStack(spacing: 8) {
                                Text(account.title).auraFont(14, .semibold).foregroundStyle(.ink).lineLimit(1)
                                Pill(text: providerNames[account.provider ?? "custom"] ?? (account.provider ?? "IMAP"))
                                if account.needsReconnect == true {
                                    Pill(text: "Needs reconnect", tone: .warning, symbol: "exclamationmark.triangle.fill")
                                }
                            }
                            (Text(account.email).foregroundStyle(Color.ink2) + Text("  ·  \(lastSyncText(status?.sync.lastSyncAt ?? account.lastSyncAt))").foregroundStyle(Color.ink3))
                                .auraFont(12.5).lineLimit(1)
                        }
                        Spacer(minLength: 8)
                        StatusDot(label: sv.label, color: sv.color, busy: sv.busy).help(sv.detail ?? "")
                        Image(systemName: "chevron.down").auraFont(11, .bold).foregroundStyle(.ink3).rotationEffect(.degrees(expanded ? 180 : 0))
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                if account.needsReconnect == true { MailboxReconnectButton(account: account) }
                if hover || expanded {
                    HStack(spacing: 0) {
                        IconButton(symbol: "arrow.up", help: "Move up", size: 24) { move(-1) }.disabled(index == 0).opacity(index == 0 ? 0.35 : 1)
                        IconButton(symbol: "arrow.down", help: "Move down", size: 24) { move(1) }.disabled(index == count - 1).opacity(index == count - 1 ? 0.35 : 1)
                    }
                }
                Rectangle().fill(Color.hairline).frame(width: 1, height: 26)
                Toggle("", isOn: Binding(get: { account.syncEnabled ?? true }, set: { v in update(["syncEnabled": v], what: "sync") })).toggleStyle(.switch).labelsHidden()
                    .help(account.syncEnabled == false ? "Resume syncing" : "Pause syncing")
            }
            .padding(.horizontal, 16).padding(.vertical, 13)

            if expanded {
                Rectangle().fill(Color.hairline).frame(height: 1)
                VStack(alignment: .leading, spacing: 0) {
                    if sv.problem, let d = sv.detail {
                        Text(d).auraFont(12.5, .medium).foregroundStyle(.danger).padding(12).frame(maxWidth: .infinity, alignment: .leading)
                            .background(Color.danger.opacity(0.08), in: RoundedRectangle(cornerRadius: 10)).padding([.horizontal, .top], 16)
                    }
                    Segmented(options: [.init(value: "general", label: "General", symbol: "slider.horizontal.3"),
                                        .init(value: "servers", label: "Servers", symbol: "server.rack"),
                                        .init(value: "folders", label: folders.isEmpty ? "Folders" : "Folders (\(folders.count))", symbol: "folder")],
                              selection: tab) { tab = $0 }
                        .padding(.horizontal, 16).padding(.top, 16).padding(.bottom, 6)
                    Group {
                        switch tab {
                        case "servers": ServersTab(account: account)
                        case "folders": FolderTreeView(account: account).padding(12)
                        default: GeneralTab(account: account)
                        }
                    }
                    .transition(.opacity)
                }
            }
        }
        .background(Color.wash, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(expanded ? Color.inputBorder : Color.hairline))
        .shadow(color: .black.opacity(expanded ? 0.08 : 0), radius: 16, y: 8)
        .onHover { hover = $0 }
        .debugHook(model) { a in if a == "folders-tab" { tab = "folders" } }
    }

    private func update(_ patch: [String: Any], what: String) {
        Task {
            do {
                let next = try await model.api.updateAccount(account.id, patch)
                if let i = model.accounts.firstIndex(where: { $0.id == next.id }) { model.accounts[i] = next }
                model.reloadStatuses()
            } catch {
                model.notify("Couldn’t update \(what)", error)
                model.reloadAccounts()
            }
        }
    }
}

/* ───────── General tab ───────── */

private struct GeneralTab: View {
    @Environment(AppModel.self) private var model
    let account: Account
    @State private var color = ""
    @State private var colorSave: Task<Void, Never>?
    @State private var testing = false
    @State private var result: ConnectionTestResult?
    @State private var testError: String?
    @State private var confirm: ConfirmRequest?

    var body: some View {
        let mode = saveToSentModes.first { $0.0 == (account.saveCopyToSent ?? "auto") } ?? saveToSentModes[0]
        let days = account.syncDays ?? 90
        let windows = syncWindows.contains { $0.0 == days } ? syncWindows : [(days, "Last \(days) days")] + syncWindows
        Rows {
            SettingRow(title: "Display name", description: "The sender name people see.") {
                AutosaveField(value: account.displayName, placeholder: account.email) { update(["displayName": $0.trimmingCharacters(in: .whitespaces)], "display name") }
                    .frame(width: 240)
            }
            SettingRow(title: "Color", description: "Marks this account’s mail in unified views.") {
                HexColorPicker(value: color.isEmpty ? account.color : color) { c in
                    color = c
                    if let i = model.accounts.firstIndex(where: { $0.id == account.id }) { model.accounts[i].color = c }
                    colorSave?.cancel()
                    colorSave = Task {
                        try? await Task.sleep(for: .milliseconds(450))
                        if !Task.isCancelled { update(["color": c], "color") }
                    }
                }
            }
            SettingRow(title: "Download mail from",
                       description: days == 0
                           ? "Every message still on the server. Older mail keeps downloading in the background."
                           : "How far back AuraMail keeps a synced copy. Choose “All mail” to download the whole mailbox.") {
                MenuPicker(options: windows.map { ($0.0, $0.1) }, selection: days, width: 180) { update(["syncDays": $0], "sync window") }
            }
            SettingRow(title: "Save a copy to Sent", description: mode.2) {
                MenuPicker(options: saveToSentModes.map { ($0.0, $0.1) }, selection: mode.0, width: 180) { update(["saveCopyToSent": $0], "Sent copies") }
            }
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 8) {
                    AsyncButton(title: "Sync now", symbol: "arrow.clockwise", size: .small) {
                        do { try await model.api.syncAccount(account.id); model.notify("Sync started — \(account.email)"); model.reloadStatuses() }
                        catch { model.notify("Couldn’t start sync", error) }
                    }
                    .disabled(account.syncEnabled == false)
                    .help(account.syncEnabled == false ? "Turn sync on first" : "")
                    AsyncButton(title: "Test connection", symbol: "bolt.horizontal", size: .small, busy: testing) { await test() }
                    Spacer()
                    Button { askRemove() } label: { Label("Remove account", systemImage: "trash") }.auraButton(.dangerGhost, .small)
                }
                if testing || result != nil || testError != nil {
                    ConnectionChecks(running: testing, result: result, error: testError, hosts: (account.imap?.host, account.smtp?.host))
                }
            }
            .padding(16)
        }
        .confirmation($confirm)
    }

    private func update(_ patch: [String: Any], _ what: String) {
        Task {
            do {
                let next = try await model.api.updateAccount(account.id, patch)
                if let i = model.accounts.firstIndex(where: { $0.id == next.id }) { model.accounts[i] = next }
                model.saveState = .saved
            } catch {
                model.notify("Couldn’t update \(what)", error)
                model.reloadAccounts()
            }
        }
    }

    private func test() async {
        testing = true; result = nil; testError = nil
        defer { testing = false }
        do { result = try await model.api.testConnection(["accountId": account.id]) } catch { testError = error.localizedDescription }
    }

    private func askRemove() {
        confirm = ConfirmRequest(title: "Remove \(account.email)?",
                                 message: "AuraMail disconnects this account and deletes its downloaded mail, folders and account-specific signatures and filters from this app. Mail on the server is not touched — you can add the account again later.",
                                 confirmLabel: "Remove account", destructive: true) {
            Task {
                do {
                    try await model.api.deleteAccount(account.id)
                    model.accounts.removeAll { $0.id == account.id }
                    model.notify("Account removed — \(account.email)")
                    model.loadChrome()
                    model.reloadList()
                } catch { model.notify("Couldn’t remove the account", error) }
            }
        }
    }
}

/* ───────── Servers tab ───────── */

struct EndpointDraft: Equatable {
    var host = ""
    var port = 993
    var secure = true
    var user = ""
    var password = ""

    init() {}
    init(_ e: ServerEndpoint?) {
        host = e?.host ?? ""; port = e?.port ?? 993; secure = e?.secure ?? true; user = e?.user ?? ""
    }
    var json: [String: Any] {
        var d: [String: Any] = ["host": host.trimmingCharacters(in: .whitespaces), "port": port, "secure": secure, "user": user.trimmingCharacters(in: .whitespaces)]
        if !password.isEmpty { d["password"] = password }
        return d
    }
    func differs(_ e: ServerEndpoint?) -> Bool { host != (e?.host ?? "") || port != (e?.port ?? 0) || secure != (e?.secure ?? true) || user != (e?.user ?? "") || !password.isEmpty }
    func redirected(_ e: ServerEndpoint?) -> Bool {
        host.trimmingCharacters(in: .whitespaces).lowercased() != (e?.host ?? "").lowercased() || port != (e?.port ?? 0) || secure != (e?.secure ?? true) || user.trimmingCharacters(in: .whitespaces) != (e?.user ?? "")
    }
}

private struct ServersTab: View {
    @Environment(AppModel.self) private var model
    let account: Account
    @State private var imap = EndpointDraft()
    @State private var smtp = EndpointDraft()
    @State private var saving = false
    @State private var testing = false
    @State private var result: ConnectionTestResult?
    @State private var testError: String?

    var body: some View {
        if let name = account.oauthName { oauthPanel(name) } else { passwordForm }
    }

    /// A mailbox signed in with Google/Microsoft: nothing to edit, only sign in again (web AccountCard OAuth panel).
    private func oauthPanel(_ name: String) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(alignment: .top, spacing: 14) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Signed in with \(name)").auraFont(13.5, .semibold).foregroundStyle(.ink)
                    Text(account.needsReconnect == true
                         ? "\(name) ended this session. Sign in again to resume syncing and sending."
                         : "AuraMail holds an access token for \(account.email) — there is no password to manage.")
                        .auraFont(12.5).foregroundStyle(.ink2).fixedSize(horizontal: false, vertical: true)
                    Text("IMAP \(endpointText(account.imap)) · SMTP \(endpointText(account.smtp))")
                        .auraFont(11.5, design: .monospaced).foregroundStyle(.ink3).textSelection(.enabled)
                }
                Spacer(minLength: 8)
                MailboxReconnectButton(account: account, size: .regular)
            }
            .padding(14).frame(maxWidth: .infinity, alignment: .leading)
            .background(Color.washActive, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            if testing || result != nil || testError != nil {
                ConnectionChecks(running: testing, result: result, error: testError, hosts: (account.imap?.host, account.smtp?.host))
            }
            HStack {
                AsyncButton(title: "Test connection", symbol: "bolt.horizontal", size: .small, busy: testing) { await test() }
                Spacer()
            }
        }
        .padding(16)
    }

    private func endpointText(_ e: ServerEndpoint?) -> String {
        guard let e, !e.host.isEmpty else { return "not set" }
        return "\(e.host):\(e.port)"
    }

    private func test() async {
        testing = true; result = nil; testError = nil
        defer { testing = false }
        do { result = try await model.api.testConnection(["accountId": account.id]) } catch { testError = error.localizedDescription }
    }

    private var passwordForm: some View {
        let dirty = imap.differs(account.imap) || smtp.differs(account.smtp)
        return VStack(alignment: .leading, spacing: 16) {
            HStack(alignment: .top, spacing: 22) {
                EndpointFields(kind: "imap", value: $imap, passwordPlaceholder: imap.redirected(account.imap) ? "Required to change these settings" : "Unchanged — type to replace")
                EndpointFields(kind: "smtp", value: $smtp, passwordPlaceholder: smtp.redirected(account.smtp) ? "Required to change these settings" : "Unchanged — type to replace")
            }
            Text("Passwords are write-only: leave them blank to keep the stored ones. Changing a server, port, security or username needs that password again.")
                .auraFont(12).foregroundStyle(.ink3).fixedSize(horizontal: false, vertical: true)
            if testing || result != nil || testError != nil {
                ConnectionChecks(running: testing, result: result, error: testError, hosts: (imap.host, smtp.host))
            }
            HStack(spacing: 8) {
                AsyncButton(title: dirty ? "Test these settings" : "Test connection", symbol: "bolt.horizontal", size: .small, busy: testing) {
                    testing = true; result = nil; testError = nil
                    defer { testing = false }
                    do { result = try await model.api.testConnection(["accountId": account.id, "imap": imap.json, "smtp": smtp.json]) }
                    catch { testError = error.localizedDescription }
                }
                Spacer()
                if dirty {
                    Button("Discard") { reset() }.auraButton(.ghost, .small).disabled(saving)
                    AsyncButton(title: "Save & reconnect", kind: .primary, size: .small, busy: saving) { await save() }
                }
            }
        }
        .padding(16)
        .onAppear(perform: reset)
    }

    private func reset() {
        imap = EndpointDraft(account.imap)
        smtp = EndpointDraft(account.smtp)
        result = nil; testError = nil
    }

    private func save() async {
        guard !imap.host.trimmingCharacters(in: .whitespaces).isEmpty, !smtp.host.trimmingCharacters(in: .whitespaces).isEmpty else {
            model.notify("Server names can’t be empty"); return
        }
        saving = true
        defer { saving = false }
        do {
            let next = try await model.api.updateAccount(account.id, ["imap": imap.json, "smtp": smtp.json])
            if let i = model.accounts.firstIndex(where: { $0.id == next.id }) { model.accounts[i] = next }
            imap = EndpointDraft(next.imap); smtp = EndpointDraft(next.smtp)
            model.notify("Server settings saved — reconnecting with the new settings…")
            model.reloadStatuses()
        } catch { model.notify("Couldn’t update server settings", error) }
    }
}

/// IMAP or SMTP server form (web EndpointFields).
struct EndpointFields: View {
    let kind: String
    @Binding var value: EndpointDraft
    var passwordPlaceholder = "Password or app password"
    var hidePassword = false
    var userPlaceholder = "Usually your email address"
    @State private var portText = ""

    var body: some View {
        let ports = kind == "imap" ? (993, 143) : (465, 587)
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                Text(kind == "imap" ? "IN" : "OUT").auraFont(9.5, .heavy).foregroundStyle(Color.white)
                    .frame(width: 28, height: 20)
                    .background(.tint, in: RoundedRectangle(cornerRadius: 5))
                Text(kind == "imap" ? "Incoming mail (IMAP)" : "Outgoing mail (SMTP)").auraFont(13, .semibold).foregroundStyle(.ink)
            }
            HStack(alignment: .top, spacing: 10) {
                FormField(label: "Server") {
                    AuraField(placeholder: kind == "imap" ? "imap.example.com" : "smtp.example.com", text: Binding(get: { value.host }, set: { value.host = $0.trimmingCharacters(in: .whitespaces) }))
                }
                FormField(label: "Port") {
                    AuraField(placeholder: "", text: Binding(get: { portText }, set: { portText = $0; value.port = Int($0) ?? 0 }))
                }
                .frame(width: 80)
            }
            FormField(label: "Security", hint: value.secure ? "Encrypted from the first byte (implicit TLS)." : "Connects, then upgrades to encryption (STARTTLS).") {
                MenuPicker(options: [(true, "SSL/TLS (port \(ports.0))"), (false, "STARTTLS (port \(ports.1))")], selection: value.secure, width: nil) { secure in
                    if secure && value.port == ports.1 { value.port = ports.0 } else if !secure && value.port == ports.0 { value.port = ports.1 }
                    value.secure = secure
                    portText = String(value.port)
                }
            }
            FormField(label: "Username") {
                AuraField(placeholder: userPlaceholder, text: $value.user)
            }
            if !hidePassword {
                FormField(label: "Password") {
                    AuraField(placeholder: passwordPlaceholder, text: $value.password, secure: true)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .onAppear { portText = value.port > 0 ? String(value.port) : "" }
        .onChange(of: value.port) { _, p in if Int(portText) != p { portText = p > 0 ? String(p) : "" } }
    }
}

/// IMAP + SMTP check results (web ConnectionChecks).
struct ConnectionChecks: View {
    let running: Bool
    let result: ConnectionTestResult?
    let error: String?
    let hosts: (String?, String?)

    var body: some View {
        VStack(spacing: 8) {
            row("Incoming mail (IMAP)", host: hosts.0, ok: result?.imap.ok, err: result?.imap.error,
                detail: result.map { r in ["Connected", r.imap.latencyMs.map { "\($0) ms" }, r.imap.folderCount.map { "\($0) folders found" }].compactMap { $0 }.joined(separator: " · ") })
            row("Outgoing mail (SMTP)", host: hosts.1, ok: result?.smtp.ok, err: result?.smtp.error,
                detail: result.map { r in ["Connected", r.smtp.latencyMs.map { "\($0) ms" }].compactMap { $0 }.joined(separator: " · ") })
        }
    }

    private func row(_ title: String, host: String?, ok: Bool?, err: String?, detail: String?) -> some View {
        let failed = error != nil || ok == false
        let text: String = running ? (host.map { "Connecting to \($0)…" } ?? "Connecting…")
            : error ?? (ok == true ? (detail ?? "Connected") : ok == false ? (err ?? "Connection failed") : "Not tested yet")
        return HStack(alignment: .top, spacing: 12) {
            ZStack {
                if running { ProgressView().controlSize(.small) }
                else if ok == true && error == nil { Circle().fill(Color.success).overlay(Image(systemName: "checkmark").font(.system(size: 11, weight: .heavy)).foregroundStyle(.white)) }
                else if failed { Circle().fill(Color.danger).overlay(Image(systemName: "xmark").font(.system(size: 11, weight: .heavy)).foregroundStyle(.white)) }
                else { Circle().strokeBorder(Color.inputBorder, lineWidth: 2) }
            }
            .frame(width: 22, height: 22)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).auraFont(13.5, .medium).foregroundStyle(.ink)
                Text(text).auraFont(12.5).foregroundStyle(failed && !running ? Color.danger : Color.ink2).fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 14).padding(.vertical, 11)
        .card(12)
        .transition(.opacity.combined(with: .offset(y: 6)))
    }
}
