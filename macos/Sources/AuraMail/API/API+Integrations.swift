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
    /// The provider's consent URL for this user (GET /integrations/:provider/connect?format=json).
    func oauthStart(_ provider: String) async throws -> URL {
        struct R: Decodable { let url: String }
        let r: R = try await get("/integrations/\(provider)/connect", ["format": "json"])
        guard let u = URL(string: r.url), u.scheme?.lowercased() == "https" else { throw APIError(status: 0, message: "The server returned an invalid sign-in address") }
        return u
    }

    /// True for this server's OAuth callback URL for `provider`.
    func isOAuthCallback(_ url: URL, provider: String) -> Bool { isServer(url) && url.path == "/api/integrations/\(provider)/callback" }

    /// Completes the flow by requesting the server's callback URL with the session (it never enters the web view).
    /// The server answers with a redirect to /mail?integration=…&status=…[&message=…]; we read it instead of following it.
    func oauthFinish(_ callback: URL) async throws -> (status: String, message: String?) {
        guard isServer(callback) else { throw APIError(status: 0, message: "Unexpected callback address") }
        var req = URLRequest(url: callback)
        authorize(&req)
        let (_, response) = try await session.data(for: req, delegate: NoRedirects())
        guard let http = response as? HTTPURLResponse else { throw APIError(status: 0, message: "No response") }
        if let loc = http.value(forHTTPHeaderField: "Location"), let items = URLComponents(string: loc)?.queryItems {
            return (items.first { $0.name == "status" }?.value ?? "error", items.first { $0.name == "message" }?.value)
        }
        if (200..<300).contains(http.statusCode) { return ("connected", nil) }
        throw APIError(status: http.statusCode, message: "Connection failed (\(http.statusCode))")
    }
}

/// Per-task delegate that stops at the first redirect so its Location can be read.
private final class NoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }
}
