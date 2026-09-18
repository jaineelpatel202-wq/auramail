import Foundation

// Custom labels (server/src/routes/labels.ts). Applying labels goes through /messages/actions.
extension APIClient {
    func createLabel(name: String, color: String) async throws -> MailLabel { try await call("POST", "/labels", json: ["name": name, "color": color]) }
    func updateLabel(_ id: String, _ patch: [String: Any]) async throws -> MailLabel { try await call("PATCH", "/labels/\(seg(id))", json: patch) }
    func deleteLabel(_ id: String) async throws { try await perform("DELETE", "/labels/\(seg(id))") }
}
