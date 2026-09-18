import Foundation

// Phase 3 areas: Ask AI, Contacts, Notifications centre, Status, Advanced search.
// Mirrors shared/types.ts and server/src/routes/{ai,contacts,notifications,status,search}.ts.

struct Contact: Codable, Identifiable, Hashable {
    let id: String
    var email: String
    var name: String
    var domain: String
    var tld: String
    var receivedCount: Int
    var sentCount: Int
    var firstSeenAt: Double
    var lastSeenAt: Double
    var isFavorite: Bool
    var accountIds: [String]
    var notes: String
    var source: String
    var display: String { name.isEmpty ? email : name }
}

struct ContactsResponse: Codable {
    struct Facet: Codable, Hashable { var domain: String?; var tld: String?; var count: Int }
    var contacts: [Contact]
    var domains: [Facet]
    var tlds: [Facet]
    var total: Int
}

struct AskReference: Codable, Hashable, Identifiable {
    var messageId: String
    var threadId: String
    var accountId: String
    var subject: String
    var from: Address
    var date: Double
    var snippet: String
    var id: String { messageId }
}

struct AskMessage: Codable, Hashable {
    var role: String
    var content: String
    var references: [AskReference]?
    var createdAt: Double
}

struct AskConversation: Codable, Identifiable, Hashable {
    let id: String
    var title: String
    var messages: [AskMessage]
    var updatedAt: Double
}

struct AskResponse: Codable {
    var answer: String
    var references: [AskReference]
    var conversationId: String
    var cached: Bool?
    var provider: String?
}

struct SearchFilters: Equatable {
    var scope = "all"            // all | account | folder
    var accountId: String?
    var folderId: String?
    var from = ""
    var hasAttachment = false
    var unread = false
    var after: Date?
    var before: Date?
    var category: String?
    var isActive: Bool { scope != "all" || !from.isEmpty || hasAttachment || unread || after != nil || before != nil || category != nil }

    func query(_ q: String, cursor: String?) -> [String: String?] {
        let day: (Date?) -> String? = { $0.map { DashboardWeek.iso.string(from: $0) } }
        return ["q": q, "scope": scope, "accountId": scope != "all" ? accountId : nil, "folderId": scope == "folder" ? folderId : nil,
                "from": from.isEmpty ? nil : from, "hasAttachment": hasAttachment ? "true" : nil, "unread": unread ? "true" : nil,
                "after": day(after), "before": day(before), "category": category, "limit": "50", "cursor": cursor]
    }
}

extension APIClient {
    /* Contacts */
    func contacts(q: String, domain: String?, tld: String?, favorite: Bool, sort: String) async throws -> ContactsResponse {
        try await get("/contacts", ["q": q, "domain": domain, "tld": tld, "favorite": favorite ? "true" : nil, "sort": sort, "limit": "1000"])
    }
    func createContact(email: String, name: String, notes: String) async throws -> Contact {
        try await call("POST", "/contacts", json: ["email": email, "name": name, "notes": notes])
    }
    func updateContact(_ id: String, _ patch: [String: Any]) async throws -> Contact { try await call("PATCH", "/contacts/\(seg(id))", json: patch) }
    func deleteContact(_ id: String) async throws { try await perform("DELETE", "/contacts/\(seg(id))") }

    /* Ask AI */
    func askConversations() async throws -> [AskConversation] { try await get("/ai/conversations") }
    func askConversation(_ id: String) async throws -> AskConversation { try await get("/ai/conversations/\(seg(id))") }
    func deleteAskConversation(_ id: String) async throws { try await perform("DELETE", "/ai/conversations/\(seg(id))") }
    func ask(question: String, conversationId: String?, accountId: String?) async throws -> AskResponse {
        var body: [String: Any] = ["question": question]
        if let conversationId { body["conversationId"] = conversationId }
        if let accountId { body["accountId"] = accountId }
        return try await call("POST", "/ai/ask", json: body)
    }

    /* Notifications centre */
    func markAllNotificationsRead() async throws { try await perform("POST", "/notifications/read-all") }
    func clearNotifications() async throws { try await perform("DELETE", "/notifications") }

    /* Status */
    func checkStatus(_ accountId: String) async throws -> AccountStatus { try await call("POST", "/status/\(seg(accountId))/check") }
}
