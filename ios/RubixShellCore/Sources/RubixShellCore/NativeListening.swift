import Foundation

public struct PlayerListenEvent: Codable, Sendable {
    public var user_id: String
    public var event_id: String
    public var playback_session_id: String
    public var server_id: String
    public var track_id: String
    public var device_id: String
    public var title: String
    public var artist: String
    public var album: String
    public var started_at: String
    public var listened_seconds: Double
    public var duration_seconds: Double
    public var completed: Bool
    public var scrobble_status: String
    public var updated_at: String
    public var eligible_seconds: Double?
}
/// Native checkpoints survive suspension of the JavaScript controller. No account tokens or
/// music credentials are accepted. The bridge exports metadata only to the same signed-in user.
final class NativeListening: @unchecked Sendable {
    private var user: String?
    private var server: String?
    private var device: String?
    private var baseline = 0.0
    private var session: String?
    private var records: [String:PlayerListenEvent] = [:]
    private let root: URL
    private var lastSave = Date.distantPast
    init(root: URL) { self.root = root }
    func configure(user: String?, server: String?, device: String?, state: NativePlaybackState) throws {
        try save()
        guard let user = user, let server = server, let device = device else {
            self.user = nil; self.server = nil; self.device = nil; records = [:]; session = nil; return
        }
        guard [user,server,device].allSatisfy({UUID(uuidString:$0) != nil}) else { throw NativeError.invalidRequest }
        if self.user == user && self.server == server && self.device == device { return }
        self.user = user; self.server = server; self.device = device; session = state.playbackSessionId
        baseline = state.listenedSeconds ?? 0; records = [:]
        let file = root.appendingPathComponent(user + ".json")
        if let size = try? file.resourceValues(forKeys: [.fileSizeKey]).fileSize, size <= 32 * 1024 * 1024,
           let data = try? Data(contentsOf: file), let values = try? JSONDecoder().decode([PlayerListenEvent].self, from: data) {
            records = Dictionary(values.filter{$0.user_id == user}.prefix(10000).map{($0.event_id,$0)},uniquingKeysWith: {a,b in a.listened_seconds > b.listened_seconds ? a : b})
        }
    }
    func restore(_ event: PlayerListenEvent) throws {
        guard event.user_id == user, event.server_id == server, event.device_id == device,
              UUID(uuidString:event.playback_session_id) != nil, UUID(uuidString:event.event_id) != nil,
              event.listened_seconds.isFinite, (0...604800).contains(event.listened_seconds) else { throw NativeError.invalidRequest }
        if (records[event.event_id]?.listened_seconds ?? -1) <= event.listened_seconds { records[event.event_id] = event; try save() }
    }
    private func identifier(_ user: String, _ session: String, _ device: String) -> String {
        let digest = nativeHash(user.lowercased() + ":" + session.lowercased() + ":" + device.lowercased())
        var bytes = stride(from:0,to:32,by:2).map { offset -> UInt8 in
            let start = digest.index(digest.startIndex,offsetBy:offset), end = digest.index(start,offsetBy:2)
            return UInt8(digest[start..<end],radix:16)!
        }
        bytes[6] = (bytes[6] & 15) | 80; bytes[8] = (bytes[8] & 63) | 128
        let hex = bytes.map{String(format:"%02x",$0)}.joined(), a = Array(hex)
        return String(a[0..<8]) + "-" + String(a[8..<12]) + "-" + String(a[12..<16]) + "-" + String(a[16..<20]) + "-" + String(a[20..<32])
    }
    func checkpoint(_ state: NativePlaybackState, force: Bool = false) throws {
        guard let user = user, let server = server, let device = device, let id = state.playbackSessionId, let track = state.current?.track else { return }
        if session != id { session = id; baseline = 0 }
        let key = identifier(user,id,device), now = ISO8601DateFormatter().string(from:Date())
        let previous = records[key]
        var event = previous ?? PlayerListenEvent(user_id:user,event_id:key,playback_session_id:id,server_id:server,track_id:track.id,device_id:device,title:track.title,artist:track.artist ?? "",album:track.album ?? "",started_at:now,listened_seconds:0,duration_seconds:state.duration,completed:false,scrobble_status:state.inheritedScrobbleStatus ?? "pending",updated_at:now,eligible_seconds:nil)
        // Accumulate deltas so Rubix account changes never import listening from before sign-in.
        let total = state.listenedSeconds ?? 0
        event.listened_seconds += max(0,total - baseline); baseline = total
        event.eligible_seconds = event.listened_seconds + (state.inheritedListeningSeconds ?? 0)
        if state.inheritedScrobbleStatus == "submitted" { event.scrobble_status = "submitted" }
        else if state.inheritedScrobbleStatus == "uncertain", event.scrobble_status == "pending" { event.scrobble_status = "uncertain" }
        event.duration_seconds = state.duration; event.updated_at = now
        event.completed = event.completed || (state.status == "stopped" && state.duration > 0 && state.time >= state.duration-0.5)
        records[key] = event
        if records.count > 10000 {
            // Never silently drop unsynchronized history.
            records.removeValue(forKey:key); throw NativeError.storage
        }
        if force || Date().timeIntervalSince(lastSave) >= 10 { try save() }
    }
    func events(user: String) throws -> [PlayerListenEvent] {
        guard self.user == user else { throw NativeError.signedOut }
        return Array(records.values.sorted{$0.updated_at > $1.updated_at}.prefix(1000))
    }
    func acknowledge(user: String, ids: [String]) throws {
        guard self.user == user, ids.count <= 1000 else { throw NativeError.invalidRequest }
        // JS commits the events into its durable outbox before acknowledging. The current
        // segment stays native to retain its exact cumulative total across restarts.
        var changed = false
        for id in ids where records[id]?.playback_session_id != session { if records.removeValue(forKey:id) != nil { changed = true } }
        if changed { try save() }
    }
    private func save() throws {
        guard let user = user else { return }
        try writeProtected(JSONEncoder().encode(Array(records.values)),to:root.appendingPathComponent(user + ".json")); lastSave = Date()
    }
}
