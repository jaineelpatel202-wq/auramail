import Foundation

// Auth, profile and admin user management (server/src/routes/auth.ts, users.ts).
extension APIClient {
    func setup(name: String, email: String, password: String) async throws -> User {
        let r: UserEnvelope = try await call("POST", "/auth/setup", json: ["name": name, "email": email, "password": password])
        return r.user
    }
    func updateProfile(name: String) async throws -> User {
        let r: UserEnvelope = try await call("PATCH", "/auth/profile", json: ["name": name])
        return r.user
    }
    func changePassword(current: String, new: String) async throws {
        try await perform("POST", "/auth/change-password", json: ["currentPassword": current, "newPassword": new])
    }

    func users() async throws -> [User] { try await get("/users") }
    func createUser(name: String, email: String, password: String, role: String) async throws -> User {
        try await call("POST", "/users", json: ["name": name, "email": email, "password": password, "role": role])
    }
    func updateUser(_ id: String, _ patch: [String: Any]) async throws -> User { try await call("PATCH", "/users/\(seg(id))", json: patch) }
    func deleteUser(_ id: String) async throws { try await perform("DELETE", "/users/\(seg(id))") }
}
