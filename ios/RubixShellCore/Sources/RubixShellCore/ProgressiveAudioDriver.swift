import Foundation
import AVFoundation
import MediaToolbox
import AudioToolbox

/// AVFoundation owns transport, adaptive buffering and decoding. No persistent audio cache is
/// populated by online playback. Only explicit downloads use NativeProxy.audio.
final class ProgressiveAudioDriver: @unchecked Sendable {
    private var player: AVPlayer?
    private var item: AVPlayerItem?
    private var endObserver: NSObjectProtocol?
    private let effects = StreamingEqualizer()
    private var audio = NativeAudioSettings()
    private var completion: (@Sendable () -> Void)?
    private var wantsPlay = false
    var duration: Double { let v = item?.duration.seconds ?? 0; return v.isFinite ? max(0,v) : 0 }
    var position: Double { let v = player?.currentTime().seconds ?? 0; return v.isFinite ? max(0,v) : 0 }
    var error: Error? {
        guard let error = item?.error else { return nil }
        if let status = item?.errorLog()?.events.last?.errorStatusCode, [401,403].contains(status) { return NativeError.expired }
        var underlying = error as NSError
        for _ in 0..<4 {
            if underlying.domain == NSURLErrorDomain { return StreamNetworkError(code:underlying.code) }
            guard let next = underlying.userInfo[NSUnderlyingErrorKey] as? NSError else { break }; underlying = next
        }
        return NativeError.unsupportedAudio
    }
    var status: String {
        if item?.status == .failed { return "error" }
        guard wantsPlay else { return "paused" }
        return player?.timeControlStatus == .playing ? "playing" : "loading"
    }
    func open(_ source: NativeStream, time: Double, audio: NativeAudioSettings,
              completion: @escaping @Sendable () -> Void) async throws {
        close(); self.audio = audio; self.completion = completion
        let asset = AVURLAsset(url: source.url, options: [AVURLAssetHTTPCookiesKey: source.cookies])
        let next = AVPlayerItem(asset: asset)
        // Hint, not a byte/memory guarantee. AVFoundation adjusts to bandwidth and media format.
        next.preferredForwardBufferDuration = 20
        next.canUseNetworkResourcesForLiveStreamingWhilePaused = false
        item = next; player = AVPlayer(playerItem: next)
        player?.automaticallyWaitsToMinimizeStalling = true
        // Streaming PCM passes through the same ten parametric EQ bands, without decoding a file.
        let tracks = try await asset.loadTracks(withMediaType: .audio)
        try Task.checkCancellation()
        guard let track = tracks.first else { throw NativeError.unsupportedAudio }
        let parameters = AVMutableAudioMixInputParameters(track: track)
        parameters.audioTapProcessor = try effects.makeTap()
        let mix = AVMutableAudioMix(); mix.inputParameters = [parameters]
        let payload = AudioMixTransfer(item:next,mix:mix)
        await MainActor.run { payload.item.audioMix = payload.mix }
        try setAudio(audio)
        endObserver = NotificationCenter.default.addObserver(forName: .AVPlayerItemDidPlayToEndTime,
            object: next, queue: nil) { [weak self] _ in self?.completion?() }
        if time > 0 { _ = await player?.seek(to: CMTime(seconds: time, preferredTimescale: 600)) }
    }
    func play(volume: Float) throws {
        #if os(iOS)
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playback, mode: .default, options: [])
        try session.setActive(true)
        #endif
        wantsPlay = true; setVolume(volume); player?.playImmediately(atRate: audio.speed)
    }
    func pause() { wantsPlay = false; player?.pause() }
    func seek(_ time: Double, completion: @escaping @Sendable () -> Void) {
        self.completion = completion
        player?.seek(to: CMTime(seconds: max(0,time), preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero)
    }
    func setAudio(_ value: NativeAudioSettings) throws {
        try value.validate(); audio = value; effects.configure(value)
        item?.audioTimePitchAlgorithm = value.preservePitch ? .spectral : .varispeed
        if wantsPlay { player?.rate = value.speed }
    }
    func setVolume(_ value: Float) { player?.volume = min(1,max(0,value)) }
    func close() {
        wantsPlay = false; player?.pause(); player?.replaceCurrentItem(with: nil)
        if let endObserver = endObserver { NotificationCenter.default.removeObserver(endObserver) }
        endObserver = nil; player = nil; item = nil; completion = nil
    }
    deinit { close() }
}
private struct AudioMixTransfer: @unchecked Sendable { let item: AVPlayerItem; let mix: AVAudioMix }
struct StreamNetworkError: LocalizedError {
    let code: Int
    var errorDescription: String? {
        switch code {
        case NSURLErrorCannotFindHost, NSURLErrorDNSLookupFailed: return "Music server DNS lookup failed. Check your Tailscale connection."
        case NSURLErrorSecureConnectionFailed, NSURLErrorServerCertificateUntrusted: return "Music server TLS verification failed. Check the HTTPS certificate and device clock."
        case NSURLErrorTimedOut: return "Music stream timed out. Reconnect and tap Play to resume."
        case NSURLErrorUserAuthenticationRequired: return "Navidrome session expired. Sign in to your music server again."
        default: return "Music stream interrupted. Check Wi-Fi, cellular and Tailscale, then tap Play to resume."
        }
    }
}

/// RBJ peaking filters operate on decoded PCM supplied by Apple's tap. No codec is implemented.
/// Tap preparation allocates state; the render callback never allocates or blocks on the UI.
private final class StreamingEqualizer: @unchecked Sendable {
    private let lock = NSLock()
    private var settings = NativeAudioSettings()
    private var sampleRate = 44100.0
    private var coefficients = Array(repeating: [Double](repeating: 0,count: 5), count: 10)
    private var memory = Array(repeating: [Double](repeating: 0,count: 160), count: 1)
    private var channels = 2
    private var floatPCM = false
    private var interleaved = false
    func configure(_ value: NativeAudioSettings) { lock.lock(); defer { lock.unlock() }; settings = value; rebuild() }
    private func rebuild() {
        for (i,f) in NativeAudioSettings.frequencies.enumerated() {
            let gain = settings.eqEnabled ? Double(settings.gains[i]) : 0
            let a = pow(10,gain / 40), w = 2 * Double.pi * min(Double(f),sampleRate * 0.49) / sampleRate
            let alpha = sin(w) / (2 * sqrt(2.0)), a0 = 1 + alpha / a
            coefficients[i] = [(1 + alpha * a)/a0, -2*cos(w)/a0, (1-alpha*a)/a0, -2*cos(w)/a0, (1-alpha/a)/a0]
        }
    }
    private func prepare(_ format: AudioStreamBasicDescription) {
        lock.lock(); defer { lock.unlock() }
        sampleRate = format.mSampleRate; channels = min(8,Int(format.mChannelsPerFrame))
        floatPCM = format.mFormatID == kAudioFormatLinearPCM && format.mFormatFlags & kAudioFormatFlagIsFloat != 0 && format.mBitsPerChannel == 32
        interleaved = format.mFormatFlags & kAudioFormatFlagIsNonInterleaved == 0
        memory = [Array(repeating: 0,count: 10 * 8 * 2)]; rebuild()
    }
    private func process(_ list: UnsafeMutablePointer<AudioBufferList>, frames: Int) {
        guard lock.try() else { return }; defer { lock.unlock() }
        guard floatPCM, settings.eqEnabled else { return }
        let buffers = UnsafeMutableAudioBufferListPointer(list), preamp = pow(10,Double(settings.preamp) / 20)
        for channel in 0..<channels {
            let buffer = interleaved ? buffers[0] : buffers[channel]
            guard let data = buffer.mData?.assumingMemoryBound(to: Float.self) else { continue }
            let stride = interleaved ? channels : 1, offset = interleaved ? channel : 0
            for frame in 0..<frames {
                var value = Double(data[frame * stride + offset]) * preamp
                for band in 0..<10 {
                    let c = coefficients[band], m = (band * 8 + channel) * 2
                    let output = c[0] * value + memory[0][m]
                    memory[0][m] = c[1] * value - c[3] * output + memory[0][m + 1]
                    memory[0][m + 1] = c[2] * value - c[4] * output; value = output
                }
                data[frame * stride + offset] = Float(max(-1,min(1,value)))
            }
        }
    }
    func makeTap() throws -> MTAudioProcessingTap {
        var callbacks = MTAudioProcessingTapCallbacks(version: kMTAudioProcessingTapCallbacksVersion_0,
            clientInfo: Unmanaged.passRetained(self).toOpaque(),
            init: { _, info, storage in storage.pointee = info },
            finalize: { tap in Unmanaged<StreamingEqualizer>.fromOpaque(MTAudioProcessingTapGetStorage(tap)).release() },
            prepare: { tap, _, format in
                Unmanaged<StreamingEqualizer>.fromOpaque(MTAudioProcessingTapGetStorage(tap)).takeUnretainedValue().prepare(format.pointee)
            }, unprepare: { _ in },
            process: { tap, count, _, list, output, flags in
                let result = MTAudioProcessingTapGetSourceAudio(tap,count,list,flags,nil,output)
                guard result == noErr else { output.pointee = 0; return }
                Unmanaged<StreamingEqualizer>.fromOpaque(MTAudioProcessingTapGetStorage(tap)).takeUnretainedValue().process(list, frames: Int(output.pointee))
            })
        #if compiler(>=6.2)
        // Apple SDK 26 imports this CF Create out-parameter as an ARC-managed object.
        var result: MTAudioProcessingTap?
        let status = MTAudioProcessingTapCreate(kCFAllocatorDefault, &callbacks, kMTAudioProcessingTapCreationFlag_PostEffects, &result)
        guard status == noErr, let result = result else {
            Unmanaged.passUnretained(self).release(); throw NativeError.audioUnavailable
        }
        return result
        #else
        var result: Unmanaged<MTAudioProcessingTap>?
        let status = MTAudioProcessingTapCreate(kCFAllocatorDefault, &callbacks, kMTAudioProcessingTapCreationFlag_PostEffects, &result)
        guard status == noErr, let result = result else {
            Unmanaged.passUnretained(self).release(); throw NativeError.audioUnavailable
        }
        return result.takeRetainedValue()
        #endif
    }
}
