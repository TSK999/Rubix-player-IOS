#if os(iOS)
import Foundation
import UIKit
import MediaPlayer
import AVFAudio

/// Application-lifetime system integration. No WebView, JS timer or second audio source.
@MainActor public final class NativeSystemMedia {
    private let player: NativePlayer
    private let proxy: NativeProxy
    private var state = NativePlaybackState()
    private var targets: [(MPRemoteCommand,Any)] = []
    private var observers: [NSObjectProtocol] = []
    private var artworkKey: String?
    private var artwork: MPMediaItemArtwork?
    private var routeTask: Task<Void,Never>?
    private var artworkTask: Task<Void,Never>?
    private var transfer: UIBackgroundTaskIdentifier = .invalid
    public init(player: NativePlayer, proxy: NativeProxy) { self.player = player; self.proxy = proxy }
    public func start() {
        guard targets.isEmpty else { return }
        UIApplication.shared.beginReceivingRemoteControlEvents()
        Task { await player.setSystemListener { [weak self] state in Task { @MainActor in self?.update(state) } } }
        let center = MPRemoteCommandCenter.shared()
        bind(center.playCommand) { p,_ in try await p.play() }
        bind(center.pauseCommand) { p,_ in await p.pause() }
        bind(center.togglePlayPauseCommand) { p,_ in
            let status = await p.snapshot().status
            if ["playing","loading"].contains(status) { await p.pause() } else { try await p.play() }
        }
        bind(center.stopCommand) { p,_ in await p.stop() }
        bind(center.nextTrackCommand) { p,_ in try await p.next() }
        bind(center.previousTrackCommand) { p,_ in try await p.previous() }
        bind(center.changePlaybackPositionCommand) { p,event in
            guard let event = event as? MPChangePlaybackPositionCommandEvent, event.positionTime.isFinite else { throw NativeError.invalidRequest }
            try await p.seek(event.positionTime)
        }
        center.changePlaybackRateCommand.isEnabled = false
        for (name,action) in [
            (AVAudioSession.interruptionNotification,0),
            (AVAudioSession.routeChangeNotification,1),
            (AVAudioSession.mediaServicesWereResetNotification,2),
            (UIApplication.didEnterBackgroundNotification,3),
            (UIApplication.didBecomeActiveNotification,4),
            (Notification.Name.AVAudioEngineConfigurationChange,5)
        ] {
            observers.append(NotificationCenter.default.addObserver(forName:name,object:nil,queue:.main) { [weak self] note in
                Task { @MainActor in self?.notification(note, action:action) }
            })
        }
    }
    private func bind(_ command: MPRemoteCommand, action: @escaping @Sendable (NativePlayer,MPRemoteCommandEvent) async throws -> Void) {
        let token = command.addTarget { [weak self] event in
            // MediaPlayer invokes command targets on its command queue. UIKit and
            // player work are dispatched explicitly rather than blocking that queue.
            Task { @MainActor in
                guard let self = self else { return }
                do { try await action(self.player,event) } catch { await self.player.reportControlError() }
            }
            return .success
        }
        targets.append((command,token))
    }
    private func notification(_ note: Notification, action: Int) {
        switch action {
        case 0:
            let type = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
            if type == AVAudioSession.InterruptionType.began.rawValue { routeTask?.cancel(); Task { await player.interruptionBegan() } }
            else if type == AVAudioSession.InterruptionType.ended.rawValue {
                let options = AVAudioSession.InterruptionOptions(rawValue: note.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0)
                Task { do { try await player.interruptionEnded(shouldResume: options.contains(.shouldResume)) } catch { await player.reportControlError() } }
            }
        case 1:
            if (note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt) == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue { routeTask?.cancel(); Task { await player.pause() } }
        case 2: Task { await player.invalidateAudioOutput() }
        case 3: backgroundTransfer()
        case 5:
            routeTask?.cancel()
            routeTask = Task { [weak self] in
                try? await Task.sleep(nanoseconds:200_000_000)
                guard !Task.isCancelled, let self = self else { return }
                do { try await self.player.recoverOutputConfiguration() } catch { await self.player.reportControlError() }
            }
        default: endTransfer()
        }
    }
    private func update(_ value: NativePlaybackState) {
        guard value.sequence >= state.sequence else { return }; state = value
        let center = MPRemoteCommandCenter.shared(), hasTrack = value.current != nil
        for command in [center.playCommand,center.pauseCommand,center.togglePlayPauseCommand,center.stopCommand] { command.isEnabled = hasTrack }
        center.nextTrackCommand.isEnabled = hasTrack && (value.index + 1 < value.queue.count || value.repeat == "all")
        center.previousTrackCommand.isEnabled = hasTrack
        center.changePlaybackPositionCommand.isEnabled = hasTrack && value.duration > 0
        if value.status == "loading" { backgroundTransfer() } else { endTransfer() }
        let key = value.current?.track.coverArt
        if key != artworkKey {
            artworkTask?.cancel(); artworkKey = key; artwork = nil
            if let key = key {
                artworkTask = Task { [weak self,proxy] in
                    guard let url = try? await proxy.artwork(id:key,size:512), !Task.isCancelled,
                          let image = UIImage(contentsOfFile:url.path), let self = self, self.artworkKey == key else { return }
                    self.artwork = MPMediaItemArtwork(boundsSize:image.size) { _ in image }; self.writeInfo()
                }
            }
        }
        writeInfo()
    }
    private func writeInfo() {
        guard let track = state.current?.track else { MPNowPlayingInfoCenter.default().nowPlayingInfo = nil; return }
        var info: [String:Any] = [MPMediaItemPropertyTitle:track.title,
            MPMediaItemPropertyPlaybackDuration:state.duration,
            MPNowPlayingInfoPropertyElapsedPlaybackTime:state.time,
            MPNowPlayingInfoPropertyPlaybackRate:state.status == "playing" ? (state.audio?.speed ?? 1) : 0,
            MPNowPlayingInfoPropertyDefaultPlaybackRate:1,
            MPNowPlayingInfoPropertyMediaType:MPNowPlayingInfoMediaType.audio.rawValue,
            MPNowPlayingInfoPropertyIsLiveStream:false]
        if let artist = track.artist { info[MPMediaItemPropertyArtist] = artist }
        if let album = track.album { info[MPMediaItemPropertyAlbumTitle] = album }
        if let artwork = artwork { info[MPMediaItemPropertyArtwork] = artwork }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
    }
    private func backgroundTransfer() {
        guard UIApplication.shared.applicationState == .background, state.status == "loading", transfer == .invalid else { return }
        transfer = UIApplication.shared.beginBackgroundTask(withName:"Rubix track transfer") { [weak self] in
            Task { @MainActor in guard let self = self else { return }; await self.player.cancelPendingTransfer(); self.endTransfer() }
        }
        if transfer == .invalid { Task { await player.cancelPendingTransfer() } }
    }
    private func endTransfer() {
        guard transfer != .invalid else { return }; UIApplication.shared.endBackgroundTask(transfer); transfer = .invalid
    }
    public func stop() {
        routeTask?.cancel(); artworkTask?.cancel(); targets.forEach { $0.0.removeTarget($0.1) }; targets = []
        observers.forEach { NotificationCenter.default.removeObserver($0) }; observers = []; endTransfer()
        Task { await player.setSystemListener(nil) }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        UIApplication.shared.endReceivingRemoteControlEvents()
    }
}
#endif
