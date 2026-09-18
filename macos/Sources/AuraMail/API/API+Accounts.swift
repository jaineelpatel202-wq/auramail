import Foundation

// Linked accounts, connection tests, sync, live status and IMAP folder management
// (server/src/routes/accounts.ts, folders.ts, status.ts).
extension APIClient {
    func presets() async throws -> [ProviderPreset] { try await get("/accounts/presets") }
    func statuses() async throws -> [AccountStatus] { try await get("/status") }

    /// Tests fresh credentials, or a stored account (optionally with edited endpoints) when `accountId` is set.
    func testConnection(_ body: [String: Any]) async throws -> ConnectionTestResult { try await call("POST", "/accounts/test", json: body) }
    func createAccount(_ body: [String: Any]) async throws -> Account { try await call("POST", "/accounts", json: body) }
    func updateAccount(_ id: String, _ patch: [String: Any]) async throws -> Account { try await call("PATCH", "/accounts/\(seg(id))", json: patch) }
    func deleteAccount(_ id: String) async throws { try await perform("DELETE", "/accounts/\(seg(id))") }
    func syncAccount(_ id: String) async throws { try await perform("POST", "/accounts/\(seg(id))/sync") }

    func createFolder(accountId: String, name: String, parentId: String?) async throws -> Folder {
        var body: [String: Any] = ["accountId": accountId, "name": name]
        if let parentId { body["parentId"] = parentId }
        return try await call("POST", "/folders", json: body)
    }
    func renameFolder(_ id: String, name: String) async throws -> Folder { try await call("PATCH", "/folders/\(seg(id))", json: ["name": name]) }
    func deleteFolder(_ id: String) async throws { try await perform("DELETE", "/folders/\(seg(id))") }
}
