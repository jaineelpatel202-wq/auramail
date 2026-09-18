import Foundation

// OpenPGP key management (server/src/routes/security.ts).

struct PgpKey: Codable, Identifiable, Hashable {
    let id: String
    var kind: String
    var email: String
    var name: String
    var fingerprint: String
    var algorithm: String
    var hasPrivate: Bool
    var accountId: String?
    var createdAt: Double
    var expiresAt: Double?
}

extension APIClient {
    func pgpKeys() async throws -> [PgpKey] { try await get("/security/keys") }
    func generateKey(name: String, email: String, accountId: String?, passphrase: String?) async throws -> PgpKey {
        var body: [String: Any] = ["name": name, "email": email]
        if let accountId { body["accountId"] = accountId }
        if let passphrase, !passphrase.isEmpty { body["passphrase"] = passphrase }
        return try await call("POST", "/security/keys/generate", json: body)
    }
    func importKey(armored: String) async throws -> PgpKey { try await call("POST", "/security/keys/import", json: ["armored": armored]) }
    func publicKey(_ id: String) async throws -> String {
        let data = try await raw("GET", url("/security/keys/\(seg(id))/public"))
        return String(decoding: data, as: UTF8.self)
    }
    func deleteKey(_ id: String) async throws { try await perform("DELETE", "/security/keys/\(seg(id))") }
}
