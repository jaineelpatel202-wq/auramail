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
    /// Absent on servers without Gemma support.
    var gemma: GemmaStatus?
    var aura: AuraStats?
}

struct GemmaModelInfo: Codable, Identifiable, Hashable {
    struct Download: Codable, Hashable {
        var state: String          // downloading | verifying | done | error
        var received: Double
        var total: Double
        var error: String?
        var active: Bool { state == "downloading" || state == "verifying" }
        var fraction: Double { total > 0 ? min(1, received / total) : 0 }
    }
    var id: String                 // gemma3-1b | gemma4-e2b | embeddinggemma-300m
    var label: String
    var kind: String               // chat | embed
    var sizeMB: Int
    var ramMB: Int
    var installed: Bool
    var fits: Bool
    var download: Download?
}

struct GemmaStatus: Codable, Hashable {
    struct Runtime: Codable, Hashable { var chat: Bool; var embed: Bool }
    var runtimeInstalled: Runtime
    var models: [GemmaModelInfo]
    var running: Bool
    var loaded: [String]
    var totalMemoryMB: Int
    var lastError: String?
    var cooldownMinutes: Int
    var downloading: Bool { models.contains { $0.download?.active == true } }
}

struct AuraStats: Codable, Hashable { var notes: Int; var lessons: Int; var embeddedReplies: Int; var replies: Int }

struct AuraNote: Codable, Identifiable, Hashable {
    let id: String
    var text: String
    var accountId: String?
    var createdAt: Double
}

struct AuraLesson: Codable, Identifiable, Hashable {
    let id: String
    var accountId: String
    var subject: String
    var from: String
    var text: String
    var model: String
    var createdAt: Double
}

struct AuraMemory: Codable { var notes: [AuraNote]; var lessons: [AuraLesson]; var stats: AuraStats }

struct CacheClearResult: Codable { var ok: Bool?; var removed: Int }

extension APIClient {
    func aiStatus() async throws -> AIStatus { try await get("/ai/status") }
    func auraMemory() async throws -> AuraMemory { try await get("/ai/aura") }
    func addAuraNote(text: String, accountId: String?) async throws -> AuraNote {
        try await call("POST", "/ai/aura/notes", json: ["text": text, "accountId": accountId ?? NSNull()] as [String: Any])
    }
    func deleteAuraNote(_ id: String) async throws { try await perform("DELETE", "/ai/aura/notes/\(seg(id))") }
    func deleteAuraLesson(_ id: String) async throws { try await perform("DELETE", "/ai/aura/lessons/\(seg(id))") }
    /// what: "lessons" | "vectors" | "all"
    func forgetAura(_ what: String) async throws { try await perform("POST", "/ai/aura/forget", json: ["what": what]) }
    /// Admin only. model: gemma3-1b | gemma4-e2b | embeddinggemma-300m
    func downloadGemmaModel(_ model: String) async throws -> GemmaStatus { try await call("POST", "/ai/gemma/download", json: ["model": model]) }
    func deleteGemmaModel(_ model: String) async throws -> GemmaStatus { try await call("DELETE", "/ai/gemma/models/\(seg(model))") }
    func clearAICache() async throws -> CacheClearResult { try await call("POST", "/ai/cache/clear") }
    func flush(scope: String) async throws { try await perform("POST", "/data/flush", json: ["scope": scope, "confirm": "FLUSH"]) }
}
