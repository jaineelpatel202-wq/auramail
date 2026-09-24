import Foundation

/// Outcome of a "Continue with Google / Microsoft" round-trip, worked out by re-reading the account list
/// after the browser comes back (the app can't observe the server's /mail?mailbox=… redirect).
struct MailboxSignInResult {
    /// "connected" (a mailbox was linked) | "reconnected" (a broken one works again)
    let status: String
    let email: String?
}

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
    /// Download older mail: widen the sync window (0 days = everything the server still has) and start fetching now.
    func downloadHistory(_ id: String, days: Int = 0) async throws -> Account {
        try await call("POST", "/accounts/\(seg(id))/history", json: ["days": days])
    }

    /* ───────── Sign in to a mailbox with Google / Microsoft (no password) ───────── */

    /// Consent URL for linking a new mailbox (POST /accounts/oauth/start).
    func mailboxSignInURL(provider: String) async throws -> URL {
        struct R: Decodable { let url: String }
        let r: R = try await call("POST", "/accounts/oauth/start", json: ["provider": provider])
        return try consentURL(r.url)
    }

    /// Consent URL for signing in again to an existing OAuth mailbox (POST /accounts/:id/reconnect).
    func mailboxReconnectURL(accountId: String) async throws -> URL {
        struct R: Decodable { let url: String }
        let r: R = try await call("POST", "/accounts/\(seg(accountId))/reconnect")
        return try consentURL(r.url)
    }

    private func consentURL(_ raw: String) throws -> URL {
        guard let u = URL(string: raw), u.scheme?.lowercased() == "https" else {
            throw APIError(status: 0, message: "The server returned an invalid sign-in address")
        }
        return u
    }

    func createFolder(accountId: String, name: String, parentId: String?) async throws -> Folder {
        var body: [String: Any] = ["accountId": accountId, "name": name]
        if let parentId { body["parentId"] = parentId }
        return try await call("POST", "/folders", json: body)
    }
    func renameFolder(_ id: String, name: String) async throws -> Folder { try await call("PATCH", "/folders/\(seg(id))", json: ["name": name]) }
    func deleteFolder(_ id: String) async throws { try await perform("DELETE", "/folders/\(seg(id))") }
}
