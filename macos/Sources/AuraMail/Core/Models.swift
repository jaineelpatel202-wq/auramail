import Foundation

// Mirrors shared/types.ts (only what the app uses). Everything lives in memory only.

struct User: Codable, Equatable, Identifiable, Hashable {
    let id: String
    var name: String
    var email: String
    var role: String?
    var disabled: Bool?
    var createdAt: Double?
    var lastLoginAt: Double?
    var isAdmin: Bool { role == "admin" }
}

struct AuthState: Codable { let setupRequired: Bool; let user: User? }
struct UserEnvelope: Codable { let user: User }
struct ApiErrorBody: Decodable {
    struct Details: Decodable { let passwordRequired: Bool? }
    let error: String?
    let details: Details?
    private enum K: String, CodingKey { case error, details }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        error = try? c.decodeIfPresent(String.self, forKey: .error)
        details = try? c.decodeIfPresent(Details.self, forKey: .details)   // details can be any shape (e.g. validation issues)
    }
}
struct OkResponse: Codable { let ok: Bool? }

enum FavoriteItem: Codable, Hashable {
    case mailbox(String)
    case folder(String)
    case label(String)

    private enum K: String, CodingKey { case kind, mailbox, folderId, labelId }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        switch try c.decode(String.self, forKey: .kind) {
        case "folder": self = .folder(try c.decode(String.self, forKey: .folderId))
        case "label": self = .label(try c.decode(String.self, forKey: .labelId))
        default: self = .mailbox(try c.decode(String.self, forKey: .mailbox))
        }
    }
    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: K.self)
        switch self {
        case .mailbox(let m): try c.encode("mailbox", forKey: .kind); try c.encode(m, forKey: .mailbox)
        case .folder(let f): try c.encode("folder", forKey: .kind); try c.encode(f, forKey: .folderId)
        case .label(let l): try c.encode("label", forKey: .kind); try c.encode(l, forKey: .labelId)
        }
    }
    var json: [String: String] {
        switch self {
        case .mailbox(let m): return ["kind": "mailbox", "mailbox": m]
        case .folder(let f): return ["kind": "folder", "folderId": f]
        case .label(let l): return ["kind": "label", "labelId": l]
        }
    }
    static let defaults: [FavoriteItem] = ["inbox", "flagged", "drafts", "sent", "junk", "archive", "trash"].map { .mailbox($0) }
}

/// Full mirror of shared UserSettings. The server always returns every field (defaults merged in).
struct UserSettings: Codable, Equatable {
    struct Appearance: Codable, Equatable {
        var mode = "light"
        var accent = "blue"
        var backdrop = "aurora"
        var glass = "standard"
        /// "glass" is the frosted look; "solid" is flat panels with a real border and no blur.
        var surface = "glass"
        var density = "comfortable"
        var fontSize = "medium"
        var reduceMotion = false
        var emailBodyTheme = "paper"
    }
    struct Reading: Codable, Equatable {
        var markAsReadOnOpen = false
        var markAsReadDelaySeconds = 0
        var conversationView = true
        var showFollowUpTags = true
        var blockRemoteImages = false
        var openMode = "split"
        /// Which end of a conversation comes first: "newest" puts the latest reply at the top.
        var threadOrder = "newest"
    }
    struct Sidebar: Codable, Equatable { var favorites = FavoriteItem.defaults }
    struct Sending: Codable, Equatable {
        var undoSendSeconds = 10
        var defaultAccountId: String?
        var defaultReply = "reply"
        var encryptByDefault = false
    }
    struct Notifications: Codable, Equatable {
        var enabled = true
        var push = true
        var sound = false
        var inboxOnly = true
        var showPreview = true
        var showWhileOpen = true
        var calendarSuggestions = true
    }
    struct AI: Codable, Equatable {
        var provider = "local"
        var ollamaUrl = "http://127.0.0.1:11434"
        var ollamaModel = "llama3.2:3b"
        var compatibleUrl = "http://127.0.0.1:1234/v1"
        var compatibleModel = ""
        var compatibleApiKey = ""
        var tone = "professional"
        var learnFromSent = true
        var smartSuggestions = true
        var writingAssist = true
        var cacheResponses = true
        var includeAttachments = true
        /// Private Gemma model run inside the server (provider "gemma"): "gemma3-1b" | "gemma4-e2b"
        var gemmaModel = "gemma3-1b"
        /// Match past emails by meaning with EmbeddingGemma
        var semanticMemory = true
        /// AuraAI: bring notes and sender knowledge into AI features
        var auraMemory = true
        /// AuraAI: learn from AI drafts the user sends
        var auraLessons = true
    }
    struct Spam: Codable, Equatable { var enabled = true; var sensitivity = "medium"; var moveToJunk = true }
    struct Sync: Codable, Equatable { var initialDays = 90; var pollMinutes = 5 }

    var appearance = Appearance()
    var reading = Reading()
    var sidebar = Sidebar()
    var sending = Sending()
    var notifications = Notifications()
    var ai = AI()
    var spam = Spam()
    var sync = Sync()

    static let fallback = UserSettings()
}

/// Tolerant decoding: older servers don't send the newer AI keys, so every field falls back to its default.
extension UserSettings.AI {
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let d = Self()
        func v<T: Decodable>(_ k: CodingKeys, _ fallback: T) -> T { (try? c.decodeIfPresent(T.self, forKey: k)) ?? fallback }
        self.init(provider: v(.provider, d.provider), ollamaUrl: v(.ollamaUrl, d.ollamaUrl), ollamaModel: v(.ollamaModel, d.ollamaModel),
                  compatibleUrl: v(.compatibleUrl, d.compatibleUrl), compatibleModel: v(.compatibleModel, d.compatibleModel),
                  compatibleApiKey: v(.compatibleApiKey, d.compatibleApiKey), tone: v(.tone, d.tone), learnFromSent: v(.learnFromSent, d.learnFromSent),
                  smartSuggestions: v(.smartSuggestions, d.smartSuggestions), writingAssist: v(.writingAssist, d.writingAssist),
                  cacheResponses: v(.cacheResponses, d.cacheResponses), includeAttachments: v(.includeAttachments, d.includeAttachments),
                  gemmaModel: v(.gemmaModel, d.gemmaModel), semanticMemory: v(.semanticMemory, d.semanticMemory),
                  auraMemory: v(.auraMemory, d.auraMemory), auraLessons: v(.auraLessons, d.auraLessons))
    }
}

struct ServerEndpoint: Codable, Hashable {
    var host: String
    var port: Int
    var secure: Bool
    var user: String
}

struct Account: Codable, Identifiable, Hashable {
    let id: String
    var email: String
    var displayName: String
    var color: String
    var provider: String?
    var syncEnabled: Bool?
    var syncDays: Int?
    var sortOrder: Int?
    var saveCopyToSent: String?
    /// Set when the mailbox is signed in with Google/Microsoft rather than a password ("google" | "microsoft").
    var oauthProvider: String?
    /// When the mailbox was last signed in, epoch ms. Refreshed on every link and relink.
    var oauthConnectedAt: Double?
    /// The OAuth grant expired or was revoked — offer a Reconnect button.
    var needsReconnect: Bool?
    var imap: ServerEndpoint?
    var smtp: ServerEndpoint?
    var createdAt: Double?
    var lastSyncAt: Double?
    var title: String { displayName.isEmpty ? email : displayName }
    var label: String { displayName.isEmpty ? email : "\(displayName) — \(email)" }
    /// "Google" / "Microsoft" when this mailbox signs in with OAuth.
    var oauthName: String? {
        switch oauthProvider {
        case "google": return "Google"
        case "microsoft": return "Microsoft"
        default: return nil
        }
    }
}

struct ProviderPreset: Codable, Identifiable, Hashable {
    struct Endpoint: Codable, Hashable { var host: String; var port: Int; var secure: Bool }
    let id: String
    var name: String
    var imap: Endpoint
    var smtp: Endpoint
    var note: String?
}

struct ConnectionTestResult: Codable {
    struct Imap: Codable { var ok: Bool; var error: String?; var latencyMs: Int?; var folderCount: Int? }
    struct Smtp: Codable { var ok: Bool; var error: String?; var latencyMs: Int? }
    var imap: Imap
    var smtp: Smtp
}

struct AccountStatus: Codable, Identifiable {
    struct Imap: Codable { var state: String; var host: String?; var lastConnectedAt: Double?; var lastError: String?; var latencyMs: Int?; var idleSupported: Bool?; var lastEventAt: Double? }
    struct Smtp: Codable { var state: String; var host: String?; var lastCheckedAt: Double?; var lastError: String?; var latencyMs: Int? }
    struct Progress: Codable { var done: Int; var total: Int; var folder: String; var phase: String? }
    struct SyncInfo: Codable {
        var lastSyncAt: Double?; var nextSyncAt: Double?; var inProgress: Bool; var progress: Progress?
        var messagesStored: Int?; var folderCount: Int?
        /// Synced folders whose history hasn't been walked back to the start of the sync window yet.
        var historyPending: Int?
        /// True while older mail is actually being fetched.
        var historyRunning: Bool?
    }
    var accountId: String
    var email: String?
    var imap: Imap
    var smtp: Smtp
    var sync: SyncInfo
    var id: String { accountId }
}

struct Folder: Codable, Identifiable, Hashable {
    let id: String
    let accountId: String
    var name: String
    var path: String
    var delimiter: String?
    var parentId: String?
    var depth: Int
    var specialUse: String?
    var unreadCount: Int
    var totalCount: Int
    var selectable: Bool
}

/// What an action did, and the folder counts it changed — so the badges need no extra round trip.
struct ActionResult: Codable {
    struct FolderCount: Codable { let id: String; let unreadCount: Int; let totalCount: Int }
    let affected: Int
    let folders: [FolderCount]
}

struct MailLabel: Codable, Identifiable, Hashable {
    let id: String
    var name: String
    var color: String
    var sortOrder: Int?
    var unreadCount: Int
}

struct Address: Codable, Hashable {
    var name: String
    var address: String
    var display: String { name.isEmpty ? address : name }
    var full: String { name.isEmpty ? address : "\(name) <\(address)>" }
}

struct AttachmentMeta: Codable, Hashable, Identifiable {
    let id: String
    var filename: String
    var contentType: String
    var size: Int
    var contentId: String?
    var inline: Bool
}

struct MessageSummary: Codable, Identifiable, Hashable {
    let id: String
    let accountId: String
    let folderId: String
    let threadId: String
    var subject: String
    var from: Address
    var to: [Address]
    var snippet: String
    var date: Double
    var seen: Bool
    var flagged: Bool
    var isOutgoing: Bool
    var hasAttachments: Bool
    var labelIds: [String]?
    var category: String?
    var isDraft: Bool?
    var isSpam: Bool?
    var isFollowUp: Bool?
    var isEncrypted: Bool?
}

struct Security: Codable, Hashable { var pgp: String; var signatureValid: Bool?; var signedBy: String? }

struct MessageDetail: Codable, Identifiable, Hashable {
    let id: String
    let accountId: String
    let folderId: String
    let threadId: String
    var subject: String
    var from: Address
    var to: [Address]
    var cc: [Address]
    var bcc: [Address]
    var replyTo: [Address]
    var snippet: String
    var date: Double
    var seen: Bool
    var flagged: Bool
    var isOutgoing: Bool
    var attachments: [AttachmentMeta]
    var labelIds: [String]?
    var html: String?
    var text: String?
    /// The body has not been downloaded yet — ask for it with `api.message(id)` when it needs to be shown.
    var bodyPending: Bool?
    var security: Security?
    var category: String?
    var isDraft: Bool?
    var isSpam: Bool?
    var isFollowUp: Bool?
}

/// One message of a conversation, as the reading pane will list it — enough to draw the row, nothing more.
/// Mirrors shared/types.ts `ThreadOutlineEntry`.
struct ThreadOutlineEntry: Codable, Identifiable, Hashable {
    let id: String
    let accountId: String
    let folderId: String
    var from: Address
    var date: Double
    var seen: Bool
    var flagged: Bool
    var isOutgoing: Bool
    var isDraft: Bool
    var isSpam: Bool
    var hasAttachments: Bool
    var category: String
    var labelIds: [String]
}

struct ThreadSummary: Codable, Identifiable, Hashable {
    var id: String { threadId }
    let threadId: String
    var latest: MessageSummary
    var messageCount: Int
    var unreadCount: Int
    var hasAttachments: Bool
    var flagged: Bool
    var participants: [Address]
    var isFollowUp: Bool
    var lastDate: Double
    var labelIds: [String]?
    /// The conversation's messages, when the server sent them. See `provisionalDetail`.
    var outline: [ThreadOutlineEntry]?

    /*
     * The conversation drawn from this row, for the moment between the click and the server's answer.
     *
     * Every message here is real: the ids, senders, dates and read state come from the outline, which is the
     * reading pane's own row set under the reading pane's own de-duplication. So nothing appears, moves or
     * vanishes when the real reply lands — the cards gain their text.
     *
     * `bodyPending` is deliberately left nil. Setting it would make each card fetch its own body, which is the
     * wait this exists to remove. The one message this row fully describes carries its snippet, so there is
     * something real to read at once.
     */
    var provisionalDetail: ThreadDetail? {
        guard let outline, !outline.isEmpty else { return nil }
        let messages = outline.map { e -> MessageDetail in
            if e.id == latest.id {
                return MessageDetail(
                    id: e.id, accountId: e.accountId, folderId: e.folderId, threadId: threadId,
                    subject: latest.subject, from: latest.from, to: latest.to, cc: [], bcc: [], replyTo: [],
                    snippet: latest.snippet, date: e.date, seen: e.seen, flagged: e.flagged,
                    isOutgoing: e.isOutgoing, attachments: [], labelIds: e.labelIds,
                    html: nil, text: latest.snippet.isEmpty ? nil : latest.snippet, bodyPending: nil,
                    security: nil, category: e.category, isDraft: e.isDraft, isSpam: e.isSpam, isFollowUp: nil,
                )
            }
            return MessageDetail(
                id: e.id, accountId: e.accountId, folderId: e.folderId, threadId: threadId,
                subject: "", from: e.from, to: [], cc: [], bcc: [], replyTo: [],
                snippet: "", date: e.date, seen: e.seen, flagged: e.flagged,
                isOutgoing: e.isOutgoing, attachments: [], labelIds: e.labelIds,
                html: nil, text: nil, bodyPending: nil,
                security: nil, category: e.category, isDraft: e.isDraft, isSpam: e.isSpam, isFollowUp: nil,
            )
        }
        return ThreadDetail(threadId: threadId, subject: latest.subject, messages: messages)
    }
}

struct ThreadDetail: Codable { let threadId: String; var subject: String; var messages: [MessageDetail] }

/// Decoded preview of an attachment (GET /attachments/:messageId/:attachmentId/preview). Mirrors
/// shared/types.ts `AttachmentPreview`: Word/RTF arrive as sanitized HTML, spreadsheets as rows.
struct AttachmentPreview: Codable {
    struct Sheet: Codable { var name: String; var rows: [[String]] }
    var kind: String            // image | pdf | html | text | table | unsupported
    var filename: String
    var contentType: String
    var size: Int
    var html: String?
    var text: String?
    var sheets: [Sheet]?
    var truncated: Bool?
}

/// One of the named reply commands offered by the server (GET /ai/commands).
struct ReplyCommand: Codable, Identifiable, Hashable {
    let id: String
    var label: String
    var hint: String
    var replyOnly: Bool
}

struct Page<T: Codable>: Codable { var items: [T]; var nextCursor: String?; var total: Int? }

struct SearchResponse: Codable { var items: [MessageSummary]; var total: Int; var nextCursor: String?; var tookMs: Double? }

struct ActionRequest: Encodable {
    var action: String
    var threadIds: [String]?
    var messageIds: [String]?
    var folderId: String?
    var labelId: String?
    var category: String?
}

enum AttachmentRef: Codable, Hashable {
    case upload(uploadId: String)
    case forward(messageId: String, attachmentId: String)

    private enum K: String, CodingKey { case kind, uploadId, messageId, attachmentId }
    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: K.self)
        switch self {
        case .upload(let id):
            try c.encode("upload", forKey: .kind); try c.encode(id, forKey: .uploadId)
        case .forward(let m, let a):
            try c.encode("forward", forKey: .kind); try c.encode(m, forKey: .messageId); try c.encode(a, forKey: .attachmentId)
        }
    }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        if try c.decode(String.self, forKey: .kind) == "upload" {
            self = .upload(uploadId: try c.decode(String.self, forKey: .uploadId))
        } else {
            self = .forward(messageId: try c.decode(String.self, forKey: .messageId), attachmentId: try c.decode(String.self, forKey: .attachmentId))
        }
    }
}

struct SendRequest: Codable {
    var accountId: String
    var to: [Address]
    var cc: [Address]
    var bcc: [Address]
    var subject: String
    var html: String
    var text: String?
    var mode: String
    var relatedMessageId: String?
    var attachments: [AttachmentRef]
    var encrypt: Bool?
    var sign: Bool?
    var draftId: String?
    var replacesMessageId: String?
}

struct SendResponse: Codable { let outboxId: String; let undoSeconds: Int }
struct CancelSendResponse: Codable { let ok: Bool; let request: SendRequest?; let reason: String? }
struct UploadedFile: Codable { let id: String; let filename: String; let size: Int }

struct Signature: Codable, Identifiable, Hashable {
    let id: String
    var accountId: String?
    var name: String
    var html: String
    var isDefaultNew: Bool
    var isDefaultReply: Bool
}

struct NewMailPreview: Codable { let messageId: String; let threadId: String; let from: Address; let subject: String }

struct RealtimeEvent: Decodable {
    let type: String
    let notification: AppNotification?
    let item: OutboxItem?
    let messages: [NewMailPreview]?
    let settings: UserSettings?
    let status: AccountStatus?
    let accountId: String?
    let done: Int?
    let total: Int?
    let folder: String?
    /// "older" while the server is walking back through history — a long job worth naming in the UI.
    let phase: String?
}
