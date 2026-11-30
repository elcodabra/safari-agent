import Foundation
import Security

/// Named profiles. Non-sensitive fields live in the App Group (profiles.json),
/// sensitive fields live in the Keychain under a shared access group so the extension can read them.
struct Profile: Codable, Identifiable, Hashable {
    var name: String
    var fields: [String: String]
    var id: String { name }

    static let sensitiveKeys: Set<String> = ["email", "phone", "address", "birthDate", "passport", "street", "postalCode"]
    static let defaultFields: [(String, String)] = [
        ("fullName", "Test User"), ("firstName", "Test"), ("lastName", "User"),
        ("email", "test.user@example.com"), ("phone", "+1 555 0100"), ("company", "Example Labs"),
        ("jobTitle", "Software Engineer"), ("city", "Berlin"), ("country", "Germany")
    ]
}

enum Keychain {
    static let service = "dev.elcodabra.safariagent.profile"
    /// $(AppIdentifierPrefix) + group from the entitlements.
    static let accessGroup = "FWM92L553T.dev.elcodabra.safariagent.shared"

    private static func base(_ account: String, group: Bool) -> [String: Any] {
        var q: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
                                kSecAttrService as String: service,
                                kSecAttrAccount as String: account]
        if group { q[kSecAttrAccessGroup as String] = accessGroup }
        return q
    }

    static func set(_ value: String, for account: String) {
        for group in [true, false] {
            SecItemDelete(base(account, group: group) as CFDictionary)
            var q = base(account, group: group)
            q[kSecValueData as String] = Data(value.utf8)
            q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            // Without a provisioned access group (unsigned simulator builds) fall back to the default group.
            if SecItemAdd(q as CFDictionary, nil) == errSecSuccess { return }
        }
    }

    static func get(_ account: String) -> String? {
        for group in [true, false] {
            var q = base(account, group: group)
            q[kSecReturnData as String] = true
            q[kSecMatchLimit as String] = kSecMatchLimitOne
            var out: CFTypeRef?
            if SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data { return String(data: d, encoding: .utf8) }
        }
        return nil
    }

    static func delete(_ account: String) {
        for group in [true, false] { SecItemDelete(base(account, group: group) as CFDictionary) }
    }
}

enum ProfileStore {
    static var url: URL { AppGroup.file("profiles.json") }
    private struct Stored: Codable { var name: String; var fields: [String: String]; var sensitive: [String] }

    static func account(_ profile: String, _ key: String) -> String { "\(profile)::\(key)" }

    static func all() -> [Profile] {
        guard let d = try? Data(contentsOf: url), let s = try? JSONDecoder().decode([Stored].self, from: d), !s.isEmpty else {
            return [Profile(name: "Default", fields: Dictionary(uniqueKeysWithValues: Profile.defaultFields))]
        }
        return s.map { st in
            var f = st.fields
            for k in st.sensitive { f[k] = Keychain.get(account(st.name, k)) ?? "" }
            return Profile(name: st.name, fields: f)
        }
    }

    static func saveAll(_ profiles: [Profile]) {
        let old = (try? Data(contentsOf: url)).flatMap { try? JSONDecoder().decode([Stored].self, from: $0) } ?? []
        var stored: [Stored] = []
        for p in profiles {
            var plain: [String: String] = [:]; var sens: [String] = []
            for (k, v) in p.fields {
                if Profile.sensitiveKeys.contains(k) { Keychain.set(v, for: account(p.name, k)); sens.append(k) }
                else { plain[k] = v }
            }
            stored.append(Stored(name: p.name, fields: plain, sensitive: sens.sorted()))
        }
        // Remove Keychain items of deleted profiles/keys.
        for o in old { for k in o.sensitive where !stored.contains(where: { $0.name == o.name && $0.sensitive.contains(k) }) { Keychain.delete(account(o.name, k)) } }
        if let d = try? JSONEncoder().encode(stored) { try? AppGroup.writeAtomic(d, to: url) }
    }

    static func active() -> Profile {
        let name = Settings.load().activeProfile
        let all = all()
        return all.first { $0.name == name } ?? all[0]
    }
}
