import Foundation
import Security

/// Camera logins in the iOS Keychain, on this device only.
struct LoginStore {
    var service = "de.zumpelars.lzcamerasync.camera-login"

    private func query(_ key: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: key]
    }

    private func check(_ status: OSStatus) throws {
        guard status == errSecSuccess else {
            throw LineError(message: "keychain: \(SecCopyErrorMessageString(status, nil) as String? ?? String(status))")
        }
    }

    func get(_ key: String) throws -> [String: String]? {
        var q = query(key)
        q[kSecReturnData as String] = true
        var found: CFTypeRef?
        let status = SecItemCopyMatching(q as CFDictionary, &found)
        if status == errSecItemNotFound { return nil }
        try check(status)
        return (found as? Data).flatMap { try? JSONDecoder().decode([String: String].self, from: $0) }
    }

    func set(_ key: String, _ login: [String: String]) throws {
        try remove(key)
        var q = query(key)
        q[kSecValueData as String] = try JSONEncoder().encode(login)
        q[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        try check(SecItemAdd(q as CFDictionary, nil))
    }

    func remove(_ key: String) throws {
        let status = SecItemDelete(query(key) as CFDictionary)
        if status != errSecItemNotFound { try check(status) }
    }
}
