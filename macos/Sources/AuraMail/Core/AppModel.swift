import Foundation
import SwiftUI
import LocalAuthentication

enum Mailbox: Hashable {
    case unified(String)
    case folder(String)
    case label(String)

    var query: [String: String?] {
        switch self {
        case .unified(let box): return ["view": "unified", "mailbox": box]
        case .folder(let id): return ["view": "folder", "folderId": id]
        case .label(let id): return ["view": "label", "labelId": id]
        }
    }
}

struct ComposeDraft: Identifiable, Hashable {
    let id = UUID()
    var mode = "new"
    var accountId: String?
    var to: [Address] = []
    var cc: [Address] = []
    var bcc: [Address] = []
    var subject = ""
    var body = ""
    var quotedHtml: String?
    var relatedMessageId: String?
    var forwardFrom: String?
    var forwardAttachments: [AttachmentMeta] = []
    var rawHtml: String?
}

struct Toast: Identifiable, Equatable {
    let id = UUID()
    let text: String
    var actionLabel: String?
    var action: (() -> Void)?
    static func == (a: Toast, b: Toast) -> Bool { a.id == b.id }
}

enum Phase { case loading, setup, signedOut, signedIn }

/// Top-level areas of the app shell. Only Mail is built today; the others arrive in a later update.
enum AppArea: String, CaseIterable, Identifiable {
    case mail, ask, dashboard, contacts, notifications, status
    var id: String { rawValue }
    var title: String {
        switch self {
        case .mail: return "Mail"
        case .ask: return "Ask AI"
        case .dashboard: return "Dashboard"
        case .contacts: return "Contacts"
        case .notifications: return "Notifications"
        case .status: return "Status"
        }
    }
    var symbol: String {
        switch self {
        case .mail: return "envelope.fill"
        case .ask: return "sparkles"
        case .dashboard: return "chart.bar.xaxis"
        case .contacts: return "person.2.fill"
        case .notifications: return "bell.fill"
        case .status: return "waveform.path.ecg"
        }
    }
    var blurb: String {
        switch self {
        case .mail: return ""
        case .ask: return "Ask questions about your mail in plain language and get answers with links to the emails they came from."
        case .dashboard: return "Weekly totals, busiest senders, a sender-by-day heatmap and breakdowns by account, category and domain."
        case .contacts: return "Everyone you email, with domain filters, favourites, notes and quick compose."
        case .notifications: return "Your notification history, calendar suggestions and alerts in one place."
        case .status: return "Live IMAP and SMTP health, latency and sync progress for every linked account."
        }
    }
}

enum SaveState: Equatable { case idle, saving, saved, failed }

@MainActor
@Observable
final class AppModel {
    let api = APIClient()

    var phase: Phase = .loading
    var bootError: String?
    var user: User?
    var settings = UserSettings.fallback
    var accounts: [Account] = []
    var folders: [Folder] = []
    var labels: [MailLabel] = []
    var signatures: [Signature] = []

    var mailbox: Mailbox = .unified("inbox")
    var threads: [ThreadSummary] = []
    var total: Int?
    var nextCursor: String?
    var listLoading = false
    var listError: String?
    var unreadOnly = false
    var selectedThread: String?
    /// Bumped whenever the open conversation should re-fetch.
    var threadReload = 0

    var searchText = ""
    var searchResults: [MessageSummary]?

    var compose: ComposeDraft?
    var toast: Toast?
    /// Toasts raised from the Settings window are shown there instead of in the mail window.
    var settingsToast: Toast?

    var area: AppArea = .mail
    var dashboardFilters = DashboardFilters()
    /// DEBUG snapshot driver only: asks a visible view to open a sheet / tab.
    var debugAction: String?

    /* App lock — a per-Mac preference (UserDefaults), since it protects this device rather than the account. */
    var locked = false
    var lockEnabled = UserDefaults.standard.bool(forKey: "appLock") {
        didSet { UserDefaults.standard.set(lockEnabled, forKey: "appLock") }
    }
    var lockMinutes = UserDefaults.standard.object(forKey: "appLockMinutes") as? Int ?? 5 {
        didSet { UserDefaults.standard.set(lockMinutes, forKey: "appLockMinutes") }
    }
    @ObservationIgnored private var lastActivity = Date()
    @ObservationIgnored private var activityMonitor: Any?
    var statuses: [AccountStatus] = []
    var settingsSection: SettingsSection = .profile
    var saveState: SaveState = .idle
    private var saveTask: Task<Void, Never>?

    private var realtimeTask: Task<Void, Never>?
    private var listTask: Task<Void, Never>?
    private var refreshDebounce: Task<Void, Never>?
    private var searchTask: Task<Void, Never>?

    static let unified: [(String, String, String)] = [
        ("inbox", "Inbox", "tray"),
        ("unread", "Unread", "envelope.badge"),
        ("flagged", "Flagged", "star"),
        ("sent", "Sent", "paperplane"),
        ("drafts", "Drafts", "doc"),
        ("archive", "Archive", "archivebox"),
        ("junk", "Junk", "xmark.bin"),
        ("trash", "Trash", "trash"),
        ("all", "All mail", "tray.2"),
    ]

    init() {
        api.onUnauthorized = { [weak self] in
            guard let self, self.phase == .signedIn else { return }
            self.signedOut("Your session ended. Please sign in again.")
        }
        boot()
        startLockWatch()
        #if DEBUG
        DebugSnapshots.start(self)
        #endif
    }

    func boot() {
        phase = .loading
        bootError = nil
        Task {
            do {
                let state = try await api.authState()
                if state.setupRequired { api.clearSession(); phase = .setup; return }
                if let u = state.user { enter(u) } else { api.clearSession(); phase = .signedOut }
            } catch {
                // Without a session there's nothing to retry — let the user pick another server on the sign-in screen.
                if api.hasSession { bootError = error.localizedDescription } else { phase = .signedOut }
            }
        }
    }

    func setup(name: String, email: String, password: String) async throws {
        let u = try await api.setup(name: name, email: email, password: password)
        enter(u)
    }

    func login(email: String, password: String) async throws {
        let u = try await api.login(email: email, password: password)
        enter(u)
    }

    func enter(_ u: User) {
        if lockEnabled && phase != .signedIn { locked = true }
        user = u
        phase = .signedIn
        startRealtime()
        loadChrome()
        reloadList()
    }

    func logout() {
        Task {
            await api.logout()
            signedOut(nil)
        }
    }

    private func signedOut(_ reason: String?) {
        realtimeTask?.cancel()
        user = nil
        threads = []
        accounts = []
        folders = []
        labels = []
        statuses = []
        selectedThread = nil
        compose = nil
        area = .mail
        settingsSection = .profile
        phase = .signedOut
        if let reason { show(reason) }
    }

    func loadChrome() {
        Task { if let s = try? await api.settings() { settings = s } }
        reloadAccounts()
        reloadFolders()
        reloadLabels()
        reloadSignatures()
        reloadStatuses()
    }

    func reloadAccounts() { Task { if let a = try? await api.accounts() { setAccounts(a) } } }
    func reloadFolders() { Task { if let f = try? await api.folders() { folders = f } } }
    func reloadLabels() { Task { if let l = try? await api.labels() { labels = l.sorted { ($0.sortOrder ?? 0) < ($1.sortOrder ?? 0) } } } }
    func reloadSignatures() { Task { if let s = try? await api.signatures() { signatures = s } } }
    func reloadStatuses() { Task { if let s = try? await api.statuses() { statuses = s } } }

    func setAccounts(_ a: [Account]) {
        accounts = a.sorted { ($0.sortOrder ?? 0, $0.createdAt ?? 0) < ($1.sortOrder ?? 0, $1.createdAt ?? 0) }
    }

    func status(_ accountId: String) -> AccountStatus? { statuses.first { $0.accountId == accountId } }

    func onForeground() {
        guard phase == .signedIn else { return }
        startRealtime()
        loadChrome()
        refresh()
    }

    /* ───────────── List ───────────── */

    func open(_ box: Mailbox) {
        guard box != mailbox || threads.isEmpty else { return }
        mailbox = box
        threads = []
        selectedThread = nil
        reloadList()
    }

    func toggleUnreadOnly() {
        unreadOnly.toggle()
        threads = []
        reloadList()
    }

    private func query(_ cursor: String?) -> [String: String?] {
        mailbox.query.merging(["threaded": "true", "limit": "50", "cursor": cursor, "unreadOnly": unreadOnly ? "true" : nil]) { $1 }
    }

    func reloadList() {
        listTask?.cancel()
        listLoading = true
        listError = nil
        listTask = Task {
            defer { listLoading = false }
            do {
                let page = try await api.threads(query(nil))
                if Task.isCancelled { return }
                threads = page.items
                total = page.total
                nextCursor = page.nextCursor
            } catch {
                if !Task.isCancelled { listError = error.localizedDescription }
            }
        }
    }

    func refresh() {
        Task {
            if let page = try? await api.threads(query(nil)) {
                threads = page.items
                total = page.total
                nextCursor = page.nextCursor
                listError = nil
            }
            if let f = try? await api.folders() { folders = f }
            if let l = try? await api.labels() { labels = l.sorted { ($0.sortOrder ?? 0) < ($1.sortOrder ?? 0) } }
        }
    }

    func loadMore() {
        guard let cursor = nextCursor, !listLoading else { return }
        listLoading = true
        Task {
            defer { listLoading = false }
            do {
                let page = try await api.threads(query(cursor))
                let seen = Set(threads.map(\.threadId))
                threads += page.items.filter { !seen.contains($0.threadId) }
                nextCursor = page.nextCursor
            } catch {
                show(error.localizedDescription)
            }
        }
    }

    /* ───────────── Actions ───────────── */

    func act(_ ids: [String], _ action: String, folderId: String? = nil, labelId: String? = nil) {
        let before = threads
        let removes: Set = ["archive", "trash", "delete", "spam", "not_spam", "move"]
        if removes.contains(action) {
            threads.removeAll { ids.contains($0.threadId) }
            if let s = selectedThread, ids.contains(s) { selectedThread = nil }
        } else {
            threads = threads.map { t in
                guard ids.contains(t.threadId) else { return t }
                var t = t
                switch action {
                case "read": t.unreadCount = 0
                case "unread": t.unreadCount = max(1, t.unreadCount)
                case "flag": t.flagged = true
                case "unflag": t.flagged = false
                default: break
                }
                return t
            }
        }
        Task {
            do {
                try await api.act(ActionRequest(action: action, threadIds: ids, folderId: folderId, labelId: labelId))
                let msg = ["archive": "Archived", "trash": "Moved to Trash", "delete": "Deleted permanently", "spam": "Marked as junk",
                           "not_spam": "Moved to Inbox", "move": "Moved", "label": "Label added", "unlabel": "Label removed"][action]
                if let msg { show(msg) }
                if !removes.contains(action) { threadReload += 1 }
                refresh()
            } catch {
                threads = before
                show(error.localizedDescription)
            }
        }
    }

    func updateSetting(_ section: String, _ key: String, _ value: Any) { save([section: [key: value]]) }

    /// Applies a deep-partial settings patch optimistically, then saves it (PUT /settings merges server-side).
    func save(_ patch: [String: Any]) {
        let before = settings
        if let merged = Self.merge(settings, patch) { settings = merged }
        saveState = .saving
        saveTask?.cancel()
        Task {
            do {
                settings = try await api.updateSettings(patch)
                saveState = .saved
                saveTask = Task {
                    try? await Task.sleep(for: .seconds(2))
                    if !Task.isCancelled, saveState == .saved { saveState = .idle }
                }
            } catch {
                settings = before
                saveState = .failed
                notify("Couldn’t save that setting", error)
            }
        }
    }

    private static func merge(_ s: UserSettings, _ patch: [String: Any]) -> UserSettings? {
        guard let data = try? JSONEncoder().encode(s), var dict = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        func deep(_ base: inout [String: Any], _ p: [String: Any]) {
            for (k, v) in p {
                if let sub = v as? [String: Any], var b = base[k] as? [String: Any] { deep(&b, sub); base[k] = b } else { base[k] = v }
            }
        }
        deep(&dict, patch)
        guard let out = try? JSONSerialization.data(withJSONObject: dict) else { return nil }
        return try? JSONDecoder().decode(UserSettings.self, from: out)
    }

    /* ───────────── Favourites ───────────── */

    func isFavorite(_ item: FavoriteItem) -> Bool { settings.sidebar.favorites.contains(item) }

    func setFavorites(_ list: [FavoriteItem]) { save(["sidebar": ["favorites": list.map(\.json)]]) }

    func toggleFavorite(_ item: FavoriteItem) {
        var list = settings.sidebar.favorites
        if let i = list.firstIndex(of: item) { list.remove(at: i) } else { list.append(item) }
        setFavorites(list)
    }

    /* ───────────── Search ───────────── */

    func runSearch() {
        searchTask?.cancel()
        let q = searchText.trimmingCharacters(in: .whitespaces)
        guard !q.isEmpty else { searchResults = nil; return }
        searchTask = Task {
            try? await Task.sleep(for: .milliseconds(300))
            if Task.isCancelled { return }
            do {
                let r = try await api.search(["q": q, "scope": "all", "limit": "80"])
                if !Task.isCancelled { searchResults = r.items }
            } catch {
                if !Task.isCancelled { show(error.localizedDescription) }
            }
        }
    }

    /* ───────────── Sending ───────────── */

    func send(_ req: SendRequest) async throws {
        let res = try await api.sendMail(req)
        compose = nil
        if res.undoSeconds > 0 {
            show("Sending…", action: "Undo") { [weak self] in self?.cancelSend(res.outboxId) }
        } else {
            show("Sent")
        }
        Task {
            try? await Task.sleep(for: .seconds(res.undoSeconds + 2))
            refresh()
        }
    }

    private func cancelSend(_ id: String) {
        Task {
            do {
                let r = try await api.cancelSend(id)
                if r.ok, let req = r.request {
                    compose = ComposeDraft(mode: req.mode, accountId: req.accountId, to: req.to, cc: req.cc, bcc: req.bcc,
                                           subject: req.subject, relatedMessageId: req.relatedMessageId, rawHtml: req.html)
                    show("Sending cancelled")
                } else {
                    show(r.reason ?? "Too late — the email was already sent")
                }
            } catch { show(error.localizedDescription) }
        }
    }

    /* ───────────── App lock ───────────── */

    private func startLockWatch() {
        activityMonitor = NSEvent.addLocalMonitorForEvents(matching: [.keyDown, .leftMouseDown, .rightMouseDown, .scrollWheel, .mouseMoved]) { [weak self] e in
            self?.lastActivity = Date()
            return e
        }
        Task { [weak self] in
            while true {
                try? await Task.sleep(for: .seconds(15))
                guard let self else { return }
                if self.lockEnabled, self.phase == .signedIn, !self.locked, Date().timeIntervalSince(self.lastActivity) > Double(self.lockMinutes * 60) {
                    self.locked = true
                }
            }
        }
    }

    /// Touch ID, Apple Watch or the Mac's login password.
    static var canLock: Bool { LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error: nil) }

    func authenticate(_ reason: String) async -> Bool {
        let ctx = LAContext()
        do { return try await ctx.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) } catch { return false }
    }

    func unlock() {
        Task {
            if await authenticate("unlock AuraMail") {
                lastActivity = Date()
                locked = false
            }
        }
    }

    /* ───────────── Helpers ───────────── */

    /// Toast for the Settings window.
    func notify(_ text: String, _ error: Error? = nil) {
        let t = Toast(text: error.map { "\(text): \($0.localizedDescription)" } ?? text)
        settingsToast = t
        Task {
            try? await Task.sleep(for: .seconds(error == nil ? 3 : 6))
            if settingsToast == t { settingsToast = nil }
        }
    }

    func show(_ text: String, action: String? = nil, _ handler: (() -> Void)? = nil) {
        let t = Toast(text: text, actionLabel: action, action: handler)
        toast = t
        Task {
            try? await Task.sleep(for: .seconds(action == nil ? 3 : 7))
            if toast == t { toast = nil }
        }
    }

    func folder(_ id: String?) -> Folder? { folders.first { $0.id == id } }
    func account(_ id: String?) -> Account? { accounts.first { $0.id == id } }
    func label(_ id: String?) -> MailLabel? { labels.first { $0.id == id } }
    var ownAddresses: Set<String> { Set(accounts.map { $0.email.lowercased() }) }

    var mailboxTitle: String {
        switch mailbox {
        case .unified(let b): return Self.unified.first { $0.0 == b }?.1 ?? b
        case .folder(let id): return folder(id)?.name ?? "Folder"
        case .label(let id): return label(id)?.name ?? "Label"
        }
    }

    /* ───────────── Realtime ───────────── */

    private func startRealtime() {
        if let t = realtimeTask, !t.isCancelled { return }
        realtimeTask = Task { [weak self] in
            var backoff: UInt64 = 2
            while !Task.isCancelled {
                guard let self else { return }
                var opened = false
                do {
                    for try await e in self.api.events() {
                        opened = true
                        self.handle(e)
                    }
                } catch {}
                backoff = opened ? 2 : min(backoff * 2, 60)
                try? await Task.sleep(for: .seconds(Double(backoff)))
            }
        }
    }

    private func handle(_ e: RealtimeEvent) {
        switch e.type {
        case "mail:new":
            if let m = e.messages?.first {
                let n = e.messages?.count ?? 1
                show(n > 1 ? "\(n) new emails" : "New email from \(m.from.display)", action: "Open") { [weak self] in
                    self?.selectedThread = m.threadId
                }
            }
            debouncedRefresh()
        case "mail:updated": debouncedRefresh()
        case "folders:updated": reloadFolders()
        case "accounts:updated": reloadAccounts(); reloadStatuses()
        case "labels:updated": reloadLabels()
        case "settings:updated": if let s = e.settings, saveState != .saving { settings = s }
        case "status:updated":
            if let st = e.status {
                if let i = statuses.firstIndex(where: { $0.accountId == st.accountId }) { statuses[i] = st } else { statuses.append(st) }
            }
        case "sync:progress":
            if let id = e.accountId, let i = statuses.firstIndex(where: { $0.accountId == id }), let done = e.done, let total = e.total {
                statuses[i].sync.inProgress = done < total
                statuses[i].sync.progress = .init(done: done, total: total, folder: e.folder ?? "")
            }
        default: break
        }
    }

    private func debouncedRefresh() {
        refreshDebounce?.cancel()
        refreshDebounce = Task {
            try? await Task.sleep(for: .milliseconds(700))
            if !Task.isCancelled { refresh() }
        }
    }
}
