import Foundation

public struct OfflineTrack: Codable, Sendable {
    public let track: NativeTrack
    public let quality: String
    public let bytes: Int64
    public let savedAt: Date
}
/// User-requested offline files live outside the evictable playback cache.
public actor NativeDownloads {
    private let root: URL
    private let budget: Int64 = 2 * 1024 * 1024 * 1024
    public init(root: URL) throws { self.root = root; try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true) }
    private func folder(_ account: String) throws -> URL {
        guard account.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil else { throw NativeError.invalidRequest }
        return root.appendingPathComponent(account)
    }
    private func name(_ id: String, _ quality: String) -> String { nativeHash(id + ":" + quality) }
    public func file(account: String, id: String, quality: String) throws -> URL? {
        let path = try folder(account).appendingPathComponent(name(id,quality)).appendingPathExtension("audio")
        return FileManager.default.fileExists(atPath: path.path) ? path : nil
    }
    public func list(account: String) throws -> [OfflineTrack] {
        let path = try folder(account)
        return ((try? FileManager.default.contentsOfDirectory(at: path, includingPropertiesForKeys: nil)) ?? []).filter { $0.pathExtension == "json" }.compactMap { url in
            guard let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize, size < 32768,
                  let data = try? Data(contentsOf: url) else { return nil }
            return try? JSONDecoder().decode(OfflineTrack.self, from: data)
        }
    }
    public func save(source: URL, account: String, track: NativeTrack, quality: String) throws {
        try track.validate(); try NativeRequestPolicy.validateQuality(quality); try Task.checkCancellation()
        let bytes = Int64(try source.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0)
        let records = try list(account: account)
        guard records.count < 2000, records.reduce(Int64(0), { $0 + $1.bytes }) + bytes <= budget else { throw NativeError.storage }
        let path = try folder(account); try FileManager.default.createDirectory(at: path, withIntermediateDirectories: true)
        let base = path.appendingPathComponent(name(track.id,quality)), target = base.appendingPathExtension("audio")
        if FileManager.default.fileExists(atPath: target.path) { return }
        try FileManager.default.copyItem(at: source, to: target)
        do {
            #if os(iOS)
            try FileManager.default.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: target.path)
            #endif
            try writeProtected(JSONEncoder().encode(OfflineTrack(track: track, quality: quality, bytes: bytes, savedAt: Date())), to: base.appendingPathExtension("json"))
        } catch { try? FileManager.default.removeItem(at: target); throw error }
    }
    public func remove(account: String, id: String, quality: String) throws {
        let base = try folder(account).appendingPathComponent(name(id,quality))
        for suffix in ["audio","json"] { let url = base.appendingPathExtension(suffix); if FileManager.default.fileExists(atPath: url.path) { try FileManager.default.removeItem(at: url) } }
    }
}
