import Foundation

// Automated filters (server/src/routes/filters.ts, shared MailFilter).

struct FilterCondition: Codable, Hashable {
    var field: String
    var `operator`: String
    var value: String
    var json: [String: Any] { ["field": field, "operator": `operator`, "value": value] }
}

struct FilterAction: Codable, Hashable {
    var type: String
    var folderId: String?
    var category: String?
    /// For "forward" (divert): the address matching new mail is forwarded to
    var to: String?
    var json: [String: Any] {
        var d: [String: Any] = ["type": type]
        if type == "move" { d["folderId"] = folderId ?? "" }
        if type == "categorize" { d["category"] = category ?? "work" }
        if type == "forward" { d["to"] = (to ?? "").trimmingCharacters(in: .whitespaces) }
        return d
    }
    static func blank(_ type: String) -> FilterAction {
        FilterAction(type: type, folderId: type == "move" ? "" : nil, category: type == "categorize" ? "work" : nil, to: type == "forward" ? "" : nil)
    }
}

struct MailFilter: Codable, Identifiable, Hashable {
    let id: String
    var name: String
    var accountId: String?
    var enabled: Bool
    var priority: Int?
    var matchType: String
    var conditions: [FilterCondition]
    var actions: [FilterAction]
    var stopProcessing: Bool
    var matchCount: Int?
    var lastMatchedAt: Double?
}

struct FilterTestResult: Codable { var matched: Int; var sample: [MessageSummary] }
struct FilterRunResult: Codable { var matched: Int; var affected: Int }

extension APIClient {
    func filters() async throws -> [MailFilter] { try await get("/filters") }
    func createFilter(_ body: [String: Any]) async throws -> MailFilter { try await call("POST", "/filters", json: body) }
    func updateFilter(_ id: String, _ patch: [String: Any]) async throws -> MailFilter { try await call("PATCH", "/filters/\(seg(id))", json: patch) }
    func deleteFilter(_ id: String) async throws { try await perform("DELETE", "/filters/\(seg(id))") }
    func reorderFilters(_ ids: [String]) async throws -> [MailFilter] { try await call("POST", "/filters/reorder", json: ["ids": ids]) }
    func testFilter(_ body: [String: Any]) async throws -> FilterTestResult { try await call("POST", "/filters/test", json: body) }
    func runFilter(_ id: String) async throws -> FilterRunResult { try await call("POST", "/filters/\(seg(id))/run", json: [String: Any]()) }
}
