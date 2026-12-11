import Foundation
import CryptoKit

public enum NativeError: Error, LocalizedError, Equatable {
    case invalidRequest, signedOut, unreachable, expired, authentication, rateLimited, invalidResponse, oversized, unsupportedAudio, audioUnavailable, storage, cancelled
    public var errorDescription: String? {
        switch self {
        case .invalidRequest: return "Invalid music request."
        case .signedOut: return "Sign in to Navidrome first."
        case .unreachable: return "Cannot reach the server. Check Tailscale and try again."
        case .expired: return "Your session expired. Sign in again. Cached tracks remain on this device."
        case .authentication: return "Sign-in failed. Check the username and password."
        case .rateLimited: return "Too many sign-in attempts. Try again in 15 minutes."
        case .invalidResponse: return "The server returned an invalid response."
        case .oversized: return "This track exceeds the 256 MB playback limit. Select MP3 quality and try again."
        case .unsupportedAudio: return "This file could not be decoded. Try MP3 quality in Settings."
        case .audioUnavailable: return "Audio output is unavailable. Check the output device and try Play again."
        case .storage: return "Native storage is unavailable. Free some space and try again."
        case .cancelled: return "Request cancelled."
        }
    }
}
public func nativeHash(_ value: String) -> String { SHA256.hash(data: Data(value.utf8)).map { String(format: "%02x", $0) }.joined() }
public struct NativeSession: Codable, Sendable, Equatable {
    public var sequence: Int64 = 0
    public var status = "signed-out"
    public var username: String?
    public var namespace: String?
    public var message: String?
    public init() {}
    public var available: Bool { status != "signed-out" && namespace != nil }
}
public struct SessionSecret: Codable, Sendable {
    public let origin: String
    public let username: String
    public let namespace: String
    public var cookie: String
    public var csrf: String
}
public struct NativeTrack: Codable, Sendable, Equatable {
    public var id: String
    public var title: String
    public var artist: String?
    public var album: String?
    public var albumId: String?
    public var coverArt: String?
    public var duration: Double?
    public var suffix: String?
    public var contentType: String?
    public var bitRate: Double?
    public var samplingRate: Double?
    public var bitDepth: Double?
    public var channelCount: Double?
    public var starred: String?
    public init(id: String, title: String) { self.id = id; self.title = title }
    public func validate() throws {
        try NativeRequestPolicy.validateID(id)
        guard !title.isEmpty, title.count <= 1024,
              [artist, album, albumId, coverArt, suffix, contentType, starred].allSatisfy({ ($0?.count ?? 0) <= 1024 }),
              duration == nil || (duration!.isFinite && duration! >= 0 && duration! < 7 * 24 * 3600) else { throw NativeError.invalidRequest }
    }
}
public struct NativeQueueEntry: Codable, Sendable, Equatable {
    public var key = UUID().uuidString
    public var track: NativeTrack
    public init(track: NativeTrack) { self.track = track }
}
public struct NativePlaybackState: Codable, Sendable {
    public var playbackSessionId: String?
    public var listenedSeconds: Double?
    public var inheritedListeningSeconds: Double?
    public var inheritedScrobbleStatus: String?
    public var sequence: Int64 = 0
    public var queue: [NativeQueueEntry] = []
    public var index = -1
    public var status = "idle"
    public var time = 0.0
    public var duration = 0.0
    public var volume: Float = 0.75
    public var shuffle = false
    public var `repeat` = "off"
    public var error: String?
    public var recent: [NativeTrack] = []
    public var quality = "original"
    public var downloadBytes: Int64 = 0
    public var downloadTotal: Int64?
    public var fromCache = false
    public var audio: NativeAudioSettings?
    public var delivered: NativeAudioFacts?
    public init() {}
    public var current: NativeQueueEntry? { queue.indices.contains(index) ? queue[index] : nil }
}
public struct NativePlaybackPosition: Codable, Sendable {
    public let sequence: Int64
    public let entryKey: String?
    public let time: Double
    public let duration: Double
    public let status: String
    public let listenedSeconds: Double?
    public let downloadBytes: Int64
    public let downloadTotal: Int64?
    init(_ s: NativePlaybackState) { listenedSeconds = s.listenedSeconds; sequence = s.sequence; entryKey = s.current?.key; time = s.time; duration = s.duration; status = s.status; downloadBytes = s.downloadBytes; downloadTotal = s.downloadTotal }
}
public enum NativeRequestPolicy {
    public static let operations: [String: Set<String>] = [
        "ping": [], "getArtists": [], "getPlaylists": [], "getStarred2": [],
        "getAlbumList2": ["type", "size", "offset", "fromYear", "toYear", "genre"],
        "getAlbum": ["id"], "getArtist": ["id"], "getSong": ["id"], "getPlaylist": ["id"],
        "search3": ["query", "artistCount", "artistOffset", "albumCount", "albumOffset", "songCount", "songOffset"],
        "createPlaylist": ["name", "playlistId", "songId"], "updatePlaylist": ["playlistId", "name", "songIdToAdd", "songIndexToRemove"],
        "star": ["id", "albumId", "artistId"], "unstar": ["id", "albumId", "artistId"], "scrobble": ["id", "time", "submission"]
    ]
    public static let mutations: Set<String> = ["createPlaylist", "updatePlaylist", "star", "unstar", "scrobble"]
    public static func validate(_ endpoint: String, _ params: [[String]]) throws {
        guard let allowed = operations[endpoint], params.count <= 2000 else { throw NativeError.invalidRequest }
        for pair in params {
            guard pair.count == 2, allowed.contains(pair[0]), pair[1].count <= 2048, pair[1].unicodeScalars.allSatisfy({ !CharacterSet.controlCharacters.contains($0) }) else { throw NativeError.invalidRequest }
            if pair[0] == "size" || pair[0].hasSuffix("Count") { guard let v = Int(pair[1]), (0...500).contains(v) else { throw NativeError.invalidRequest } }
            if pair[0] == "offset" || pair[0].hasSuffix("Offset") || pair[0] == "songIndexToRemove" { guard let v = Int(pair[1]), (0...999999999).contains(v) else { throw NativeError.invalidRequest } }
        }
    }
    public static func validateID(_ value: String) throws {
        guard !value.isEmpty, value.count <= 256, !value.contains("/"), !value.contains("\\"), value.unicodeScalars.allSatisfy({ !CharacterSet.controlCharacters.contains($0) }) else { throw NativeError.invalidRequest }
    }
    public static func validateQuality(_ value: String) throws { guard ["original", "320", "192", "128"].contains(value) else { throw NativeError.invalidRequest } }
}
