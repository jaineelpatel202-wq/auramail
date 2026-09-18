import Foundation

// Google / Microsoft OAuth, Dropbox token (server/src/routes/integrations.ts).

struct IntegrationsState: Codable {
    struct OAuth: Codable { var configured: Bool; var connected: Bool; var email: String?; var scopes: [String]? }
    struct Dropbox: Codable { var connected: Bool; var email: String? }
    var google: OAuth
    var microsoft: OAuth
    var dropbox: Dropbox
}

struct OAuthConfig: Codable {
    var configured: Bool
    var clientId: String?
    var tenant: String?
    var redirectUri: String?
    var scopes: [String]?
}

extension APIClient {
    func integrations() async throws -> IntegrationsState { try await get("/integrations") }
    func oauthConfig(_ provider: String) async throws -> OAuthConfig { try await get("/integrations/\(provider)/config") }
    func saveOAuthConfig(_ provider: String, clientId: String, clientSecret: String, tenant: String?) async throws {
        var body: [String: Any] = ["clientId": clientId, "clientSecret": clientSecret]
        if let tenant, !tenant.isEmpty { body["tenant"] = tenant }
        try await perform("PUT", "/integrations/\(provider)/config", json: body)
    }
    func deleteOAuthConfig(_ provider: String) async throws { try await perform("DELETE", "/integrations/\(provider)/config") }
    func disconnect(_ provider: String) async throws { try await perform("DELETE", "/integrations/\(provider)") }
    func connectDropbox(token: String) async throws { try await perform("PUT", "/integrations/dropbox", json: ["accessToken": token]) }
    /// The page an in-app browser loads to start an OAuth connection (server 302s to the provider).
    func connectURL(_ provider: String) -> URL { url("/integrations/\(provider)/connect") }
}
