import Foundation

// Phase 2: drafts, outbox, cloud files, calendar, contacts autocomplete, AI in mail, divert log, notifications.
// Mirrors shared/types.ts and server/src/routes/{drafts,send,cloud,calendar,contacts,ai,filters,notifications}.ts.

struct DraftRequest: Codable, Hashable {
    var accountId: String?
    var to: [Address]?
    var cc: [Address]?
    var bcc: [Address]?
    var subject: String?
    var html: String?
    var text: String?
    var mode: String?
    var relatedMessageId: String?
    var attachments: [AttachmentRef]?
    var encrypt: Bool?
    var sign: Bool?
}

struct ServerDraft: Codable, Identifiable, Hashable {
    let id: String
    var accountId: String?
    var request: DraftRequest
    var updatedAt: Double
}

struct OutboxItem: Codable, Identifiable, Hashable {
    let id: String
    var accountId: String
    var status: String          // queued | sending | sent | failed | cancelled
    var sendAt: Double
    var subject: String
    var to: [Address]
    var error: String?
    var createdAt: Double
}

struct CloudFile: Codable, Identifiable, Hashable {
    let id: String
    var name: String
    var size: Int
    var mimeType: String
    var modifiedAt: Double
    var provider: String
}

struct CalendarEventDraft: Codable, Hashable {
    var title: String
    var start: String
    var end: String
    var allDay: Bool
    var location: String?
    var description: String?
    var sourceMessageId: String?
    var json: [String: Any] {
        var d: [String: Any] = ["title": title, "start": start, "end": end, "allDay": allDay]
        if let location { d["location"] = location }
        if let description { d["description"] = description }
        if let sourceMessageId { d["sourceMessageId"] = sourceMessageId }
        return d
    }
}

struct CreateEventResponse: Codable { var created: Bool; var htmlLink: String?; var templateUrl: String; var error: String? }

struct ContactHit: Codable, Identifiable, Hashable { let id: String; var email: String; var name: String; var isFavorite: Bool? }

struct AISummary: Codable, Hashable { var summary: String; var keyPoints: [String]; var actionItems: [String]; var cached: Bool? }
struct ReplySuggestion: Codable, Identifiable, Hashable { let id: String; var label: String; var text: String; var source: String }
struct AISuggestions: Codable { var suggestions: [ReplySuggestion] }
struct AIDraftResponse: Codable { var subject: String?; var html: String; var text: String; var provider: String; var cached: Bool; var usedAttachments: [String] }
struct AIRewriteResponse: Codable { var text: String; var cached: Bool? }
struct WritingSuggestion: Codable, Identifiable, Hashable {
    let id: String
    var kind: String
    var message: String
    var original: String
    var replacement: String
    var start: Int
    var end: Int
}

struct DivertLogEntry: Codable, Identifiable, Hashable {
    let id: String
    var filterId: String?
    var filterName: String
    var messageId: String?
    var threadId: String?
    var accountId: String
    var from: Address
    var subject: String
    var forwardedTo: String
    var status: String          // queued | sending | sent | failed | cancelled | skipped
    var error: String?
    var createdAt: Double
    var sentAt: Double?
}

struct AppNotification: Codable, Identifiable, Hashable {
    let id: String
    var type: String            // new_mail | calendar | system | send_failed
    var title: String
    var body: String
    var messageId: String?
    var threadId: String?
    var accountId: String?
    var event: CalendarEventDraft?
    var isRead: Bool
    var createdAt: Double
}

extension APIClient {
    /* Drafts (stored encrypted on the server, not on this Mac) */
    func drafts() async throws -> [ServerDraft] { try await get("/drafts") }
    func saveDraft(id: String?, accountId: String?, request: DraftRequest) async throws -> ServerDraft {
        let req = try JSONSerialization.jsonObject(with: try encoder.encode(request))
        let body: [String: Any] = ["accountId": accountId.map { $0 as Any } ?? NSNull(), "request": req]
        if let id {
            do { return try await call("PUT", "/drafts/\(seg(id))", json: body) }
            catch let e as APIError where e.status == 404 { return try await call("POST", "/drafts", json: body) }
        }
        return try await call("POST", "/drafts", json: body)
    }
    func deleteDraft(_ id: String) async throws { try await perform("DELETE", "/drafts/\(seg(id))") }

    /* Outbox */
    func outbox() async throws -> [OutboxItem] { try await get("/send/outbox") }
    func retrySend(_ id: String) async throws { try await perform("POST", "/send/\(seg(id))/retry") }

    /* Cloud */
    func cloudFiles(provider: String, query: String) async throws -> [CloudFile] { try await get("/cloud/files", ["provider": provider, "q": query]) }
    func attachFromCloud(provider: String, fileId: String) async throws -> UploadedFile { try await call("POST", "/cloud/attach", json: ["provider": provider, "fileId": fileId]) }
    func saveToCloud(provider: String, messageId: String, attachmentId: String) async throws -> String? {
        struct R: Decodable { let url: String? }
        let r: R = try await call("POST", "/cloud/save-attachment", json: ["provider": provider, "messageId": messageId, "attachmentId": attachmentId])
        return r.url
    }

    /* Calendar */
    func createEvent(provider: String, event: CalendarEventDraft) async throws -> CreateEventResponse {
        try await call("POST", "/calendar/events", json: ["provider": provider, "event": event.json, "timeZone": TimeZone.current.identifier])
    }
    func icsFile(_ event: CalendarEventDraft) async throws -> Data { try await callRaw("POST", "/calendar/ics", json: ["event": event.json]) }

    /* Contacts */
    func autocomplete(_ q: String) async throws -> [ContactHit] { try await get("/contacts/autocomplete", ["q": q, "limit": "8"]) }

    /* AI in mail */
    func summarize(threadId: String?, messageId: String?) async throws -> AISummary {
        try await call("POST", "/ai/summarize", json: threadId.map { ["threadId": $0] } ?? ["messageId": messageId ?? ""])
    }
    func suggestions(messageId: String) async throws -> [ReplySuggestion] { (try await call("POST", "/ai/suggestions", json: ["messageId": messageId]) as AISuggestions).suggestions }
    func extractEvent(messageId: String) async throws -> CalendarEventDraft? {
        struct R: Decodable { let event: CalendarEventDraft? }
        return (try await call("POST", "/ai/extract-event", json: ["messageId": messageId]) as R).event
    }
    func aiDraft(_ body: [String: Any]) async throws -> AIDraftResponse { try await call("POST", "/ai/draft", json: body) }
    /// The named things a reply can be told to do (and free text works in the same call).
    func replyCommands() async throws -> [ReplyCommand] { try await get("/ai/commands") }
    func runCommand(_ command: String, messageId: String?, accountId: String?) async throws -> AIDraftResponse {
        var body: [String: Any] = ["command": command]
        if let messageId { body["messageId"] = messageId }
        if let accountId { body["accountId"] = accountId }
        return try await call("POST", "/ai/command", json: body)
    }
    /// A suggestion went into the composer — park it so that whatever is sent becomes the lesson.
    func suggestionUsed(messageId: String, text: String, source: String?) async {
        var body: [String: Any] = ["messageId": messageId, "text": text]
        if let source { body["source"] = source }
        _ = try? await call("POST", "/ai/suggestions/used", json: body) as [String: Bool]
    }
    func aiRewrite(text: String, action: String) async throws -> AIRewriteResponse { try await call("POST", "/ai/rewrite", json: ["text": text, "action": action, "html": false]) }
    func writingCheck(_ text: String) async throws -> [WritingSuggestion] { try await call("POST", "/ai/writing-check", json: ["text": text]) }

    /* Divert log */
    func diverts(limit: Int = 200) async throws -> [DivertLogEntry] { try await get("/filters/diverts", ["limit": String(limit)]) }
    func clearDiverts() async throws -> Int {
        struct R: Decodable { let removed: Int? }
        return (try await call("DELETE", "/filters/diverts") as R).removed ?? 0
    }

    /* Notifications */
    func notifications() async throws -> [AppNotification] { try await get("/notifications") }
    func markNotificationRead(_ id: String) async throws { try await perform("POST", "/notifications/\(seg(id))/read") }
}
