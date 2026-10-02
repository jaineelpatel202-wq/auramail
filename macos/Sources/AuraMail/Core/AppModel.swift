import Foundation
import SwiftUI
import LocalAuthentication

enum Mailbox: Hashable {
    case unified(String)
    case folder(String)
    case label(String)
    /// Outgoing mail waiting, sending or failed (GET /send/outbox) — not a server mailbox.
    case outbox

    var query: [String: String?] {
        switch self {
        case .unified(let box): return ["view": "unified", "mailbox": box]
        case .folder(let id): return ["view": "folder", "folderId": id]
        case .label(let id): return ["view": "label", "labelId": id]
        case .outbox: return [:]
        }
    }
}

/// "New meeting" sheet, optionally pre-filled with attendees.
struct MeetingRequest: Identifiable {
    let id = UUID()
    var attendees: [Address] = []
}

struct ComposeDraft: Identifiable, Hashable {
    let id = UUID()
    var mode = "new"
    var accountId: String?
    var to: [Address] = []
    var cc: [Address] = []
    var bcc: [Address] = []
    var subject = ""
    /// Plain-text starting body (mailto:)
    var body = ""
    /// Quoted original for replies / forwards (goes below the signature)
    var quotedHtml: String?
    var relatedMessageId: String?
    var forwardFrom: String?
    var forwardAttachments: [AttachmentMeta] = []
    /// A complete body to restore as-is (cancelled send, saved or IMAP draft) — no signature or quote is added.
    var rawHtml: String?
    /// Body to start with above the signature (e.g. a smart-reply suggestion)
    var initialHtml: String?
    /// Attachments restored from a draft / cancelled send
    var restoredAttachments: [AttachmentRef] = []
    var draftId: String?
    var replacesMessageId: String?
    var encrypt: Bool?
    var sign: Bool?
    /// Opens the AI panel (and generates right away when non-empty)
    var aiInstruction: String?
    /// Show this attachment beside the editor, so the file being answered stays readable while the reply is written.
    var viewAttachment: AttachmentTarget?

    init(mode: String = "new", accountId: String? = nil, to: [Address] = [], cc: [Address] = [], bcc: [Address] = [], subject: String = "", body: String = "",
         quotedHtml: String? = nil, relatedMessageId: String? = nil, forwardFrom: String? = nil, forwardAttachments: [AttachmentMeta] = [], rawHtml: String? = nil) {
        self.mode = mode; self.accountId = accountId; self.to = to; self.cc = cc; self.bcc = bcc; self.subject = subject; self.body = body
        self.quotedHtml = quotedHtml; self.relatedMessageId = relatedMessageId; self.forwardFrom = forwardFrom; self.forwardAttachments = forwardAttachments; self.rawHtml = rawHtml
    }

    /// Reopen a send that was cancelled during its undo window.
    init(sendRequest r: SendRequest) {
        self.init(mode: r.mode, accountId: r.accountId, to: r.to, cc: r.cc, bcc: r.bcc, subject: r.subject, relatedMessageId: r.relatedMessageId, rawHtml: r.html)
        restoredAttachments = r.attachments; encrypt = r.encrypt; sign = r.sign; draftId = r.draftId; replacesMessageId = r.replacesMessageId
    }

    /// Continue a draft saved in AuraMail.
    init(serverDraft d: ServerDraft) {
        let r = d.request
        self.init(mode: r.mode ?? "new", accountId: r.accountId ?? d.accountId, to: r.to ?? [], cc: r.cc ?? [], bcc: r.bcc ?? [], subject: r.subject ?? "",
                  relatedMessageId: r.relatedMessageId, rawHtml: r.html ?? "")
        restoredAttachments = r.attachments ?? []; encrypt = r.encrypt; sign = r.sign; draftId = d.id
    }

    /// Continue an IMAP draft from the Drafts folder: sending replaces it.
    init(imapDraft m: MessageDetail) {
        let html = m.html ?? (m.text.map { "<p>" + EmailHTML.escape($0).replacingOccurrences(of: "\n", with: "<br>") + "</p>" } ?? "")
        self.init(mode: "new", accountId: m.accountId, to: m.to, cc: m.cc, bcc: m.bcc, subject: m.subject, rawHtml: html)
        replacesMessageId = m.id
        restoredAttachments = m.attachments
            .filter { !$0.inline || ($0.contentId.map { html.contains($0.trimmingCharacters(in: CharacterSet(charactersIn: "<>"))) } ?? false) }
            .map { .forward(messageId: m.id, attachmentId: $0.id) }
    }
}

struct Toast: Identifiable, Equatable {
    let id = UUID()
    let text: String
    var actionLabel: String?
    var action: (() -> Void)?
    static func == (a: Toast, b: Toast) -> Bool { a.id == b.id }
}

enum Phase { case loading, setup, signedOut, secondFactor, signedIn }

/// Top-level areas of the app shell. Only Mail is built today; the others arrive in a later update.
enum AppArea: String, CaseIterable, Identifiable {
    case mail, calendar, ask, dashboard, contacts, notifications, status
    var id: String { rawValue }
    var title: String {
        switch self {
        case .mail: return "Mail"
        case .calendar: return "Calendar"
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
        case .calendar: return "calendar"
        case .ask: return "sparkles"
        case .dashboard: return "chart.bar.xaxis"
        case .contacts: return "person.2.fill"
        case .notifications: return "bell.fill"
        case .status: return "waveform.path.ecg"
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
    /*
     * The list on screen belongs to the mailbox you just left, and the new one has not arrived.
     *
     * Switching folder used to empty the list and put a spinner in its place, which against a server that
     * answers in half a second means the screen goes blank at the single most frequent action in a mail client.
     * The web client keeps the previous mailbox up and dims it; this is the Mac half of that, which was never
     * written.
     */
    var listStale = false
    var listError: String?
    var unreadOnly = false
    var selectedThread: String? {
        // A file belongs to the conversation it came from; leaving that conversation closes it.
        didSet { if selectedThread != oldValue { attachmentPreview = nil; previewSiblings = [] } }
    }
    /// Bumped whenever the open conversation should re-fetch.
    var threadReload = 0

    var searchText = ""
    var searchResults: [MessageSummary]?
    /// Advanced search (scope, from, attachments, unread, dates, category) — applied with the search text.
    var searchFilters = SearchFilters()
    var showAdvancedSearch = false
    var searchTotal: Int?
    var searchTookMs: Double?
    var searchCursor: String?
    var searching = false
    /// Recent searches for this session only (never written to disk).
    var recentSearches: [String] = []

    /// Notifications centre (GET /notifications), kept live from SSE `notification:new`.
    var notificationItems: [AppNotification] = []
    var unreadNotifications: Int { notificationItems.filter { !$0.isRead }.count }

    /// Category filter for the list (primary, work, …); nil = all.
    var category: String?
    /// Multi-selection (⌘/⇧-click); empty = none. The open conversation is `selectedThread`.
    var checked = Set<String>()
    @ObservationIgnored var checkAnchor: String?
    var outboxItems: [OutboxItem] = []
    /// Drafts saved in AuraMail (autosaved while composing); shown at the top of Drafts.
    var serverDrafts: [ServerDraft] = []
    var integrations: IntegrationsState?
    /// Bumped by the “/” shortcut to focus the list's search field; set by “l” to open the label picker.
    var searchFocusToken = 0
    var labelPickerOpen = false

    var compose: ComposeDraft?
    /// Open "New meeting" (invite people by email) — presented next to the composer.
    var meeting: MeetingRequest?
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
    /// Keep AuraMail running (menu bar + notifications) after its last window closes. Per-Mac, default on.
    var keepRunning = UserDefaults.standard.object(forKey: "keepRunning") as? Bool ?? true {
        didSet { UserDefaults.standard.set(keepRunning, forKey: "keepRunning") }
    }
    /// Surface style, per-Mac rather than per-account: a Mac and a browser want different chrome, and the Mac wants
    /// to look like a Mac. Defaults to the plain one — no blur, no moving backdrop, far less work per frame.
    var surface = UserDefaults.standard.string(forKey: "surface") ?? "solid" {
        didSet { UserDefaults.standard.set(surface, forKey: "surface") }
    }
    /// The appearance to render with: the account's, wearing this Mac's surface.
    var appearance: UserSettings.Appearance {
        var a = settings.appearance
        a.surface = surface
        return a
    }
    /// The keyboard-shortcut reference (⌘/ or Help → Keyboard Shortcuts).
    var shortcutsOpen = false

    /// The attachment being read beside the conversation, if any.
    var attachmentPreview: AttachmentTarget?
    /// Every real attachment in the open conversation, so the pane can step through them without reopening each one.
    var previewSiblings: [AttachmentTarget] = []

    /// Open an attachment in the pane beside the conversation, remembering the others in the thread.
    func openAttachment(_ target: AttachmentTarget, in thread: ThreadDetail?) {
        previewSiblings = (thread?.messages ?? []).flatMap { m in
            m.attachments.filter { !$0.inline }.map { AttachmentTarget(messageId: m.id, attachment: $0) }
        }
        attachmentPreview = target
    }

    /// Reply to the message this file came from, keeping the file on screen next to the editor.
    func replyWithAttachmentInView(messageId: String, attachment: AttachmentMeta) {
        Task {
            guard let detail = try? await api.message(messageId) else { return }
            var draft = replyDraft(self, detail, settings.sending.defaultReply)
            draft.viewAttachment = AttachmentTarget(messageId: messageId, attachment: attachment)
            attachmentPreview = nil
            compose = draft
        }
    }

    /// Opens (or brings back) the main window; set by a view that has the openWindow action.
    @ObservationIgnored var openMainWindow: (() -> Void)?
    func showMainWindow() {
        if let w = NSApp.windows.first(where: { $0.identifier?.rawValue.hasPrefix("main") == true && $0.isVisible }) { w.makeKeyAndOrderFront(nil) }
        else { openMainWindow?() }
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
        AppModel.shared = self
        api.onUnauthorized = { [weak self] in
            guard let self, self.phase == .signedIn else { return }
            self.signedOut("Your session ended. Please sign in again.")
        }
        boot()
        startLockWatch()
        SystemNotifications.shared.configure(self)
        #if DEBUG
        DebugSnapshots.start(self)
        DebugSelfTest.start(self)
        #endif
    }

    /// The mail engine on this Mac, when the build has one bundled.
    let sidecar = Sidecar()

    /// So the app delegate can stop the engine on the way out, where there is no environment to read.
    static weak var shared: AppModel?

    func boot() {
        phase = .loading
        bootError = nil
        /*
         * Start the engine on this Mac, and wait for the session it issues before asking it anything.
         *
         * The wait is for a process a few feet away finishing its own startup, not for a network. A build with
         * no engine bundled — running from Xcode — skips all of this and talks to whatever server is
         * configured, so development is unchanged.
         */
        sidecar.start()
        if case .notBundled = sidecar.state { bootRequests() } else { bootWithEngine() }
    }

    /// Ask the server who we are and what is in the inbox. Shared by both paths.
    private func bootRequests() {
        /*
         * Ask who we are and what is in the inbox at the same time.
         *
         * These used to run one after the other: the window sat on the app icon until the session was confirmed,
         * and only then went looking for mail — two round trips end to end before a single row appeared. On a
         * server 200ms away that is most of a cold start spent waiting twice for the same network.
         *
         * The list request carries the same session cookie, so it is refused if the session is not good; nothing
         * is painted until authState() has come back and said so. This overlaps the waiting, it does not skip
         * the check.
         */
        /*
         * Put last session's mail on screen before asking the server anything.
         *
         * This is the whole point of keeping a copy: the window opens onto your inbox rather than onto a
         * spinner, however long the server takes to confirm who you are. The rows are marked stale until the
         * real ones arrive, and if the session turns out to be invalid `signedOut` wipes both the mail and the
         * key before the sign-in screen appears.
         */
        if api.hasSession, CacheStore.enable(), let cached: [ThreadSummary] = CacheStore.load([ThreadSummary].self, from: listSlot), !cached.isEmpty {
            threads = cached
            listStale = true
            phase = .signedIn
        }
        Task {
            async let stateTask = api.authState()
            async let firstPage = try? await api.threads(query(nil))
            do {
                let state = try await stateTask
                if state.setupRequired { api.clearSession(); phase = .setup; _ = await firstPage; return }
                guard let u = state.user else { api.clearSession(); phase = .signedOut; _ = await firstPage; return }
                enter(u, firstPage: await firstPage)
            } catch {
                _ = await firstPage
                // Without a session there's nothing to retry — let the user pick another server on the sign-in screen.
                if api.hasSession { bootError = error.localizedDescription } else { phase = .signedOut }
            }
        }
    }

    /*
     * Use the engine on this Mac only once a mailbox has actually been added to it.
     *
     * A fresh install has an engine running and nothing in it. Switching to it then would take somebody who has
     * not moved their mail across yet away from the mail they still have — which is not a migration, it is a
     * logout. So an empty engine is left running and the app carries on with whatever server it was using, and
     * the engine takes over the first time it has something to serve.
     */
    private func bootWithEngine() {
        Task {
            // The engine is starting a few feet away, not across the internet; this is tenths of a second.
            for _ in 0..<100 {
                if let t = sidecar.token {
                    api.useLocalEngine(token: t)
                    bootRequests()
                    return
                }
                switch sidecar.state {
                case .empty:
                    // Nothing here yet — keep using the server this Mac was already pointed at.
                    bootRequests()
                    return
                case .failed(let why):
                    // The engine is broken, but the configured server may be fine; say so and carry on with it.
                    print("[auramail] mail engine unavailable: \(why)")
                    bootRequests()
                    return
                default:
                    break
                }
                try? await Task.sleep(for: .milliseconds(100))
            }
            // It never answered either way. The server it was using before is still there.
            bootRequests()
        }
    }

    func setup(name: String, email: String, password: String) async throws {
        let u = try await api.setup(name: name, email: email, password: password)
        enter(u)
    }

    /// What the server asked for after the password was accepted, so the second-factor screen knows what
    /// to offer. The half-finished session lives in the cookie jar; nothing here holds the password.
    var pendingFactors: [String] = []
    var pendingEnrol = false

    func login(email: String, password: String) async throws {
        switch try await api.login(email: email, password: password) {
        case .signedIn(let u):
            enter(u)
        case .needsSecondFactor(let methods, let enrol):
            pendingFactors = methods
            pendingEnrol = enrol
            phase = .secondFactor
        }
    }

    func submitSecondFactor(code: String) async throws -> Int? {
        let (user, left) = try await api.verifySecondFactor(code: code)
        pendingFactors = []
        pendingEnrol = false
        enter(user)
        return left
    }

    /// Abandon a half-finished sign-in and go back to the password screen.
    func cancelSecondFactor() {
        pendingFactors = []
        pendingEnrol = false
        api.clearSession()
        phase = .signedOut
    }

    /// `firstPage` is the inbox fetched alongside the session check at boot, so the list is already there.
    func enter(_ u: User, firstPage: Page<ThreadSummary>? = nil) {
        if lockEnabled && phase != .signedIn { locked = true }
        // Asks the keychain for a key. If it refuses, the cache stays off and the app behaves as it always did.
        CacheStore.enable()
        user = u
        phase = .signedIn
        startRealtime()
        loadChrome()
        if let page = firstPage, mailbox != .outbox, !inDrafts {
            threads = page.items
            total = page.total
            nextCursor = page.nextCursor
            listError = nil
            listLoading = false
            // This path skips reloadList entirely, so the cache has to be written here too — otherwise the
            // fastest boot, the one that already had its answer, is the one that never stores anything. The
            // same goes for warming: hooked only into reloadList, it would never run on a normal launch.
            CacheStore.save(page.items, as: listSlot)
            warmOtherMailboxes()
        } else {
            reloadList()
        }
    }

    func logout() {
        Task {
            await api.logout()
            signedOut(nil)
        }
    }

    private func signedOut(_ reason: String?) {
        realtimeTask?.cancel()
        // Signing out means signing out: the mail on disk and the key that could read it both go.
        CacheStore.wipe()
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
        loadIntegrations()
        loadOutbox()
        loadNotifications()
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
        // What you just asked for matters more than what you might ask for next.
        warmTask?.cancel()
        mailbox = box
        listStale = !threads.isEmpty
        checked = []
        selectedThread = nil
        reloadList()
    }

    func setCategory(_ c: String?) {
        guard c != category else { return }
        category = c
        listStale = !threads.isEmpty
        checked = []
        reloadList()
    }

    /// Trash and Junk offer "Delete forever" instead of "Move to Trash".
    var inTrashOrJunk: Bool {
        switch mailbox {
        case .unified(let b): return b == "trash" || b == "junk"
        case .folder(let id): return ["trash", "junk"].contains(folder(id)?.specialUse ?? "")
        default: return false
        }
    }

    var inDrafts: Bool {
        switch mailbox {
        case .unified(let b): return b == "drafts"
        case .folder(let id): return folder(id)?.specialUse == "drafts"
        default: return false
        }
    }

    /* Selection */

    func click(_ id: String, command: Bool, shift: Bool) {
        if shift, let anchor = checkAnchor ?? selectedThread, let a = threads.firstIndex(where: { $0.threadId == anchor }), let b = threads.firstIndex(where: { $0.threadId == id }) {
            let range = threads[min(a, b)...max(a, b)].map(\.threadId)
            checked.formUnion(range)
            if let s = selectedThread { checked.insert(s) }
        } else if command {
            if checked.isEmpty, let s = selectedThread, s != id { checked.insert(s) }
            if checked.contains(id) { checked.remove(id) } else { checked.insert(id) }
            checkAnchor = id
        } else {
            checked = []
            checkAnchor = id
            selectedThread = id
        }
    }

    /// Targets for an action: the multi-selection, else the open conversation.
    var targets: [String] { checked.isEmpty ? (selectedThread.map { [$0] } ?? []) : threads.map(\.threadId).filter { checked.contains($0) } }

    func loadOutbox() { Task { if let o = try? await api.outbox() { outboxItems = o.sorted { $0.createdAt > $1.createdAt } } } }
    func loadServerDrafts() { Task { if let d = try? await api.drafts() { serverDrafts = d.sorted { $0.updatedAt > $1.updatedAt } } } }
    func loadIntegrations() { Task { integrations = try? await api.integrations() } }

    func toggleUnreadOnly() {
        unreadOnly.toggle()
        listStale = !threads.isEmpty
        reloadList()
    }

    /// The slot this mailbox's first page is cached under — the view, not the cursor, so only page one is kept.
    private var listSlot: String {
        let parts = query(nil).sorted { $0.key < $1.key }.map { "\($0.key)=\($0.value ?? "")" }
        return "list|" + parts.joined(separator: "&")
    }

    private func query(_ cursor: String?) -> [String: String?] { query(cursor, for: mailbox) }

    private func query(_ cursor: String?, for box: Mailbox) -> [String: String?] {
        // Settings offers a "conversation view" switch and this used to ignore it, so turning it off changed the
        // web and did nothing here — a setting that lies about what it controls.
        box.query.merging([
            "threaded": settings.reading.conversationView ? "true" : "false",
            "limit": "50", "cursor": cursor,
            "unreadOnly": unreadOnly ? "true" : nil,
            "category": category,
        ]) { $1 }
    }

    /*
     * Fetch the mailboxes you have not opened yet, quietly, so the first switch to one is not a wait.
     *
     * Only the handful every mail client has, and only the ones with nothing cached — a folder you have opened
     * before already paints from its own rows. One at a time and well behind the list you are actually looking
     * at, because the point is to make a later click free, not to make this one slower. Cancelled the moment
     * you switch, since whatever you just asked for matters more than what you might ask for.
     */
    private var warmTask: Task<Void, Never>?

    func warmOtherMailboxes() {
        warmTask?.cancel()
        guard CacheStore.available else { return }
        /*
         * The mailboxes in the sidebar, not just the five every client has.
         *
         * Warming only the built-in ones left every folder somebody actually made — Clients, Projects, a year —
         * waiting the full round trip on its first open, which is most of the folders in a real mailbox. The
         * ones already cached are skipped, so this costs nothing on the second launch.
         *
         * Ordered: the built-ins first because they are opened most, then the person's own folders. Capped,
         * because a mailbox with eighty folders should not mean eighty requests to a server that answers in
         * half a second.
         */
        warmTask = Task { [weak self] in
            // Let the mailbox in front of the person finish first.
            try? await Task.sleep(for: .seconds(2))
            /*
             * Wait for the folder list before deciding what to warm.
             *
             * loadChrome fetches the folders alongside the first page, so at the moment warming starts they are
             * usually not here yet — and a warm that read an empty list quietly covered only the five built-in
             * mailboxes and none of the person's own, which is most of the folders in a real mailbox.
             */
            for _ in 0..<20 {
                guard let self, !Task.isCancelled else { return }
                if !self.folders.isEmpty { break }
                try? await Task.sleep(for: .milliseconds(250))
            }
            guard let me = self else { return }
            var others: [Mailbox] = [.unified("sent"), .unified("archive"), .unified("drafts"), .unified("junk"), .unified("trash")]
            others += me.folders.filter { $0.selectable && $0.specialUse == nil }.prefix(10).map { Mailbox.folder($0.id) }
            for box in others {
                guard let self, !Task.isCancelled else { return }
                guard box != self.mailbox else { continue }
                let slot = self.slot(for: box)
                if let existing: [ThreadSummary] = CacheStore.load([ThreadSummary].self, from: slot), !existing.isEmpty { continue }
                guard let page = try? await self.api.threads(self.query(nil, for: box)) else { continue }
                guard !Task.isCancelled else { return }
                CacheStore.save(page.items, as: slot)
                // A breath between each: this is housekeeping, not what anyone is waiting for.
                try? await Task.sleep(for: .milliseconds(600))
            }
        }
    }

    /// The cache slot a given mailbox's first page lives under.
    private func slot(for box: Mailbox) -> String {
        let parts = query(nil, for: box).sorted { $0.key < $1.key }.map { "\($0.key)=\($0.value ?? "")" }
        return "list|" + parts.joined(separator: "&")
    }

    func reloadList() {
        if mailbox == .outbox { loadOutbox(); return }
        if inDrafts { loadServerDrafts() }
        listTask?.cancel()
        /*
         * Show what was in THIS mailbox last time, not what was in the one you just left.
         *
         * Switching folder used to keep the previous mailbox's rows on screen, dimmed, and wait for the server —
         * so opening Archive showed you the inbox for the better part of a second even though Archive's own
         * contents were sitting in the cache from the last time you looked. The guard was `threads.isEmpty`,
         * which is never true when you are switching away from a mailbox that had mail in it.
         *
         * This mailbox's own rows come first, every time. Only when there are none — a folder never opened on
         * this Mac — do the previous mailbox's rows stay up rather than blanking the pane.
         */
        if let cached: [ThreadSummary] = CacheStore.load([ThreadSummary].self, from: listSlot), !cached.isEmpty {
            threads = cached
            listStale = true
        } else if !threads.isEmpty {
            listStale = true
        }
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
                listStale = false
                CacheStore.save(page.items, as: listSlot)
                warmOtherMailboxes()
            } catch {
                if !Task.isCancelled {
                    listError = error.localizedDescription
                    // The rows on screen are the old mailbox's. Showing them dimmed for ever would be a lie.
                    if listStale { threads = []; listStale = false }
                }
            }
        }
    }

    /// Fold the counts an action returned into the sidebar, without asking the server again.
    func applyFolderCounts(_ counts: [ActionResult.FolderCount]?) {
        guard let counts, !counts.isEmpty else { return }
        var byId: [String: ActionResult.FolderCount] = [:]
        for c in counts { byId[c.id] = c }
        folders = folders.map { f in
            guard let c = byId[f.id], c.unreadCount != f.unreadCount || c.totalCount != f.totalCount else { return f }
            var f = f
            f.unreadCount = c.unreadCount
            f.totalCount = c.totalCount
            return f
        }
    }

    /*
     * A quiet catch-up, well behind the user.
     *
     * Almost always it changes nothing — the optimistic update and the server agree. It is here for what this
     * app cannot work out alone: a thread action touching messages it never loaded, a rule firing on the
     * server, another device acting at the same moment. Coalesced, so holding a key down over a dozen
     * conversations costs one reload rather than a dozen.
     */
    private var reconcileTask: Task<Void, Never>?
    func scheduleReconcile() {
        reconcileTask?.cancel()
        reconcileTask = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(1200))
            guard !Task.isCancelled else { return }
            self?.refresh()
        }
    }

    func refresh() {
        if mailbox == .outbox { loadOutbox(); return }
        if inDrafts { loadServerDrafts() }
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

    func act(_ ids: [String], _ action: String, folderId: String? = nil, labelId: String? = nil, category: String? = nil) {
        guard !ids.isEmpty else { return }
        let before = threads
        let removes: Set = ["archive", "trash", "delete", "spam", "not_spam", "move"]
        let categoryChangeHides = action == "categorize" && self.category != nil && category != self.category
        if removes.contains(action) || categoryChangeHides {
            /*
             * Open the next conversation rather than emptying the pane.
             *
             * Archiving used to leave you looking at nothing, so working down a mailbox meant archive, click,
             * read, archive, click — half of it spent re-finding your place. The web has advanced to the next
             * message since it shipped.
             */
            let next: String? = {
                guard let s = selectedThread, ids.contains(s), let i = threads.firstIndex(where: { $0.threadId == s }) else { return selectedThread }
                let rest = threads.enumerated().filter { !ids.contains($0.element.threadId) }
                return (rest.first { $0.offset > i } ?? rest.last { $0.offset < i })?.element.threadId
            }()
            threads.removeAll { ids.contains($0.threadId) }
            checked.subtract(ids)
            if let s = selectedThread, ids.contains(s) { selectedThread = next }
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
                let result = try await api.act(ActionRequest(action: action, threadIds: ids, folderId: folderId, labelId: labelId, category: category))
                let n = ids.count > 1 ? "\(ids.count) conversations " : ""
                let msg = ["archive": "archived", "trash": "moved to Trash", "delete": "deleted permanently", "spam": "marked as junk",
                           "not_spam": "moved to Inbox", "move": "moved", "label": "labelled", "unlabel": "label removed",
                           "categorize": "recategorized"][action]
                /*
                 * Undo, on the actions that move mail out from under you.
                 *
                 * Archive is one unmodified key. Until now the toast that told you it had happened offered no way
                 * back, so a mistyped `e` meant going to find the mail in Archive and moving it home by hand —
                 * while the web has offered Undo on every one of these since it shipped. The toast already
                 * supported an action; nothing was passing one.
                 *
                 * It undoes by moving the mail back to the folder it came from, which is what the web does. Not
                 * offered for a permanent delete, because there is genuinely nothing to undo, and not across
                 * accounts or when the source folder cannot be identified.
                 */
                let undoable = ["archive", "trash", "spam", "not_spam", "move"]
                let sources = Dictionary(grouping: before.filter { ids.contains($0.threadId) }, by: { $0.latest.folderId })
                if let msg {
                    let text = n.isEmpty ? msg.prefix(1).uppercased() + msg.dropFirst() : n + msg
                    if undoable.contains(action), sources.count == 1, let (home, rows) = sources.first {
                        show(String(text), action: "Undo") { [weak self] in
                            self?.act(rows.map(\.threadId), "move", folderId: home)
                        }
                    } else {
                        show(String(text))
                    }
                }
                if !removes.contains(action) { threadReload += 1 }
                // The badges come back with the result; reloading the whole list to learn them was a round trip
                // spent on something the server had already told us.
                applyFolderCounts(result?.folders)
                scheduleReconcile()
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
        guard !q.isEmpty || searchFilters.isActive else { searchResults = nil; searchTotal = nil; return }
        searching = true
        searchTask = Task {
            try? await Task.sleep(for: .milliseconds(300))
            if Task.isCancelled { return }
            defer { if !Task.isCancelled { searching = false } }
            do {
                let r = try await api.search(searchFilters.query(q, cursor: nil))
                if Task.isCancelled { return }
                searchResults = r.items
                searchTotal = r.total
                searchTookMs = r.tookMs
                searchCursor = r.nextCursor
                if !q.isEmpty { recentSearches = ([q] + recentSearches.filter { $0 != q }).prefix(6).map { $0 } }
            } catch {
                if !Task.isCancelled { show(error.localizedDescription) }
            }
        }
    }

    func loadMoreSearch() {
        guard let cursor = searchCursor, !searching else { return }
        searching = true
        let q = searchText.trimmingCharacters(in: .whitespaces)
        Task {
            defer { searching = false }
            if let r = try? await api.search(searchFilters.query(q, cursor: cursor)) {
                let seen = Set((searchResults ?? []).map(\.id))
                searchResults = (searchResults ?? []) + r.items.filter { !seen.contains($0.id) }
                searchCursor = r.nextCursor
            }
        }
    }

    /// Whether search results should replace the list.
    var searchActive: Bool { searchResults != nil && (!searchText.trimmingCharacters(in: .whitespaces).isEmpty || searchFilters.isActive) }

    func loadNotifications() { Task { if let n = try? await api.notifications() { notificationItems = n } } }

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
                    compose = ComposeDraft(sendRequest: req)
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
        case .outbox: return "Outbox"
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
        case "outbox:updated":
            if let item = e.item {
                if let i = outboxItems.firstIndex(where: { $0.id == item.id }) { outboxItems[i] = item } else { outboxItems.insert(item, at: 0) }
                if item.status == "failed" { show("Couldn’t send “\(item.subject)”", action: "Outbox") { [weak self] in self?.area = .mail; self?.open(.outbox) } }
            }
        case "notification:new":
            if let n = e.notification {
                notificationItems.removeAll { $0.id == n.id }
                notificationItems.insert(n, at: 0)
                SystemNotifications.shared.post(n, model: self)
            }
        case "settings:updated": if let s = e.settings, saveState != .saving { settings = s }
        case "status:updated":
            if let st = e.status {
                if let i = statuses.firstIndex(where: { $0.accountId == st.accountId }) { statuses[i] = st } else { statuses.append(st) }
            }
        case "sync:progress":
            if let id = e.accountId, let i = statuses.firstIndex(where: { $0.accountId == id }), let done = e.done, let total = e.total {
                statuses[i].sync.inProgress = done < total
                statuses[i].sync.progress = .init(done: done, total: total, folder: e.folder ?? "", phase: e.phase)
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
