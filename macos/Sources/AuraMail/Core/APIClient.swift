import Foundation

struct APIError: LocalizedError {
    let status: Int
    let message: String
    /// Server asked for the account password before it will apply this change (e.g. a new filter forward target).
    var passwordRequired = false
    var errorDescription: String? { message }
}

/// Stores the session token — the only secret the app keeps. Prefers the data-protection keychain
/// (this-device-only, after first unlock); that needs a keychain-access-group entitlement, which an ad-hoc signed build
/// doesn't have (SecItem returns errSecMissingEntitlement), so it falls back to an owner-only (0600) file under
/// Application Support. Mail, folders and settings are never written anywhere.
enum TokenStore {
    private static let service = "com.auramail.mac.session"

    /// Where the token ended up, so Settings can say so rather than leaving it to be guessed.
    enum Backing: String { case dataProtection = "Keychain (data protection)", keychain = "Keychain", file = "File" }
    private(set) static var backing: Backing = .file

    /// The data-protection keychain needs a keychain-access-group entitlement, which a locally-signed build has
    /// no way to carry. The login keychain needs none and still encrypts at rest under the user's login
    /// password, which is the difference between a stolen disk yielding a session token and yielding nothing.
    private static func query(dataProtection: Bool) -> [String: Any] {
        var q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: "am_session"]
        if dataProtection { q[kSecUseDataProtectionKeychain as String] = true }
        return q
    }
    private static var keychainQuery: [String: Any] { query(dataProtection: true) }

    private static var file: URL {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("AuraMail", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        return dir.appendingPathComponent("session")
    }

    static func read() -> String? {
        for dp in [true, false] {
            var q = query(dataProtection: dp)
            q[kSecReturnData as String] = true
            var out: CFTypeRef?
            if SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data,
               let t = String(data: d, encoding: .utf8), !t.isEmpty {
                backing = dp ? .dataProtection : .keychain
                return t
            }
        }
        guard let s = try? String(contentsOf: file, encoding: .utf8) else { return nil }
        let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty else { backing = .file; return nil }
        /*
         * A token found in the file is moved into the keychain and the file deleted.
         *
         * The token only used to be written at sign-in, so anyone already signed in would have kept a plaintext
         * copy on disk indefinitely — a thirty-day credential to the whole mailbox, in a file, for as long as
         * they never signed out. Migrating on read means it is gone the next time the app opens.
         */
        write(t)
        return t
    }

    static func write(_ value: String?) {
        for dp in [true, false] { SecItemDelete(query(dataProtection: dp) as CFDictionary) }
        guard let value else {
            try? FileManager.default.removeItem(at: file)
            backing = .file
            return
        }
        // Best store first, and only fall to the next when the one above genuinely refuses.
        for dp in [true, false] {
            var add = query(dataProtection: dp)
            add[kSecValueData as String] = Data(value.utf8)
            add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            if SecItemAdd(add as CFDictionary, nil) == errSecSuccess {
                try? FileManager.default.removeItem(at: file)
                backing = dp ? .dataProtection : .keychain
                return
            }
        }
        // Last resort, and the app now says so in Settings rather than leaving it unsaid.
        FileManager.default.createFile(atPath: file.path, contents: Data(value.utf8), attributes: [.posixPermissions: 0o600])
        backing = .file
    }
}

/// Refuses any redirect that would leave the configured server's origin, so the session cookie header
/// (added manually per request) can never be replayed to another host, scheme or port.
final class RedirectGuard: NSObject, URLSessionTaskDelegate {
    weak var client: APIClient?
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        guard let url = request.url, client?.isServer(url) == true else { return completionHandler(nil) }
        completionHandler(request)
    }
}

/// Client for the AuraMail REST API. Uses an ephemeral URLSession: no HTTP cache, no cookie jar, nothing on disk.
final class APIClient: @unchecked Sendable {
    static let defaultServer = "https://khaki-panther-852719.hostingersite.com"
    /// The engine running on this Mac, when one is bundled. See Sidecar.
    static let localServer = "http://127.0.0.1:8765"
    static let sessionCookie = "am_session"

    private(set) var serverURL: String
    private var token: String?

    /*
     * Talk to the engine on this Mac instead of a hosted server.
     *
     * The session comes from the engine's own launch output rather than the keychain: it is minted fresh each
     * time the engine starts, so there is nothing to store and nothing to go stale. Switching back to a hosted
     * server is `useRemote()`, which is what a development build run from Xcode does.
     */
    func useLocalEngine(token sessionToken: String) {
        serverURL = APIClient.localServer
        token = sessionToken
    }
    var hasSession: Bool { token != nil }
    /// The current session token (used only to hand the session to an in-app OAuth browser sheet).
    var sessionToken: String? { token }
    var onUnauthorized: (() -> Void)?

    let session: URLSession
    let streamSession: URLSession

    let decoder = JSONDecoder()
    let encoder = JSONEncoder()
    private let redirectGuard = RedirectGuard()

    /// Which build this is, for the About row and for the server's logs: "1.0.0 (71) · 55ff4b4".
    static let buildDescription: String = {
        let info = Bundle.main.infoDictionary ?? [:]
        let version = info["CFBundleShortVersionString"] as? String ?? "dev"
        let build = info["CFBundleVersion"] as? String ?? "0"
        let sha = info["AuraMailGitSHA"] as? String
        return sha.map { "\(version) (\(build)) · \($0)" } ?? "\(version) (\(build))"
    }()

    static let userAgent: String = {
        let info = Bundle.main.infoDictionary ?? [:]
        let version = info["CFBundleShortVersionString"] as? String ?? "dev"
        let build = info["CFBundleVersion"] as? String ?? "0"
        // The build number rides along so a support question — "which one are you on?" — is answerable from a
        // server log line rather than from asking.
        return "AuraMail-Mac/\(version) (\(build))"
    }()

    init() {
        serverURL = UserDefaults.standard.string(forKey: "server") ?? APIClient.defaultServer
        token = TokenStore.read()
        let cfg = URLSessionConfiguration.ephemeral
        cfg.urlCache = nil
        cfg.requestCachePolicy = .reloadIgnoringLocalAndRemoteCacheData
        cfg.httpShouldSetCookies = false
        cfg.httpCookieAcceptPolicy = .never
        cfg.timeoutIntervalForRequest = 90
        cfg.httpAdditionalHeaders = ["User-Agent": APIClient.userAgent]
        session = URLSession(configuration: cfg, delegate: redirectGuard, delegateQueue: nil)
        let s = URLSessionConfiguration.ephemeral
        s.urlCache = nil
        s.httpShouldSetCookies = false
        s.timeoutIntervalForRequest = .infinity
        s.timeoutIntervalForResource = .infinity
        s.httpAdditionalHeaders = ["User-Agent": APIClient.userAgent]
        streamSession = URLSession(configuration: s, delegate: redirectGuard, delegateQueue: nil)
        redirectGuard.client = self
    }

    /// Normalises and saves the server address. Returns an error message when invalid.
    func setServer(_ raw: String) -> String? {
        var s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        while s.hasSuffix("/") { s.removeLast() }
        if s.isEmpty { return "Enter the server address" }
        if !s.hasPrefix("http://") && !s.hasPrefix("https://") { s = "https://" + s }
        guard let u = URL(string: s), u.host != nil else { return "That doesn't look like a web address" }
        if u.scheme == "http", !["localhost", "127.0.0.1"].contains(u.host ?? "") { return "Use an https:// address" }
        if s != serverURL { clearSession() }
        serverURL = s
        UserDefaults.standard.set(s, forKey: "server")
        return nil
    }

    func clearSession() {
        token = nil
        TokenStore.write(nil)
    }

    var serverHost: String? { URL(string: serverURL)?.host }

    /// True when `url` has exactly the configured server's scheme, host and port.
    func isServer(_ url: URL) -> Bool {
        guard let base = URL(string: serverURL) else { return false }
        func port(_ u: URL) -> Int? { u.port ?? (u.scheme?.lowercased() == "https" ? 443 : u.scheme?.lowercased() == "http" ? 80 : nil) }
        return url.scheme?.lowercased() == base.scheme?.lowercased() && url.host?.lowercased() == base.host?.lowercased() && port(url) == port(base)
    }

    func url(_ path: String, _ query: [String: String?] = [:]) -> URL {
        var c = URLComponents(string: serverURL + "/api" + path)!
        let items = query.compactMap { k, v in v.flatMap { $0.isEmpty ? nil : URLQueryItem(name: k, value: $0) } }
        if !items.isEmpty { c.queryItems = items.sorted { $0.name < $1.name } }
        return c.url!
    }

    /// Decoded preview (Word → HTML, spreadsheets → rows), so the app can show a document without launching one.
    func attachmentPreview(_ messageId: String, _ attachmentId: String) async throws -> AttachmentPreview {
        try await get("/attachments/\(enc(messageId))/\(enc(attachmentId))/preview")
    }

    /*
     * Pull an attachment into the server's cache before anybody clicks it.
     *
     * The first time an attachment is asked for, the server downloads the WHOLE message from the mail provider
     * and parses its entire MIME tree to find one part — which is why the first click on a PDF waits and the
     * second does not. Doing that while the conversation is being read means the click has nothing left to do.
     *
     * Only a HEAD: the bytes are not wanted here, just the work that producing them forces.
     */
    func warmAttachment(_ messageId: String, _ attachmentId: String) async {
        var req = URLRequest(url: attachmentURL(messageId, attachmentId))
        req.httpMethod = "HEAD"
        req.timeoutInterval = 60
        authorize(&req)
        _ = try? await session.data(for: req)
    }

    func attachmentURL(_ messageId: String, _ attachmentId: String, disposition: String = "inline") -> URL {
        url("/attachments/\(enc(messageId))/\(enc(attachmentId))", ["disposition": disposition])
    }

    private func enc(_ s: String) -> String { s.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(CharacterSet(charactersIn: "/"))) ?? s }

    func authorize(_ req: inout URLRequest) {
        req.setValue("1", forHTTPHeaderField: "X-AuraMail")
        req.setValue("no-store", forHTTPHeaderField: "Cache-Control")
        req.setValue(APIClient.userAgent, forHTTPHeaderField: "User-Agent")
        if let token, let url = req.url, isServer(url) { req.setValue("\(APIClient.sessionCookie)=\(token)", forHTTPHeaderField: "Cookie") }
    }

    private func capture(_ res: HTTPURLResponse) {
        guard let url = res.url else { return }
        let headers = res.allHeaderFields as? [String: String] ?? [:]
        for c in HTTPCookie.cookies(withResponseHeaderFields: headers, for: url) where c.name == APIClient.sessionCookie {
            let expired = c.value.isEmpty || (c.expiresDate.map { $0 < Date() } ?? false)
            token = expired ? nil : c.value
            TokenStore.write(token)
        }
    }

    /* ───────────── Core ───────────── */

    @discardableResult
    func raw(_ method: String, _ url: URL, body: Data? = nil, contentType: String = "application/json") async throws -> Data {
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        if let body { req.httpBody = body; req.setValue(contentType, forHTTPHeaderField: "Content-Type") }
        authorize(&req)
        let (data, response) = try await session.data(for: req)
        guard let http = response as? HTTPURLResponse else { throw APIError(status: 0, message: "No response") }
        capture(http)
        guard (200..<300).contains(http.statusCode) else {
            if http.statusCode == 401, !url.path.hasSuffix("/auth/login") {
                clearSession()
                await MainActor.run { onUnauthorized?() }
            }
            let body = try? decoder.decode(ApiErrorBody.self, from: data)
            let msg = body?.error
            throw APIError(status: http.statusCode, message: msg?.isEmpty == false ? msg! : "Server error (\(http.statusCode))",
                           passwordRequired: body?.details?.passwordRequired == true)
        }
        return data
    }

    func get<T: Decodable>(_ path: String, _ query: [String: String?] = [:]) async throws -> T {
        try decoder.decode(T.self, from: try await raw("GET", url(path, query)))
    }

    func send<T: Decodable, B: Encodable>(_ method: String, _ path: String, _ body: B) async throws -> T {
        try decoder.decode(T.self, from: try await raw(method, url(path), body: try encoder.encode(body)))
    }

    /// JSON request with a loosely-typed body (dictionaries/arrays, NSNull for null). Returns the decoded response.
    func call<T: Decodable>(_ method: String, _ path: String, json: Any? = nil) async throws -> T {
        try decoder.decode(T.self, from: try await callRaw(method, path, json: json))
    }

    /// Same as `call` but ignores the response body.
    func perform(_ method: String, _ path: String, json: Any? = nil) async throws {
        _ = try await callRaw(method, path, json: json)
    }

    @discardableResult
    func callRaw(_ method: String, _ path: String, json: Any? = nil) async throws -> Data {
        let body: Data? = try json.map { try JSONSerialization.data(withJSONObject: $0) } ?? (method == "GET" || method == "DELETE" ? nil : Data("{}".utf8))
        return try await raw(method, url(path), body: body)
    }

    /// Percent-encodes one path segment.
    func seg(_ s: String) -> String { enc(s) }

    /* ───────────── Endpoints ───────────── */

    func authState() async throws -> AuthState { try await get("/auth/state") }
    /// What the password step produced: either you are in, or the server wants a second factor first.
    enum LoginOutcome {
        case signedIn(User)
        /// `methods` are what this account has enrolled ("totp", "passkey"); `enrol` means it has none yet
        /// and the server is insisting one is set up before letting them in.
        case needsSecondFactor(methods: [String], enrol: Bool)
    }

    func login(email: String, password: String) async throws -> LoginOutcome {
        struct LoginResult: Decodable {
            struct Mfa: Decodable { let required: Bool; let enrol: Bool?; let methods: [String]? }
            let user: User?
            let mfa: Mfa?
        }
        let r: LoginResult = try await send("POST", "/auth/login", ["email": email, "password": password])
        if let user = r.user { return .signedIn(user) }
        if r.mfa?.required == true {
            return .needsSecondFactor(methods: r.mfa?.methods ?? [], enrol: r.mfa?.enrol ?? false)
        }
        throw APIError(status: 500, message: "The server did not return a user")
    }

    /// Finish signing in with a code from an authenticator app, or one of the recovery codes.
    /// The server accepts either at the same endpoint and works out which it was given.
    func verifySecondFactor(code: String) async throws -> (user: User, recoveryCodesLeft: Int?) {
        struct R: Decodable { let user: User; let recoveryCodesLeft: Int? }
        let r: R = try await send("POST", "/auth/2fa/verify", ["code": code])
        return (r.user, r.recoveryCodesLeft)
    }
    func logout() async {
        _ = try? await raw("POST", url("/auth/logout"), body: Data("{}".utf8))
        clearSession()
    }
    func settings() async throws -> UserSettings { try await get("/settings") }
    func updateSettings(_ patch: [String: Any]) async throws -> UserSettings { try await call("PUT", "/settings", json: patch) }
    func accounts() async throws -> [Account] { try await get("/accounts") }
    func folders() async throws -> [Folder] { try await get("/folders") }
    func labels() async throws -> [MailLabel] { try await get("/labels") }
    func signatures() async throws -> [Signature] { try await get("/signatures") }
    func threads(_ q: [String: String?]) async throws -> Page<ThreadSummary> { try await get("/messages", q) }
    func thread(_ id: String) async throws -> ThreadDetail { try await get("/threads/\(enc(id))") }
    /// One message with its body, fetched from the mail server if it isn't stored yet.
    func message(_ id: String) async throws -> MessageDetail { try await get("/messages/\(enc(id))") }
    func search(_ q: [String: String?]) async throws -> SearchResponse { try await get("/search", q) }
    /// The result carries the folder counts the action changed, so nothing has to be refetched to update badges.
    @discardableResult
    func act(_ r: ActionRequest) async throws -> ActionResult? {
        let data = try await raw("POST", url("/messages/actions"), body: try encoder.encode(r))
        return try? decoder.decode(ActionResult.self, from: data)
    }
    func sendMail(_ r: SendRequest) async throws -> SendResponse { try await send("POST", "/send", r) }
    func cancelSend(_ id: String) async throws -> CancelSendResponse {
        try decoder.decode(CancelSendResponse.self, from: try await raw("POST", url("/send/\(enc(id))/cancel"), body: Data("{}".utf8)))
    }
    func deleteUpload(_ id: String) async { _ = try? await raw("DELETE", url("/uploads/\(enc(id))")) }

    func bytes(_ url: URL) async throws -> (Data, String?) {
        var req = URLRequest(url: url)
        authorize(&req)
        let (data, response) = try await session.data(for: req)
        let http = response as? HTTPURLResponse
        guard let http, (200..<300).contains(http.statusCode) else { throw APIError(status: http?.statusCode ?? 0, message: "Download failed") }
        return (data, http.value(forHTTPHeaderField: "Content-Type"))
    }

    /// Streams the file straight from disk to the server (multipart field "file").
    func upload(fileURL: URL) async throws -> UploadedFile {
        let boundary = "AuraMail-\(UUID().uuidString)"
        let name = fileURL.lastPathComponent.replacingOccurrences(of: "\"", with: "")
        var body = Data()
        body.append(Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"\(name)\"\r\nContent-Type: application/octet-stream\r\n\r\n".utf8))
        body.append(try Data(contentsOf: fileURL, options: .mappedIfSafe))
        body.append(Data("\r\n--\(boundary)--\r\n".utf8))
        let data = try await raw("POST", url("/uploads"), body: body, contentType: "multipart/form-data; boundary=\(boundary)")
        return try decoder.decode(UploadedFile.self, from: data)
    }

    /// Server-sent events from GET /api/events. Ends when the connection drops.
    func events() -> AsyncThrowingStream<RealtimeEvent, Error> {
        AsyncThrowingStream { cont in
            let task = Task {
                var req = URLRequest(url: url("/events"))
                req.setValue("text/event-stream", forHTTPHeaderField: "Accept")
                authorize(&req)
                do {
                    let (bytes, response) = try await streamSession.bytes(for: req)
                    guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw APIError(status: 0, message: "stream refused") }
                    for try await line in bytes.lines where line.hasPrefix("data:") {
                        let json = line.dropFirst(5).trimmingCharacters(in: .whitespaces)
                        if let e = try? decoder.decode(RealtimeEvent.self, from: Data(json.utf8)) { cont.yield(e) }
                    }
                    cont.finish()
                } catch {
                    cont.finish(throwing: error)
                }
            }
            cont.onTermination = { _ in task.cancel() }
        }
    }
}
