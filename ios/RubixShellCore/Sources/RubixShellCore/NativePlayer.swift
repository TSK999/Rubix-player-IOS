import Foundation

public actor NativePlayer {
    private let proxy: any NativeAudioSource
    private let cache: NativeCache
    private let persistence: URL
    private let listening: NativeListening
    private let makeDriver: @Sendable () -> NativeAudioDriver
    private var driver: NativeAudioDriver?
    private var audio = NativeAudioSettings()
    private var systemListener: (@Sendable (NativePlaybackState) -> Void)?
    private var prefetchTask: Task<Void,Never>?
    private var prefetchKey: String?
    private var interrupted = false
    private var resumeAfterInterruption = false
    private var state = NativePlaybackState()
    private var account: String?
    private var originalOrder: [String] = []
    private var sourceTask: Task<Void,Never>?
    private var tickTask: Task<Void,Never>?
    private var token = UUID(), activation = UUID()
    private var listener: (@Sendable (NativePlaybackState) -> Void)?
    private var positionListener: (@Sendable (NativePlaybackPosition) -> Void)?
    private var visible = true
    private var lastListenTick = Date()
    private var lastListenPosition = 0.0
    private var streamRetries = 0
    private var sequence: Int64 = 0
    private var lastSave = Date.distantPast, lastProgress = Date.distantPast
    private var configuredQuality = "original"
    private var preferenceRevision: UInt64 = 0
    public init(proxy: any NativeAudioSource, cache: NativeCache, persistence: URL, makeDriver: @escaping @Sendable () -> NativeAudioDriver = { NativeAudioDriver() }) {
        self.proxy = proxy; self.cache = cache; self.persistence = persistence; self.listening = NativeListening(root: persistence.deletingLastPathComponent().appendingPathComponent("listening")); self.makeDriver = makeDriver
    }
    public func configureListening(user: String?, server: String?, device: String?) throws {
        try listening.checkpoint(state,force:true)
        try listening.configure(user:user,server:server,device:device,state:state)
    }
    public func listeningEvents(user: String) throws -> [PlayerListenEvent] { try listening.checkpoint(state); return try listening.events(user:user) }
    public func restoreListening(_ event: PlayerListenEvent) throws { try listening.restore(event) }
    public func acknowledgeListening(user: String, ids: [String]) throws { try listening.acknowledge(user:user,ids:ids) }
    public func setSystemListener(_ value: (@Sendable (NativePlaybackState) -> Void)?) { systemListener = value; publish() }
    public func equalizerResponse() -> NativeEQResponse? { driver?.response() }
    public func interruptionBegan() { let wasPlaying = state.status == "playing"; pause(); interrupted = true; resumeAfterInterruption = wasPlaying }
    public func interruptionEnded(shouldResume: Bool) throws {
        let resume = interrupted && resumeAfterInterruption && shouldResume
        interrupted = false; resumeAfterInterruption = false
        if resume { try play() }
    }
    public func reportControlError() { state.error = "The playback command failed. Reopen Rubix Player and try again."; publish() }
    public func cancelPendingTransfer() {
        guard state.status == "loading" else { return }; pause()
        state.status = "error"; state.error = "The stream was interrupted. Reconnect and tap Play to resume."; publish(); persist()
    }
    public func setListener(_ value: (@Sendable (NativePlaybackState) -> Void)?) { listener = value }
    public func setPositionListener(_ value: (@Sendable (NativePlaybackPosition) -> Void)?) { positionListener = value }
    public func activateAccount() async {
        let stamp = UUID(); activation = stamp; let next = try? await proxy.account()
        guard activation == stamp, next != account else { return }
        resetState(); await cache.pin(nil); guard activation == stamp else { return }; account = next
        guard let account = account else { return }; let url = persistence.appendingPathComponent(account + ".json")
        if let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize, size <= 2 * 1024 * 1024,
           let data = try? Data(contentsOf: url), var restored = try? JSONDecoder().decode(NativePlaybackState.self, from: data),
           restored.queue.count <= 2000, restored.queue.indices.contains(restored.index), Set(restored.queue.map(\.key)).count == restored.queue.count,
           restored.queue.allSatisfy({ UUID(uuidString: $0.key) != nil && (try? $0.track.validate()) != nil }),
           (0...1).contains(restored.volume), restored.time.isFinite, restored.time >= 0, restored.duration.isFinite, restored.duration >= 0,
           ["off","all","one"].contains(restored.repeat), (try? NativeRequestPolicy.validateQuality(restored.quality)) != nil {
            restored.playbackSessionId = restored.playbackSessionId?.lowercased()
            restored.status = "paused"; restored.error = nil; restored.downloadBytes = 0; restored.downloadTotal = nil; restored.delivered = nil
            state = restored; state.audio = audio; originalOrder = restored.queue.map(\.key)
        }; publish()
    }
    public func snapshot() -> NativePlaybackState { updateTime(); sequence += 1; state.sequence = sequence; return state }
    public func adoptPlaybackSession(_ id: String, inherited: Double = 0, scrobble: String = "pending") throws {
        guard UUID(uuidString: id) != nil else { throw NativeError.invalidRequest }
        guard inherited.isFinite, inherited >= 0, inherited <= 604800, ["pending","submitted","uncertain","ineligible"].contains(scrobble) else { throw NativeError.invalidRequest }
        state.playbackSessionId = id.lowercased(); state.inheritedListeningSeconds = inherited; state.inheritedScrobbleStatus = scrobble; publish(); persist()
    }
    public func setVisible(_ value: Bool) { visible = value; if value { startTicks(); publish() } }
    public func recoverOutputConfiguration() throws {
        guard state.status == "playing", !interrupted, let current = driver,
              !current.outputRunning else { return }
        updateTime(); token = UUID(); current.close(); current.deactivateSession(); driver = nil
        state.delivered = nil; state.status = "paused"; try play()
    }
    public func invalidateAudioOutput() { pause(); driver?.close(); driver = nil; state.delivered = nil; publish(); persist() }
    public func reset() async { activation = UUID(); resetState(); await cache.pin(nil) }
    private func resetState() {
        try? listening.checkpoint(state,force:true)
        resumeAfterInterruption = false
        prefetchTask?.cancel(); prefetchTask = nil; prefetchKey = nil
        token = UUID(); sourceTask?.cancel(); sourceTask = nil; tickTask?.cancel(); tickTask = nil; driver?.close(); driver?.deactivateSession()
        state = NativePlaybackState(); state.audio = audio; account = nil; originalOrder = []; publish()
    }
    public func loadQueue(_ tracks: [NativeTrack], index: Int, quality: String, autoplay: Bool = true) async throws {
        guard !tracks.isEmpty, tracks.count <= 2000, tracks.indices.contains(index) else { throw NativeError.invalidRequest }
        for track in tracks { try track.validate() }; try NativeRequestPolicy.validateQuality(quality); guard account != nil else { throw NativeError.signedOut }
        state.queue = tracks.map { NativeQueueEntry(track: $0) }; state.index = index; configuredQuality = quality; state.quality = quality
        originalOrder = state.queue.map(\.key); if state.shuffle { shuffleTail() }; try await select(index, autoplay: autoplay)
    }
    public func select(_ index: Int, autoplay: Bool = true) async throws {
        guard state.queue.indices.contains(index), account != nil else { throw NativeError.invalidRequest }
        try listening.checkpoint(state,force:true)
        token = UUID(); let stamp = token; sourceTask?.cancel(); driver?.close()
        streamRetries = 0; state.playbackSessionId = UUID().uuidString.lowercased(); state.listenedSeconds = 0; state.inheritedListeningSeconds = nil; state.inheritedScrobbleStatus = nil; lastListenTick = Date()
        state.index = index; state.time = 0; state.duration = state.current?.track.duration ?? 0; state.error = nil; state.delivered = nil
        state.downloadBytes = 0; state.downloadTotal = nil; state.fromCache = false; resumeAfterInterruption = false; state.status = autoplay && !interrupted ? "loading" : "paused"; publish(); persist()
        await cache.pin(nil); if autoplay && !interrupted && stamp == token { startSource() }
    }
    private func startSource() {
        guard let entry = state.current else { return }
        if state.playbackSessionId == nil { state.playbackSessionId = UUID().uuidString.lowercased(); state.listenedSeconds = 0 }
        state.quality = configuredQuality
        token = UUID(); let stamp = token, quality = state.quality; state.status = "loading"; state.error = nil; publish(); startTicks(); sourceTask?.cancel()
        let pending = prefetchKey == entry.track.id + ":" + quality ? prefetchTask : nil
        sourceTask = Task { [weak self, proxy] in
            do {
                if let stream = try await proxy.stream(track: entry.track, quality: quality) {
                    try Task.checkCancellation(); await self?.streamReady(stamp, source: stream); return
                }
                if let pending = pending { await pending.value; try Task.checkCancellation() }
                let (url,cached) = try await proxy.audio(track: entry.track, quality: quality) { [weak self] bytes,total in Task { await self?.downloadProgress(stamp, bytes: bytes, total: total) } }
                try Task.checkCancellation(); await self?.sourceReady(stamp, url: url, cached: cached)
            } catch { await self?.sourceFailed(stamp, error: error) }
        }
    }
    private func streamReady(_ stamp: UUID, source: NativeStream) async {
        guard stamp == token, state.status == "loading" else { return }
        let next = makeDriver(); driver = next
        do {
            try next.setAudio(audio)
            if source.url.isFileURL {
                try next.open(source.url, time: state.time) { [weak self] in Task { await self?.completed(stamp) } }
            } else {
                try await next.openStream(source, time: state.time) { [weak self] in Task { await self?.completed(stamp) } }
            }
            guard stamp == token, !Task.isCancelled else { next.close(); return }
            state.duration = next.duration > 0 ? next.duration : state.duration
            state.delivered = next.facts; state.fromCache = source.url.isFileURL
            try next.play(volume: state.volume); state.status = "playing"; state.error = nil
            if let track = state.current?.track { state.recent = [track] + Array(state.recent.filter { $0.id != track.id }.prefix(99)) }
            publish(); persist(); startTicks()
        } catch { next.close(); sourceFailed(stamp, error: error) }
    }
    private func downloadProgress(_ stamp: UUID, bytes: Int64, total: Int64?) {
        guard stamp == token, state.status == "loading" else { return }; state.downloadBytes = bytes; state.downloadTotal = total
        if Date().timeIntervalSince(lastProgress) >= 0.25 { lastProgress = Date(); publish(full: false) }
    }
    private func sourceReady(_ stamp: UUID, url: URL, cached: Bool) async {
        guard stamp == token, state.status == "loading" else { return }
        do {
            await cache.pin(url); guard stamp == token else { return }; if driver == nil { driver = makeDriver() }
            try driver!.setAudio(audio)
            try driver!.open(url, time: state.time) { [weak self] in Task { await self?.completed(stamp) } }
            state.duration = driver!.duration; state.delivered = driver!.facts; try driver!.play(volume: state.volume)
            state.status = "playing"; state.fromCache = cached; state.error = nil
            if let track = state.current?.track { state.recent = [track] + Array(state.recent.filter { $0.id != track.id }.prefix(99)) }
            publish(); persist(); startTicks(); prepareNext()
        } catch {
            guard stamp == token else { return }; driver?.close(); driver?.deactivateSession(); state.delivered = nil
            sourceFailed(stamp, error: error as? NativeError ?? NativeError.audioUnavailable)
            if error as? NativeError == .unsupportedAudio { try? await cache.remove(url) }
        }
    }
    private func sourceFailed(_ stamp: UUID, error: Error) {
        guard stamp == token, !(error is CancellationError) else { return }
        state.status = "error"; state.error = (error as? NativeError ?? .unreachable).localizedDescription
        tickTask?.cancel(); tickTask = nil; publish(); persist()
    }
    public func play() throws {
        guard !interrupted else { throw NativeError.audioUnavailable }; guard state.current != nil, !["playing","loading"].contains(state.status) else { return }
        if let driver = driver, driver.hasSource {
            if state.time >= state.duration - 0.02 { try scheduleSeek(0) }; try driver.play(volume: state.volume); state.status = "playing"; publish(); startTicks(); prepareNext()
        } else { if state.duration > 0, state.time >= state.duration - 0.02 { state.time = 0 }; startSource() }
    }
    public func pause() {
        resumeAfterInterruption = false; prefetchTask?.cancel(); prefetchTask = nil; prefetchKey = nil
        updateTime(); token = UUID(); sourceTask?.cancel(); sourceTask = nil; driver?.pause()
        if driver?.hasSource == true { try? scheduleSeek(state.time) }
        state.status = state.current == nil ? "idle" : "paused"; driver?.deactivateSession(); tickTask?.cancel(); tickTask = nil; publish(); persist()
    }
    public func stop() async { await halt(atEnd: false) }
    private func halt(atEnd: Bool) async {
        resumeAfterInterruption = false
        prefetchTask?.cancel(); prefetchTask = nil; prefetchKey = nil
        token = UUID(); sourceTask?.cancel(); sourceTask = nil; driver?.close(); driver?.deactivateSession()
        state.status = state.current == nil ? "idle" : "stopped"; state.time = atEnd ? state.duration : 0; state.delivered = nil
        tickTask?.cancel(); tickTask = nil; publish(); persist(); await cache.pin(nil)
    }
    public func seek(_ time: Double) throws {
        guard time.isFinite, state.current != nil else { throw NativeError.invalidRequest }
        let value = max(0,min(time,state.duration > 0 ? state.duration : time))
        if driver?.hasSource != true { state.time = value; publish(); persist(); return }
        let resume = state.status == "playing"; try scheduleSeek(value); if resume { try driver?.play(volume: state.volume) }; state.time = value; publish(); persist()
    }
    private func scheduleSeek(_ time: Double) throws { lastListenTick = Date(); lastListenPosition = time; token = UUID(); let stamp = token; try driver?.seek(time) { [weak self] in Task { await self?.completed(stamp) } } }
    private func completed(_ stamp: UUID) async {
        guard stamp == token, state.status == "playing" else { return }
        state.time = state.duration; state.status = "stopped"; try? listening.checkpoint(state,force:true)
        if state.repeat == "one" { try? await select(state.index) }
        else if state.index + 1 < state.queue.count { try? await select(state.index + 1) }
        else if state.repeat == "all" { try? await select(0) } else { await halt(atEnd: true) }
    }
    public func next() async throws { if state.index + 1 < state.queue.count { try await select(state.index + 1) } else if state.repeat == "all" { try await select(0) } else { await stop() } }
    public func previous() async throws { updateTime(); if state.time > 3 { try seek(0) } else if state.index > 0 { try await select(state.index - 1) } else { try seek(0) } }
    public func setVolume(_ value: Float) throws { guard value.isFinite, (0...1).contains(value) else { throw NativeError.invalidRequest }; state.volume = value; driver?.setVolume(value); publish() }
    public func applyPreferences(volume: Float, quality: String, audio: NativeAudioSettings = NativeAudioSettings(), revision: UInt64) throws {
        guard revision >= preferenceRevision else { return }; try audio.validate()
        try driver?.setAudio(audio); self.audio = audio; state.audio = audio
        try setQuality(quality); try setVolume(volume); preferenceRevision = revision
    }
    public func setQuality(_ quality: String) throws { try NativeRequestPolicy.validateQuality(quality); configuredQuality = quality; prepareNext() }
    public func setRepeat(_ value: String) throws { guard ["off","all","one"].contains(value) else { throw NativeError.invalidRequest }; state.repeat = value; publish(); persist(); prepareNext() }
    public func setShuffle(_ value: Bool) {
        if state.shuffle == value { return }; state.shuffle = value; let key = state.current?.key
        if value { originalOrder = state.queue.map(\.key); shuffleTail() }
        else { let positions = Dictionary(uniqueKeysWithValues: originalOrder.enumerated().map { ($0.element,$0.offset) }); state.queue.sort { (positions[$0.key] ?? Int.max) < (positions[$1.key] ?? Int.max) }; state.index = state.queue.firstIndex { $0.key == key } ?? -1 }
        publish(); persist(); prepareNext()
    }
    private func shuffleTail() { guard state.index + 1 < state.queue.count else { return }; state.queue.replaceSubrange((state.index + 1)..<state.queue.count, with: state.queue[(state.index + 1)...].shuffled()) }
    public func enqueue(_ tracks: [NativeTrack], next: Bool) throws {
        guard state.queue.count + tracks.count <= 2000, account != nil else { throw NativeError.invalidRequest }; for track in tracks { try track.validate() }
        let entries = tracks.map { NativeQueueEntry(track: $0) }, point = next ? max(0,state.index + 1) : state.queue.count
        state.queue.insert(contentsOf: entries, at: point); originalOrder.append(contentsOf: entries.map(\.key))
        if state.index < 0, !state.queue.isEmpty { state.index = 0; state.duration = state.current?.track.duration ?? 0; state.status = "paused" }; publish(); persist(); prepareNext()
    }
    public func remove(_ key: String) async throws {
        guard let position = state.queue.firstIndex(where: { $0.key == key }) else { return }
        let current = position == state.index, resume = ["playing","loading"].contains(state.status); state.queue.remove(at: position); originalOrder.removeAll { $0 == key }
        if state.queue.isEmpty { state.index = -1; state.status = "idle"; await stop() }
        else if current { try await select(min(position,state.queue.count - 1), autoplay: resume) }
        else if position < state.index { state.index -= 1 }; publish(); persist()
    }
    public func move(_ key: String, direction: Int) throws {
        guard [-1,1].contains(direction), let index = state.queue.firstIndex(where: { $0.key == key }), state.queue.indices.contains(index + direction) else { throw NativeError.invalidRequest }
        let current = state.current?.key; state.queue.swapAt(index,index + direction); state.index = state.queue.firstIndex { $0.key == current } ?? -1; originalOrder = state.queue.map(\.key); publish(); persist(); prepareNext()
    }
    public func clear(upcomingOnly: Bool, exceptCurrent: Bool = false) async {
        if exceptCurrent, let current = state.current { state.queue = [current]; state.index = 0 }
        else if upcomingOnly { state.queue = Array(state.queue.prefix(max(0,state.index + 1))) }
        else { state.queue = []; state.index = -1; originalOrder = []; await stop(); return }; originalOrder = state.queue.map(\.key); publish(); persist(); prepareNext()
    }
    private func prepareNext() {
        prefetchTask?.cancel(); prefetchTask = nil; prefetchKey = nil
    }
    private func updateTime() {
        if ["playing", "loading"].contains(state.status), let driver = driver, driver.hasSource {
            state.time = driver.position()
            if let status = driver.streamStatus { state.status = status }
            if let error = driver.streamError {
                state.status = "error"; state.error = error.localizedDescription
                if error is StreamNetworkError, streamRetries < 3 {
                    streamRetries += 1; let delay = UInt64(pow(2.0,Double(streamRetries - 1)) * 1_000_000_000)
                    let stamp = token; driver.close(); state.status = "loading"; state.error = "Music stream interrupted. Reconnecting…"
                    sourceTask = Task { [weak self] in
                        do { try await Task.sleep(nanoseconds:delay); try Task.checkCancellation(); await self?.retryStream(stamp) } catch { }
                    }
                }
            }
            if driver.duration > 0 { state.duration = driver.duration }
        }
    }
    private func retryStream(_ stamp: UUID) { guard token == stamp, state.status == "loading" else { return }; startSource() }
    private func publish(full: Bool = true) { updateTime(); sequence += 1; state.sequence = sequence; if full { systemListener?(state) }; guard visible else { return }; if full { listener?(state) } else { positionListener?(NativePlaybackPosition(state)) } }
    private func startTicks() {
        guard tickTask == nil, ["loading","playing"].contains(state.status) else { return }
        lastListenTick = Date(); lastListenPosition = state.time
        tickTask = Task { [weak self] in while !Task.isCancelled { try? await Task.sleep(nanoseconds: 500_000_000); guard !Task.isCancelled else { return }; await self?.tick() } }
    }
    private func tick() {
        let now = Date(), elapsed = min(2,max(0,now.timeIntervalSince(lastListenTick))); lastListenTick = now
        let position = driver?.position() ?? state.time, progress = position - lastListenPosition
        lastListenPosition = position
        if state.status == "playing", (driver?.streamStatus == nil || driver?.streamStatus == "playing"),
           progress > 0, progress <= elapsed * Double(audio.speed) + 0.75 {
            state.listenedSeconds = (state.listenedSeconds ?? 0) + min(elapsed,progress / Double(audio.speed))
        }
        try? listening.checkpoint(state)
        updateTime(); publish(full: false); if Date().timeIntervalSince(lastSave) >= 10 { persist() } }
    private func persist() {
        do { try listening.checkpoint(state,force:true) } catch { state.error = "Listening history could not be saved. Check device storage." }
        guard let account = account else { return }
        do { let data = try JSONEncoder().encode(state); guard data.count <= 2 * 1024 * 1024 else { throw NativeError.storage }; try writeProtected(data, to: persistence.appendingPathComponent(account + ".json")); lastSave = Date() }
        catch { state.error = "The playback session could not be saved. Check available storage."; publish() }
    }
    #if DEBUG
    func renderSamplesForTesting(_ frames: Int) throws -> [Float] { guard let driver = driver else { throw NativeError.unsupportedAudio }; return try driver.renderSamplesForTesting(frames) }
    func stopOutputForTesting() { updateTime(); driver?.engine.stop() }
    func sourceCountForTesting() -> Int { driver?.sourceCount ?? 0 }
    #endif
}
