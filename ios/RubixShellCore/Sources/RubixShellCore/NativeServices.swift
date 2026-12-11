import Foundation

public final class NativeServices: @unchecked Sendable {
    public let cache: NativeCache
    public let http: NativeHTTP
    public let proxy: NativeProxy
    public let downloads: NativeDownloads
    public let player: NativePlayer
    #if os(iOS)
    @MainActor private var systemMedia: NativeSystemMedia?
    @MainActor public func enableSystemMedia() {
        if systemMedia == nil { let system = NativeSystemMedia(player: player, proxy: proxy); systemMedia = system; system.start() }
    }
    #endif
    public init(origin: String, support: URL, caches: URL, vault: SessionVault) throws {
        cache = try NativeCache(root: caches.appendingPathComponent("media"))
        http = try NativeHTTP(staging: caches.appendingPathComponent("transfers"))
        downloads = try NativeDownloads(root: support.appendingPathComponent("downloads"))
        proxy = try NativeProxy(origin: origin, vault: vault, http: http, cache: cache, downloads: downloads)
        player = NativePlayer(proxy: proxy, cache: cache, persistence: support.appendingPathComponent("playback"))
    }
}
