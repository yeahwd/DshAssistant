import Foundation
import Security

struct KeychainFailure: Error { let status: OSStatus }

/// The session and its HTTPS origin are one non-synchronizing, device-only Keychain item.
struct SessionVault {
    private var item: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "workplace.mobile.session",
         kSecAttrAccount as String: "current", kSecAttrSynchronizable as String: false,
         kSecUseDataProtectionKeychain as String: true]
    }

    func read() throws -> StoredSession? {
        var query = item
        query[kSecReturnData as String] = true
        var out: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &out)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess else { throw KeychainFailure(status: status) }
        guard let data = out as? Data else { throw WorkplaceError.session }
        return try JSONDecoder().decode(StoredSession.self, from: data)
    }

    func save(_ record: StoredSession) throws {
        let values: [String: Any] = [kSecValueData as String: try JSONEncoder().encode(record),
                                    kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly]
        let status = SecItemUpdate(item as CFDictionary, values as CFDictionary)
        if status == errSecSuccess { return }
        guard status == errSecItemNotFound else { throw KeychainFailure(status: status) }
        let added = SecItemAdd(item.merging(values) { _, value in value } as CFDictionary, nil)
        guard added == errSecSuccess else { throw KeychainFailure(status: added) }
    }

    func clear() throws {
        let status = SecItemDelete(item as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw KeychainFailure(status: status) }
    }
}
