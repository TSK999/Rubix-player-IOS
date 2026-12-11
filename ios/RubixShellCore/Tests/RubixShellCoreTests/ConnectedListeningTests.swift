import XCTest
@testable import RubixShellCore

final class ConnectedListeningTests: XCTestCase {
    func testNativeListeningPersistsBackgroundSegmentsAndExcludesPreviousAccountTime() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let user = "11111111-1111-4111-8111-111111111111", server = "22222222-2222-4222-8222-222222222222", device = "33333333-3333-4333-8333-333333333333"
        let listener = NativeListening(root: root)
        var state = NativePlaybackState(); state.queue = [NativeQueueEntry(track: NativeTrack(id:"1",title:"Track"))]; state.index = 0
        state.playbackSessionId = "44444444-4444-4444-8444-444444444444"; state.listenedSeconds = 12; state.duration = 100
        try listener.configure(user:user,server:server,device:device,state:state)
        state.listenedSeconds = 22; try listener.checkpoint(state,force:true)
        let events = try listener.events(user:user)
        XCTAssertEqual(events.count,1); XCTAssertEqual(events[0].listened_seconds,10)
        // Deterministic UUID matches the JS SHA-256 event ID algorithm and survives restart.
        XCTAssertNotNil(UUID(uuidString:events[0].event_id))
        let restored = NativeListening(root:root);try restored.configure(user:user,server:server,device:device,state:state)
        XCTAssertEqual(try restored.events(user:user)[0].event_id,events[0].event_id)
        state.listenedSeconds = 25;try restored.checkpoint(state,force:true)
        XCTAssertEqual(try restored.events(user:user)[0].listened_seconds,13)
        XCTAssertThrowsError(try restored.events(user:"55555555-5555-4555-8555-555555555555"))
    }
    func testHandoffEligibilityDoesNotInflateSegmentListening() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at:root) }
        let listener = NativeListening(root:root), user = UUID().uuidString
        var state = NativePlaybackState();state.queue = [NativeQueueEntry(track:NativeTrack(id:"same-track",title:"Track"))];state.index = 0;state.playbackSessionId = UUID().uuidString
        state.listenedSeconds = 0;state.inheritedListeningSeconds = 45;state.inheritedScrobbleStatus = "pending";state.duration = 100
        try listener.configure(user:user,server:UUID().uuidString,device:UUID().uuidString,state:state)
        state.listenedSeconds = 10;try listener.checkpoint(state,force:true)
        let event = try listener.events(user:user)[0]
        XCTAssertEqual(event.listened_seconds,10);XCTAssertEqual(event.eligible_seconds,55)
    }
    func testExplicitOfflineFilesRemainAfterTheSourceCacheIsRemoved() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at:root) }
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true)
        let file = root.appendingPathComponent("temporary.mp3");try Data(repeating:1,count:1024).write(to:file)
        let downloads = try NativeDownloads(root:root.appendingPathComponent("offline")), account = String(repeating:"a",count:64)
        try await downloads.save(source:file,account:account,track:NativeTrack(id:"1",title:"Track"),quality:"original")
        try FileManager.default.removeItem(at:file)
        let saved = try await downloads.file(account:account,id:"1",quality:"original")
        XCTAssertNotNil(saved);XCTAssertTrue(FileManager.default.fileExists(atPath:saved!.path))
        try await downloads.remove(account:account,id:"1",quality:"original")
        let removed = try await downloads.file(account:account,id:"1",quality:"original")
        XCTAssertNil(removed)
    }
}
