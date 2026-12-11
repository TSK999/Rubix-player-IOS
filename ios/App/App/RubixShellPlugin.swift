import Foundation
import UIKit
import UniformTypeIdentifiers
import Capacitor
import RubixShellCore
import AVFAudio

private enum RubixNative {
    static let services = Result<NativeServices, Error> {
        let files = FileManager.default
        let support = try files.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true).appendingPathComponent("Rubix")
        let caches = try files.url(for: .cachesDirectory, in: .userDomainMask, appropriateFor: nil, create: true).appendingPathComponent("Rubix")
        return try NativeServices(origin: RubixSettings.store().load().endpoint, support: support, caches: caches, vault: KeychainSessionVault(service: (Bundle.main.bundleIdentifier ?? "com.rubix.player") + ".native-session"))
    }
}
private func bridgeObject<T: Encodable>(_ value: T) throws -> [String: Any] {
    guard let object = try JSONSerialization.jsonObject(with: JSONEncoder().encode(value)) as? [String: Any] else { throw NativeError.invalidResponse }; return object
}

@objc(RubixShellPlugin)
public final class RubixShellPlugin: CAPPlugin, CAPBridgedPlugin, UIDocumentPickerDelegate {
    public let identifier = "RubixShellPlugin"
    public let jsName = "RubixShell"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "restoreListening", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "configureListening", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "listeningEvents", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "acknowledgeListening", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "offlineTracks", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "downloadTrack", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancelDownload", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "removeDownload", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "accountStorage", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "bootstrap", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "savePreferences", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "saveEndpoint", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "importDocument", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "exportDocument", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "restoreSession", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "sessionState", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "login", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "logout", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "metadata", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "artwork", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "playback", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "playbackState", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setVisible", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cacheUsage", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "equalizerResponse", returnType: CAPPluginReturnPromise)
    ]
    private let work = DispatchQueue(label: "com.rubix.player.settings")
    private var observers: [NSObjectProtocol] = []
    private var downloads: [String: Task<Void,Never>] = [:]
    private let downloadLock = NSLock()
    private var documentCall: CAPPluginCall?
    public override func load() {
        Task { [weak self] in
            guard let services = try? RubixNative.services.get() else { return }
            await services.player.setListener { [weak self] state in
                guard let object = try? bridgeObject(state) else { return }
                DispatchQueue.main.async { self?.notifyListeners("playbackState", data: object) }
            }
            await services.proxy.setListener { [weak self] state in
                guard let object = try? bridgeObject(state) else { return }
                DispatchQueue.main.async { self?.notifyListeners("sessionState", data: object) }
            }
            await services.player.setPositionListener { [weak self] state in
                guard let object = try? bridgeObject(state) else { return }
                DispatchQueue.main.async { self?.notifyListeners("playbackPosition", data: object) }
            }
        }
        for (name, active) in [(UIApplication.didBecomeActiveNotification, true), (UIApplication.willResignActiveNotification, false)] {
            observers.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                self?.notifyListeners("appStateChange", data: ["active": active])
                Task { if let services = try? RubixNative.services.get() { await services.player.setVisible(active) } }
            })
        }
        Task { @MainActor in if let services = try? RubixNative.services.get() { services.enableSystemMedia() } }

    }
    deinit { observers.forEach { NotificationCenter.default.removeObserver($0) } }
    @objc func restoreListening(_ call: CAPPluginCall) {
        guard let value = call.getObject("event") else { call.reject("Invalid listening event."); return }
        run(call) { services in
            let event = try JSONDecoder().decode(PlayerListenEvent.self,from:JSONSerialization.data(withJSONObject:value))
            try await services.player.restoreListening(event); return [:]
        }
    }
    @objc func configureListening(_ call: CAPPluginCall) {
        run(call) { services in
            try await services.player.configureListening(user:call.getString("user"),server:call.getString("server"),device:call.getString("device")); return [:]
        }
    }
    @objc func listeningEvents(_ call: CAPPluginCall) {
        guard let user = call.getString("user") else { call.reject("Sign in to Rubix."); return }
        run(call) { services in
            let events = try await services.player.listeningEvents(user:user)
            return ["events":try events.map{try bridgeObject($0)}]
        }
    }
    @objc func acknowledgeListening(_ call: CAPPluginCall) {
        guard let user = call.getString("user"), let ids = call.getArray("ids",String.self), ids.count <= 1000 else { call.reject("Invalid listening checkpoint."); return }
        run(call) { services in try await services.player.acknowledgeListening(user:user,ids:ids); return [:] }
    }
    @objc func offlineTracks(_ call: CAPPluginCall) {
        run(call) { services in
            let account = try await services.proxy.account()
            let records = try await services.downloads.list(account: account)
            return ["items": try records.map { try bridgeObject($0) }]
        }
    }
    @objc func downloadTrack(_ call: CAPPluginCall) {
        guard let value = call.getObject("track"), let quality = call.getString("quality"), let id = value["id"] as? String else { call.reject("Invalid download."); return }
        downloadLock.lock()
        guard downloads[id] == nil else { downloadLock.unlock(); call.reject("This download is already running."); return }
        let task = Task { [weak self] in
            do {
                let track = try JSONDecoder().decode(NativeTrack.self, from: JSONSerialization.data(withJSONObject: value))
                let services = try RubixNative.services.get()
                try await services.proxy.download(track: track, quality: quality) { [weak self] bytes,total in
                    DispatchQueue.main.async { self?.notifyListeners("downloadProgress", data: ["id": id,"bytes": bytes,"total": total ?? 0]) }
                }
                call.resolve()
            } catch { call.reject(error is CancellationError ? "Download cancelled." : error.localizedDescription) }
            self?.finishDownload(id)
        }
        downloads[id] = task; downloadLock.unlock()
    }
    private func finishDownload(_ id: String) { downloadLock.lock(); downloads.removeValue(forKey: id); downloadLock.unlock() }
    @objc func cancelDownload(_ call: CAPPluginCall) {
        guard let id = call.getString("id") else { call.reject("Invalid download."); return }
        downloadLock.lock(); let task = downloads[id]; downloadLock.unlock(); task?.cancel(); call.resolve()
    }
    @objc func removeDownload(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), let quality = call.getString("quality") else { call.reject("Invalid download."); return }
        run(call) { services in
            let account = try await services.proxy.account()
            try await services.downloads.remove(account: account, id: id, quality: quality); return [:]
        }
    }
    @objc func accountStorage(_ call: CAPPluginCall) {
        guard let operation = call.getString("operation"), let key = call.getString("key") else { call.reject("Invalid account storage request."); return }
        work.async {
            do { let value = try AccountKeychain().perform(operation: operation, key: key, value: call.getString("value"))
                if let value = value { call.resolve(["value": value]) } else { call.resolve(["value": NSNull()]) }
            } catch { call.reject("Secure Rubix account storage is unavailable.") }
        }
    }
    @objc func bootstrap(_ call: CAPPluginCall) {
        work.async {
            do {
                let state = try RubixSettings.store().load(), info = Bundle.main.infoDictionary ?? [:]
                call.resolve(["schemaVersion": 3, "preferences": state.preferences, "endpoint": state.endpoint,
                              "recoveredPreferences": state.recovered,
                              "capabilities": ["milestone": 3, "nativePlayback": true, "networking": true, "backgroundPlayback": true, "effects": true, "playbackMode": "progressive-streaming"],
                              "info": ["name": info["CFBundleDisplayName"] as? String ?? "Rubix Player",
                                       "version": info["CFBundleShortVersionString"] as? String ?? "unknown",
                                       "build": info["CFBundleVersion"] as? String ?? "unknown",
                                       "bundleIdentifier": Bundle.main.bundleIdentifier ?? "unknown"]])
            } catch { call.reject("Native settings could not load. Retry startup.") }
        }
    }
    @objc func savePreferences(_ call: CAPPluginCall) {
        guard let preferences = call.getObject("preferences"), let appearance = call.getObject("appearance") else {
            call.reject("Invalid settings data."); return
        }
        work.async {
            do {
                let audio = try self.decodeAudio(preferences)
                try RubixSettings.store().save(preferences: preferences, appearance: appearance)
                let revision = DispatchTime.now().uptimeNanoseconds
                Task {
                    do {
                        let services = try RubixNative.services.get()
                        try await services.player.applyPreferences(volume: Float(preferences["volume"] as? Double ?? 0.75), quality: preferences["streamQuality"] as? String ?? "original", audio: audio, revision: revision)
                        DispatchQueue.main.async { [weak self] in
                            (self?.bridge?.viewController as? RubixViewController)?.applyAppearance(appearance); call.resolve()
                        }
                    } catch { call.reject("Audio settings could not be applied. Try again.") }
                }
            } catch { call.reject("Cannot save native settings. No credentials are accepted in settings files.") }
        }
    }
    @objc func saveEndpoint(_ call: CAPPluginCall) {
        guard let endpoint = call.getString("endpoint") else { call.reject("Enter a server address."); return }
        run(call) { services in
            let value = try PreferencesStore.validateEndpoint(endpoint)
            if try RubixSettings.store().load().endpoint == value { return [:] }
            try RubixSettings.store().save(endpoint: value); await services.player.reset(); try await services.proxy.configure(origin: value); return [:]
        }
    }
    private func run(_ call: CAPPluginCall, operation: @escaping (NativeServices) async throws -> [String: Any]) {
        Task {
            do { call.resolve(try await operation(RubixNative.services.get())) }
            catch is CancellationError { call.reject(NativeError.cancelled.localizedDescription) }
            catch let error as NativeError { call.reject(error.localizedDescription) }
            catch { call.reject("Native operation failed. Check storage and try again.") }
        }
    }
    private func sessionResult(_ services: NativeServices) async throws -> [String: Any] {
        ["session": try bridgeObject(await services.proxy.state()), "playback": try bridgeObject(await services.player.snapshot())]
    }
    private func decodeAudio(_ preferences: [String:Any]) throws -> NativeAudioSettings {
        guard let value = preferences["audio"] as? [String:Any] else { return NativeAudioSettings() }
        let audio = try JSONDecoder().decode(NativeAudioSettings.self, from: JSONSerialization.data(withJSONObject:value))
        try audio.validate(); return audio
    }
    @objc func equalizerResponse(_ call: CAPPluginCall) {
        run(call) { services in
            if let response = await services.player.equalizerResponse() { return ["response": try bridgeObject(response)] }
            return ["response": NSNull()]
        }
    }
    private func applyPreferences(_ services: NativeServices) async throws {
        let revision = DispatchTime.now().uptimeNanoseconds, preferences = try RubixSettings.store().load().preferences
        try await services.player.applyPreferences(volume: Float(preferences["volume"] as? Double ?? 0.75), quality: preferences["streamQuality"] as? String ?? "original", audio: try decodeAudio(preferences), revision: revision)
    }
    @objc func restoreSession(_ call: CAPPluginCall) {
        run(call) { services in _ = try await services.proxy.restore(); await services.player.activateAccount(); try await self.applyPreferences(services); return try await self.sessionResult(services) }
    }
    @objc func sessionState(_ call: CAPPluginCall) { run(call) { try bridgeObject(await $0.proxy.state()) } }
    @objc func login(_ call: CAPPluginCall) {
        guard let username = call.getString("username"), let password = call.getString("password") else { call.reject("Enter a username and password."); return }
        run(call) { services in await services.player.reset(); _ = try await services.proxy.login(username: username, password: password); await services.player.activateAccount(); try await self.applyPreferences(services); return try await self.sessionResult(services) }
    }
    @objc func logout(_ call: CAPPluginCall) { run(call) { services in await services.player.reset(); try await services.proxy.logout(); return try await self.sessionResult(services) } }
    @objc func metadata(_ call: CAPPluginCall) {
        guard let endpoint = call.getString("endpoint"), let params = call.getArray("params") as? [[String]] else { call.reject("Invalid library request."); return }
        run(call) { services in let data = try await services.proxy.metadata(endpoint: endpoint, params: params); guard let text = String(data: data, encoding: .utf8) else { throw NativeError.invalidResponse }; return ["json": text] }
    }
    @objc func artwork(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), let size = call.getInt("size") else { call.reject("Invalid artwork request."); return }
        run(call) { ["path": try await $0.proxy.artwork(id: id, size: size).absoluteString] }
    }
    @objc func playbackState(_ call: CAPPluginCall) { run(call) { try bridgeObject(await $0.player.snapshot()) } }
    @objc func playback(_ call: CAPPluginCall) {
        guard let command = call.getString("command") else { call.reject("Invalid playback command."); return }
        run(call) { services in
            let player = services.player
            switch command {
            case "loadQueue", "enqueue":
                guard let list = call.getArray("tracks"), list.count <= 2000 else { throw NativeError.invalidRequest }
                let encoded = try JSONSerialization.data(withJSONObject: list); guard encoded.count <= 2 * 1024 * 1024 else { throw NativeError.invalidRequest }
                let tracks = try JSONDecoder().decode([NativeTrack].self, from: encoded)
                if command == "loadQueue" { try await player.loadQueue(tracks, index: call.getInt("index") ?? 0, quality: call.getString("quality") ?? "original", autoplay: call.getBool("autoplay") ?? true) } else { try await player.enqueue(tracks, next: call.getBool("next") ?? false) }
            case "session": try await services.player.adoptPlaybackSession(call.getString("id") ?? "", inherited: call.getDouble("inherited") ?? 0, scrobble: call.getString("scrobble") ?? "pending")
            case "play": try await player.play()
            case "pause": await player.pause()
            case "stop": await player.stop()
            case "seek": guard let value = call.getDouble("time") else { throw NativeError.invalidRequest }; try await player.seek(value)
            case "next": try await player.next()
            case "previous": try await player.previous()
            case "select": guard let index = call.getInt("index") else { throw NativeError.invalidRequest }; try await player.select(index, autoplay: call.getBool("autoplay") ?? true)
            case "volume": guard let value = call.getDouble("volume") else { throw NativeError.invalidRequest }; try await player.setVolume(Float(value))
            case "quality": try await player.setQuality(call.getString("quality") ?? "")
            case "repeat": try await player.setRepeat(call.getString("repeat") ?? "")
            case "shuffle": guard let value = call.getBool("shuffle") else { throw NativeError.invalidRequest }; await player.setShuffle(value)
            case "remove": try await player.remove(call.getString("key") ?? "")
            case "move": try await player.move(call.getString("key") ?? "", direction: call.getInt("direction") ?? 0)
            case "clear": await player.clear(upcomingOnly: call.getBool("upcomingOnly") ?? false, exceptCurrent: call.getBool("exceptCurrent") ?? false)
            default: throw NativeError.invalidRequest
            }; return try bridgeObject(await player.snapshot())
        }
    }
    @objc func setVisible(_ call: CAPPluginCall) { guard let value = call.getBool("visible") else { call.reject("Invalid visibility."); return }; run(call) { await $0.player.setVisible(value); return [:] } }
    @objc func cacheUsage(_ call: CAPPluginCall) { run(call) { ["bytes": await $0.cache.usage(), "limit": 512 * 1024 * 1024] } }
    @objc func importDocument(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self, self.documentCall == nil, let controller = self.bridge?.viewController else {
                call.reject("A document operation is already open."); return
            }
            self.documentCall = call
            let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.json], asCopy: true)
            picker.delegate = self; picker.allowsMultipleSelection = false
            controller.present(picker, animated: true)
        }
    }
    public func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        documentCall?.resolve(["data": NSNull()]); documentCall = nil
    }
    public func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let call = documentCall else { return }; documentCall = nil
        guard let url = urls.first else { call.resolve(["data": NSNull()]); return }
        work.async {
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            do {
                let size = (try url.resourceValues(forKeys: [.fileSizeKey])).fileSize ?? 0
                guard size <= PreferencesStore.maximumBytes else { throw ShellStorageError.oversized }
                let data = try PreferencesStore.readBounded(url)
                guard data.count <= PreferencesStore.maximumBytes,
                      let object = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw ShellStorageError.invalidSettings }
                call.resolve(["data": object])
            } catch { call.reject("Choose a valid JSON settings or theme file smaller than 256 KB.") }
        }
    }
    @objc func exportDocument(_ call: CAPPluginCall) {
        guard let name = call.getString("name"), ["Rubix-Theme.json", "Rubix-Settings.json"].contains(name),
              let object = call.getObject("data"),
              let data = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys, .prettyPrinted]),
              data.count <= PreferencesStore.maximumBytes else { call.reject("Invalid export data."); return }
        do { try RubixSettings.store().validateExport(object, name: name) }
        catch { call.reject("Only credential-free Rubix theme and settings documents can be exported."); return }
        DispatchQueue.main.async { [weak self] in
            guard let self = self, self.documentCall == nil, let controller = self.bridge?.viewController else {
                call.reject("A document operation is already open."); return
            }
            self.documentCall = call
            let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
            do {
                try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                let file = folder.appendingPathComponent(name)
                try data.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
                let share = UIActivityViewController(activityItems: [file], applicationActivities: nil)
                share.popoverPresentationController?.sourceView = controller.view
                share.popoverPresentationController?.sourceRect = CGRect(x: controller.view.bounds.midX, y: controller.view.bounds.midY, width: 1, height: 1)
                share.completionWithItemsHandler = { [weak self] _, completed, _, _ in
                    try? FileManager.default.removeItem(at: folder)
                    self?.documentCall = nil; call.resolve(["saved": completed])
                }
                controller.present(share, animated: true)
            } catch { self.documentCall = nil; try? FileManager.default.removeItem(at: folder); call.reject("Cannot create the settings export.") }
        }
    }
}
