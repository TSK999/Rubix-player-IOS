import Foundation

public final class NativeServices: @unchecked Sendable {
    public let cache: NativeCache
    public let http: NativeHTTP
    public let proxy: NativeProxy
    public let player: NativePlayer
    public init(origin: String, support: URL, caches: URL, vault: SessionVault) throws {
        cache = try NativeCache(root: caches.appendingPathComponent("media"))
        http = try NativeHTTP(staging: caches.appendingPathComponent("transfers"))
        proxy = try NativeProxy(origin: origin, vault: vault, http: http, cache: cache)
        player = NativePlayer(proxy: proxy, cache: cache, persistence: support.appendingPathComponent("playback"))
    }
}
