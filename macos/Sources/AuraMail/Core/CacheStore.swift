import CryptoKit
import Foundation

/**
 Mail kept on this Mac, so the app opens onto your mailbox instead of a spinner.

 Every file is AES-256-GCM sealed under a key held in the login keychain and never written to disk itself. That
 protects a copy of the file taken away from the running machine — a Time Machine backup, a cloud-synced
 Application Support folder, a disk pulled out of a dead laptop, another admin account reading your home
 directory. All of those get bytes that mean nothing without the keychain.

 It does not protect against code running as you. This app is not sandboxed, so anything running under your
 account can ask the keychain for the key, or read the running app's memory, or — much easier — take the session
 token and ask the server for the mail directly. That was true before any of this existed. The cache raises the
 cost of copying a file; it is not a defence against a compromised account, and the Settings wording says so.

 If the keychain refuses to hold a key, this stores nothing at all rather than falling back to plaintext. A key
 lying beside its own ciphertext is not encryption, and an app that claimed otherwise would be lying.
 */
@MainActor
enum CacheStore {
    private static let service = "com.auramail.mac.cachekey"
    private static let account = "am_cache"

    /// Off until `enable()` succeeds, so a keychain that refuses leaves the app exactly as it was.
    private(set) static var available = false

    private static var dir: URL? {
        guard let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first else { return nil }
        let d = base.appendingPathComponent("AuraMail/cache", isDirectory: true)
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        return d
    }

    private static var key: SymmetricKey?

    private static func keychainQuery(dataProtection: Bool) -> [String: Any] {
        var q: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
                                kSecAttrService as String: service,
                                kSecAttrAccount as String: account]
        if dataProtection { q[kSecUseDataProtectionKeychain as String] = true }
        return q
    }

    /// Find or create the key. Returns false when the keychain will not hold one, and nothing is stored then.
    @discardableResult
    static func enable() -> Bool {
        if key != nil { available = true; return true }
        for dp in [true, false] {
            var q = keychainQuery(dataProtection: dp)
            q[kSecReturnData as String] = true
            var out: CFTypeRef?
            if SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data, d.count == 32 {
                key = SymmetricKey(data: d)
                available = true
                return true
            }
        }
        var fresh = Data(count: 32)
        let ok = fresh.withUnsafeMutableBytes { SecRandomCopyBytes(kSecRandomDefault, 32, $0.baseAddress!) }
        guard ok == errSecSuccess else { return false }
        for dp in [true, false] {
            var add = keychainQuery(dataProtection: dp)
            add[kSecValueData as String] = fresh
            add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            if SecItemAdd(add as CFDictionary, nil) == errSecSuccess {
                key = SymmetricKey(data: fresh)
                available = true
                return true
            }
        }
        available = false
        return false
    }

    /// Forget everything: the mail on disk and the key that could read it. Called on sign-out.
    static func wipe() {
        if let dir { try? FileManager.default.removeItem(at: dir) }
        for dp in [true, false] { SecItemDelete(keychainQuery(dataProtection: dp) as CFDictionary) }
        key = nil
        available = false
    }

    /// Delete the stored mail but keep the key, so caching continues. For the "Clear" button in Settings.
    static func clearMail() {
        guard let dir else { return }
        for f in (try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)) ?? [] {
            try? FileManager.default.removeItem(at: f)
        }
    }

    /// Bytes on disk, for Settings to show rather than leaving it to be guessed.
    static func sizeOnDisk() -> Int {
        guard let dir, let files = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.fileSizeKey]) else { return 0 }
        return files.reduce(0) { $0 + ((try? $1.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0) }
    }

    /// A slot name becomes a file name; hashed so a thread id or mailbox never appears in the file system.
    private static func path(_ slot: String) -> URL? {
        guard let dir else { return nil }
        let digest = SHA256.hash(data: Data(slot.utf8)).map { String(format: "%02x", $0) }.joined()
        return dir.appendingPathComponent(digest, isDirectory: false)
    }

    static func save<T: Encodable>(_ value: T, as slot: String) {
        guard available, let key, let url = path(slot) else { return }
        do {
            let plain = try JSONEncoder().encode(value)
            let sealed = try AES.GCM.seal(plain, using: key)
            guard let combined = sealed.combined else { return }
            try combined.write(to: url, options: [.atomic, .completeFileProtection])
        } catch {
            // A cache that cannot write is a slower app, not a broken one.
        }
    }

    static func load<T: Decodable>(_ type: T.Type, from slot: String, maxAge: TimeInterval = 7 * 86_400) -> T? {
        guard available, let key, let url = path(slot) else { return nil }
        guard let attrs = try? FileManager.default.attributesOfItem(atPath: url.path),
              let modified = attrs[.modificationDate] as? Date,
              Date().timeIntervalSince(modified) < maxAge else { return nil }
        guard let data = try? Data(contentsOf: url) else { return nil }
        do {
            let box = try AES.GCM.SealedBox(combined: data)
            return try JSONDecoder().decode(type, from: AES.GCM.open(box, using: key))
        } catch {
            // Tampered, truncated, or written under a key that no longer exists. Throw it away.
            try? FileManager.default.removeItem(at: url)
            return nil
        }
    }
}
