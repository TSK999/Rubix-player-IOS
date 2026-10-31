import Foundation
import CryptoKit

public struct ShellSettings {
    public var preferences: [String: Any]
    public var appearance: [String: Any]
    public var endpoint: String
    public var recovered: Bool
    public var launchPayload: [String: Any] {
        ["preferences": preferences, "appearance": appearance, "hasSavedServer": false]
    }
}

public enum ShellStorageError: Error, LocalizedError {
    case invalidSettings, invalidEndpoint, oversized, credentialsNotAllowed
    public var errorDescription: String? {
        switch self {
        case .invalidSettings: return "Invalid settings data."
        case .invalidEndpoint: return "Use the existing Tailscale HTTPS origin on port 8443."
        case .oversized: return "Settings files must be smaller than 256 KB."
        case .credentialsNotAllowed: return "Credentials and session secrets cannot be stored in ordinary settings."
        }
    }
}

/// Ordinary preferences only. Future authentication secrets belong in Keychain.
/// A single atomic record keeps the preferences and derived launch colors together.
public final class PreferencesStore: @unchecked Sendable {
    public static let maximumBytes = 256 * 1024
    private let url: URL
    private let lock = NSRecursiveLock()
    private let defaults: [String: Any]
    private let preferenceKeys: Set<String> = ["volume", "streamQuality", "compact", "interfaceScale", "minimizeToTray", "sidebarCollapsed", "preloadNext", "audio", "experience"]
    private let forbiddenKeys: Set<String> = ["password", "token", "cookie", "csrf", "secret", "credentials", "session"]

    public init(url: URL) throws {
        self.url = url
        guard let resource = Bundle.module.url(forResource: "launch-defaults", withExtension: "json"),
              let data = try? Data(contentsOf: resource),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw ShellStorageError.invalidSettings
        }
        self.defaults = object
        guard Self.validAppearance(object) else { throw ShellStorageError.invalidSettings }
    }

    public func load() -> ShellSettings {
        lock.lock(); defer { lock.unlock() }
        let fallback = ShellSettings(preferences: [:], appearance: defaults, endpoint: "", recovered: false)
        guard FileManager.default.fileExists(atPath: url.path) else { return fallback }
        do {
            let size = (try url.resourceValues(forKeys: [.fileSizeKey])).fileSize ?? 0
            guard size <= Self.maximumBytes else { throw ShellStorageError.oversized }
            let data = try Self.readBounded(url)
            guard let value = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  value["schemaVersion"] as? Int == 1,
                  let preferences = value["preferences"] as? [String: Any],
                  let appearance = value["appearance"] as? [String: Any], Self.validAppearance(appearance),
                  let endpoint = value["endpoint"] as? String else { throw ShellStorageError.invalidSettings }
            try validatePreferences(preferences)
            // Reject a stale/partial appearance cache before first paint.
            guard value["appearanceChecksum"] as? String == (try Self.appearanceChecksum(preferences, appearance)) else {
                throw ShellStorageError.invalidSettings
            }
            return ShellSettings(preferences: preferences, appearance: appearance,
                                 endpoint: try Self.validateEndpoint(endpoint), recovered: false)
        } catch {
            return ShellSettings(preferences: [:], appearance: defaults, endpoint: "", recovered: true)
        }
    }

    public func save(preferences: [String: Any], appearance: [String: Any]) throws {
        lock.lock(); defer { lock.unlock() }
        try validatePreferences(preferences)
        guard Self.validAppearance(appearance) else { throw ShellStorageError.invalidSettings }
        try rejectSecrets(appearance)
        var state = load()
        state.preferences = preferences; state.appearance = appearance
        try write(state)
    }

    public func save(endpoint: String) throws {
        lock.lock(); defer { lock.unlock() }
        var state = load(); state.endpoint = try Self.validateEndpoint(endpoint)
        try write(state)
    }

    public static func validateEndpoint(_ value: String) throws -> String {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { return "" }
        guard let parts = URLComponents(string: trimmed), parts.scheme?.lowercased() == "https",
              let host = parts.host?.lowercased(), host.range(of: "^[a-z0-9.-]+\\.ts\\.net$", options: .regularExpression) != nil,
              parts.port == 8443, parts.user == nil, parts.password == nil,
              parts.query == nil, parts.fragment == nil, ["", "/"].contains(parts.path) else {
            throw ShellStorageError.invalidEndpoint
        }
        return "https://\(host):8443"
    }

    public static func validAppearance(_ appearance: [String: Any]) -> Bool {
        guard let theme = appearance["theme"] as? [String: Any], let colors = theme["colors"] as? [String: Any] else { return false }
        let values = [appearance["background"], appearance["text"], appearance["textMuted"]] +
            ["background", "sidebar", "surface", "border", "accent", "hover", "text", "textMuted", "progress", "visualizer"].map { colors[$0] }
        return values.allSatisfy { value in
            guard let color = value as? String else { return false }
            return color.range(of: "^#[0-9a-fA-F]{6}$", options: .regularExpression) != nil
        }
    }

    public func validatePreferences(_ preferences: [String: Any]) throws {
        guard Set(preferences.keys).isSubset(of: preferenceKeys), JSONSerialization.isValidJSONObject(preferences) else {
            throw ShellStorageError.invalidSettings
        }
        try rejectSecrets(preferences)
    }
    public static func readBounded(_ url: URL) throws -> Data {
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        let data = try handle.read(upToCount: maximumBytes + 1) ?? Data()
        guard data.count <= maximumBytes else { throw ShellStorageError.oversized }
        return data
    }
    public func validateExport(_ object: [String: Any], name: String) throws {
        try rejectSecrets(object)
        if name == "Rubix-Settings.json" {
            guard Set(object.keys) == ["schema", "preferences"], object["schema"] as? String == "rubix.settings.v1",
                  let preferences = object["preferences"] as? [String: Any] else { throw ShellStorageError.invalidSettings }
            try validatePreferences(preferences)
        } else if name == "Rubix-Theme.json" {
            guard Set(object.keys) == ["schema", "theme"], object["schema"] as? String == "rubix.theme.v1",
                  let theme = object["theme"] as? [String: Any], Set(theme.keys) == ["id", "name", "colors"],
                  let id = theme["id"] as? String, id.range(of: "^[-a-zA-Z0-9]{1,80}$", options: .regularExpression) != nil,
                  let title = theme["name"] as? String, !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, title.count <= 40,
                  let colors = theme["colors"] as? [String: Any], colors.count == 10,
                  let background = colors["background"] as? String,
                  let text = colors["text"] as? String, let muted = colors["textMuted"] as? String,
                  Self.validAppearance(["theme": theme, "background": background,
                                        "text": text, "textMuted": muted]) else {
                throw ShellStorageError.invalidSettings
            }
        } else { throw ShellStorageError.invalidSettings }
    }
    private func rejectSecrets(_ value: Any) throws {
        if let object = value as? [String: Any] {
            for (key, item) in object {
                if forbiddenKeys.contains(key.lowercased()) { throw ShellStorageError.credentialsNotAllowed }
                try rejectSecrets(item)
            }
        } else if let values = value as? [Any] { for item in values { try rejectSecrets(item) } }
    }
    private func write(_ settings: ShellSettings) throws {
        let value: [String: Any] = ["schemaVersion": 1, "preferences": settings.preferences,
                                    "appearance": settings.appearance, "endpoint": settings.endpoint,
                                    "appearanceChecksum": try Self.appearanceChecksum(settings.preferences, settings.appearance)]
        let data = try JSONSerialization.data(withJSONObject: value, options: [.sortedKeys])
        guard data.count <= Self.maximumBytes else { throw ShellStorageError.oversized }
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        #if os(iOS)
        try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        #else
        try data.write(to: url, options: [.atomic])
        #endif
    }
    private static func appearanceChecksum(_ preferences: [String: Any], _ appearance: [String: Any]) throws -> String {
        let data = try JSONSerialization.data(withJSONObject: ["preferences": preferences, "appearance": appearance], options: [.sortedKeys])
        return SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }
}
