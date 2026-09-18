import Foundation

// AI engine status and cache (server/src/routes/ai.ts), data flush (routes/data.ts).

struct AIStatus: Codable {
    var provider: String
    var available: Bool
    var model: String
    var ollamaDetected: Bool
    var models: [String]
    var cacheEntries: Int
    var note: String?
}

struct CacheClearResult: Codable { var ok: Bool?; var removed: Int }

extension APIClient {
    func aiStatus() async throws -> AIStatus { try await get("/ai/status") }
    func clearAICache() async throws -> CacheClearResult { try await call("POST", "/ai/cache/clear") }
    func flush(scope: String) async throws { try await perform("POST", "/data/flush", json: ["scope": scope, "confirm": "FLUSH"]) }
}
