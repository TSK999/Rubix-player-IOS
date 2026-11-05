import Foundation

func writeProtected(_ data: Data, to url: URL) throws {
    try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    #if os(iOS)
    try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    #else
    try data.write(to: url, options: .atomic)
    #endif
}
public actor NativeCache {
    public static let maximumTrack: Int64 = 256 * 1024 * 1024
    public static let maximumArtwork = 8 * 1024 * 1024
    private let root: URL
    private let budget: Int64
    private var pinned: URL?
    public init(root: URL, budget: Int64 = 512 * 1024 * 1024) throws {
        self.root = root.standardizedFileURL; self.budget = budget
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    }
    public static func account(origin: String, namespace: String) -> String { nativeHash(origin + "\n" + namespace) }
    private func location(_ account: String, _ key: String, _ kind: String) throws -> URL {
        guard account.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil, ["metadata", "audio", "artwork"].contains(kind) else { throw NativeError.invalidRequest }
        return root.appendingPathComponent(account).appendingPathComponent(kind).appendingPathComponent(nativeHash(key))
    }
    public func pin(_ value: URL?) { pinned = value }
    public func file(account: String, key: String, kind: String) throws -> URL? {
        let url = try location(account,key,kind)
        guard FileManager.default.fileExists(atPath: url.path) else { return nil }
        try FileManager.default.setAttributes([.modificationDate: Date()], ofItemAtPath: url.path); return url
    }
    public func data(account: String, key: String) throws -> Data? {
        guard let url = try file(account: account, key: key, kind: "metadata") else { return nil }
        guard (try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0) <= 12 * 1024 * 1024 else { try remove(url); return nil }
        return try Data(contentsOf: url)
    }
    public func store(_ data: Data, account: String, key: String, kind: String) throws -> URL {
        guard kind != "audio", data.count <= (kind == "artwork" ? Self.maximumArtwork : 12 * 1024 * 1024) else { throw NativeError.invalidResponse }
        let url = try location(account,key,kind); try writeProtected(data, to: url); try evict(protecting: url); return url
    }
    public func adopt(_ temporary: URL, account: String, key: String) throws -> URL {
        let size = Int64(try temporary.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0)
        guard size > 0, size <= Self.maximumTrack, size <= budget else { throw NativeError.oversized }
        let url = try location(account,key,"audio"), part = url.appendingPathExtension("part")
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: part) }
        try FileManager.default.moveItem(at: temporary, to: part)
        #if os(iOS)
        try FileManager.default.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: part.path)
        #endif
        if FileManager.default.fileExists(atPath: url.path) { _ = try FileManager.default.replaceItemAt(url, withItemAt: part) }
        else { try FileManager.default.moveItem(at: part, to: url) }
        try evict(protecting: url); return url
    }
    private func files() -> [(URL, Int64, Date)] {
        let keys: [URLResourceKey] = [.isRegularFileKey, .fileSizeKey, .contentModificationDateKey]
        guard let iterator = FileManager.default.enumerator(at: root, includingPropertiesForKeys: keys) else { return [] }
        return iterator.compactMap { value in
            guard let url = value as? URL, let properties = try? url.resourceValues(forKeys: Set(keys)), properties.isRegularFile == true else { return nil }
            return (url, Int64(properties.fileSize ?? 0), properties.contentModificationDate ?? .distantPast)
        }
    }
    private func evict(protecting url: URL) throws {
        let all = files().sorted { $0.2 < $1.2 }; var bytes = all.reduce(Int64(0)) { $0 + $1.1 }; var count = all.count
        for item in all where bytes > budget || count > 2048 {
            if item.0 == pinned || item.0 == url { continue }
            try FileManager.default.removeItem(at: item.0); bytes -= item.1; count -= 1
        }
        guard bytes <= budget else { try? FileManager.default.removeItem(at: url); throw NativeError.storage }
    }
    public func usage() -> Int64 { files().reduce(0) { $0 + $1.1 } }
    public func remove(_ url: URL) throws {
        guard url.standardizedFileURL.path.hasPrefix(root.path + "/") else { throw NativeError.invalidRequest }
        if FileManager.default.fileExists(atPath: url.path) { try FileManager.default.removeItem(at: url) }
    }
    public func clearMetadata(account: String) throws {
        let folder = try location(account,"unused","metadata").deletingLastPathComponent()
        if FileManager.default.fileExists(atPath: folder.path) { try FileManager.default.removeItem(at: folder) }
    }
}
