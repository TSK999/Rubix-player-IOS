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
