import Foundation
import XCTest
@testable import RubixShellCore

final class PreferencesStoreTests: XCTestCase {
    private var folder: URL!
    private var url: URL { folder.appendingPathComponent("settings.json") }
    override func setUpWithError() throws {
        folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }
    override func tearDownWithError() throws { try FileManager.default.removeItem(at: folder) }
    func testFreshInstallUsesSharedDefaultAndNoEndpoint() throws {
        let state = try PreferencesStore(url: url).load()
        XCTAssertEqual(state.appearance["background"] as? String, "#191919")
        XCTAssertEqual(state.endpoint, "")
        XCTAssertFalse(state.recovered)
        XCTAssertEqual(state.launchPayload["hasSavedServer"] as? Bool, false)
        XCTAssertNil(state.launchPayload["endpoint"])
    }
    func testAtomicRoundTripPreservesCustomBackgroundAndServerSeparately() throws {
        let store = try PreferencesStore(url: url)
        var appearance = store.load().appearance
        appearance["background"] = "#123456"
        try store.save(preferences: ["volume": 0.6, "experience": ["appearance": ["activeTheme": "amber"]]], appearance: appearance)
        try store.save(endpoint: "https://music.example.ts.net:8443/")
        let reopened = try PreferencesStore(url: url).load()
        XCTAssertEqual(reopened.appearance["background"] as? String, "#123456")
        XCTAssertEqual(reopened.preferences["volume"] as? Double, 0.6)
        XCTAssertEqual(reopened.endpoint, "https://music.example.ts.net:8443")
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: folder.path), ["settings.json"])
    }
    func testInvalidAndOversizedRecordsRecoverWithoutPermanentStartupFailure() throws {
        try Data("invalid".utf8).write(to: url)
        let store = try PreferencesStore(url: url)
        XCTAssertTrue(store.load().recovered)
        try Data(repeating: 0, count: PreferencesStore.maximumBytes + 1).write(to: url)
        XCTAssertThrowsError(try PreferencesStore.readBounded(url))
        XCTAssertTrue(store.load().recovered)
        try store.save(preferences: [:], appearance: store.load().appearance)
        XCTAssertFalse(store.load().recovered)
    }
    func testEndpointsRejectLoopbackPlaintextCredentialsAndUnexpectedRoutes() throws {
        for value in ["http://127.0.0.1:3000", "https://localhost:8443", "http://x.ts.net:8443", "https://x.ts.net", "https://x.ts.net:8443/api", "https://u:p@x.ts.net:8443", "https://x.ts.net:8443?token=secret"] {
            XCTAssertThrowsError(try PreferencesStore.validateEndpoint(value), value)
        }
        XCTAssertEqual(try PreferencesStore.validateEndpoint(""), "")
    }
    func testPreferencesAndExportsRejectSecrets() throws {
        let store = try PreferencesStore(url: url)
        XCTAssertThrowsError(try store.validatePreferences(["password": "secret"]))
        XCTAssertThrowsError(try store.validatePreferences(["experience": ["TOKEN": "secret"]]))
        XCTAssertThrowsError(try store.validateExport(["schema": "rubix.settings.v1", "preferences": ["volume": 1], "endpoint": "private"], name: "Rubix-Settings.json"))
        XCTAssertNoThrow(try store.validateExport(["schema": "rubix.settings.v1", "preferences": ["volume": 0.5]], name: "Rubix-Settings.json"))
        let theme = try XCTUnwrap(store.load().appearance["theme"] as? [String: Any])
        XCTAssertNoThrow(try store.validateExport(["schema": "rubix.theme.v1", "theme": theme], name: "Rubix-Theme.json"))
    }
    func testMismatchedThemeCacheFallsBackBeforeFirstPaint() throws {
        let store = try PreferencesStore(url: url)
        try store.save(preferences: [:], appearance: store.load().appearance)
        var record = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        record["preferences"] = ["experience": ["appearance": ["activeTheme": "invalid-theme"]]]
        try JSONSerialization.data(withJSONObject: record).write(to: url)
        XCTAssertTrue(store.load().recovered)
        XCTAssertEqual(store.load().appearance["background"] as? String, "#191919")
    }
}
