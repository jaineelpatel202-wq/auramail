import Foundation

// Signatures (server/src/routes/signatures.ts). HTML is sanitized server-side.
extension APIClient {
    func createSignature(_ body: [String: Any]) async throws -> Signature { try await call("POST", "/signatures", json: body) }
    func updateSignature(_ id: String, _ patch: [String: Any]) async throws -> Signature { try await call("PATCH", "/signatures/\(seg(id))", json: patch) }
    func deleteSignature(_ id: String) async throws { try await perform("DELETE", "/signatures/\(seg(id))") }
}
