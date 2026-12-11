import Foundation
import Security

public protocol SessionVault: Sendable {
    func read(origin: String) throws -> SessionSecret?
    func write(_ value: SessionSecret) throws
    func remove(origin: String) throws
}
public final class KeychainSessionVault: SessionVault, @unchecked Sendable {
    private let service: String
    public init(service: String) { self.service = service }
    private func query(_ origin: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
         kSecAttrAccount as String: nativeHash(origin), kSecAttrSynchronizable as String: false]
    }
    public func read(origin: String) throws -> SessionSecret? {
        var q = query(origin); q[kSecReturnData as String] = true; q[kSecMatchLimit as String] = kSecMatchLimitOne
        var value: CFTypeRef?
        let result = SecItemCopyMatching(q as CFDictionary, &value)
        if result == errSecItemNotFound { return nil }
        guard result == errSecSuccess, let data = value as? Data, data.count <= 8192 else { throw NativeError.storage }
        guard let record = try? JSONDecoder().decode(SessionSecret.self, from: data) else { try remove(origin: origin); return nil }
        return record
    }
    public func write(_ value: SessionSecret) throws {
        let data = try JSONEncoder().encode(value); guard data.count <= 8192 else { throw NativeError.storage }
        let fields: [String: Any] = [kSecValueData as String: data, kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]
        let result = SecItemUpdate(query(value.origin) as CFDictionary, fields as CFDictionary)
        if result == errSecItemNotFound {
            let full = query(value.origin).merging(fields) { _, new in new }
            guard SecItemAdd(full as CFDictionary, nil) == errSecSuccess else { throw NativeError.storage }
        } else if result != errSecSuccess { throw NativeError.storage }
    }
    public func remove(origin: String) throws {
        let result = SecItemDelete(query(origin) as CFDictionary)
        guard result == errSecSuccess || result == errSecItemNotFound else { throw NativeError.storage }
    }
}

/// Separate Keychain service for the Rubix account, independent of Navidrome's session.
public final class AccountKeychain: @unchecked Sendable {
    private let service = "com.rubix.player.accounts"
    public init() {}
    public func perform(operation: String, key: String, value: String?) throws -> String? {
        guard ["rubix-player-auth-v1", "rubix-player-auth-v1-code-verifier"].contains(key) else { throw NativeError.invalidRequest }
        let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service, kSecAttrAccount as String: key,
            kSecAttrSynchronizable as String: false]
        switch operation {
        case "get":
            var read = query; read[kSecReturnData as String] = true; read[kSecMatchLimit as String] = kSecMatchLimitOne
            var result: CFTypeRef?; let status = SecItemCopyMatching(read as CFDictionary, &result)
            if status == errSecItemNotFound { return nil }
            guard status == errSecSuccess, let data = result as? Data, data.count <= 64000,
                let text = String(data: data, encoding: .utf8) else { throw NativeError.storage }; return text
        case "set":
            guard let value = value, let data = value.data(using: .utf8), data.count <= 64000 else { throw NativeError.invalidRequest }
            let fields: [String: Any] = [kSecValueData as String: data,
                kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]
            let status = SecItemUpdate(query as CFDictionary, fields as CFDictionary)
            if status == errSecItemNotFound {
                guard SecItemAdd(query.merging(fields) { _,new in new } as CFDictionary,nil) == errSecSuccess else { throw NativeError.storage }
            } else if status != errSecSuccess { throw NativeError.storage }; return nil
        case "remove":
            let status = SecItemDelete(query as CFDictionary)
            guard status == errSecSuccess || status == errSecItemNotFound else { throw NativeError.storage }; return nil
        default: throw NativeError.invalidRequest
        }
    }
}
