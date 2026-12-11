import Foundation
import AVFAudio
import AudioToolbox

public struct NativeAudioFacts: Codable, Sendable { public let codec: String; public let sampleRate: Double; public let channels: UInt32; public let bitDepth: UInt32?; public let duration: Double }
/// Access is confined to NativePlayer. Reuse this single node across tracks/seeks.
public final class NativeAudioDriver: @unchecked Sendable {
    public let engine = AVAudioEngine()
    public let node = AVAudioPlayerNode()
    public let varispeed = AVAudioUnitVarispeed()
    public let timePitch = AVAudioUnitTimePitch()
    public let equalizer = AVAudioUnitEQ(numberOfBands: 10)
    private var streaming: ProgressiveAudioDriver?
    public var hasSource: Bool { file != nil || streaming != nil }
    public var streamStatus: String? { streaming?.status }
    public var streamError: Error? { streaming?.error }
    public var outputRunning: Bool { streaming != nil ? streaming!.status != "error" : engine.isRunning && node.isPlaying }
    public func openStream(_ source: NativeStream, time: Double, completion: @escaping @Sendable () -> Void) async throws {
        close(); let next = ProgressiveAudioDriver(); streaming = next
        try await next.open(source, time: time, audio: audio, completion: completion)
    }
    private var audio = NativeAudioSettings()
    private var file: AVAudioFile?
    private var baseFrame: AVAudioFramePosition = 0
    private var frozen = 0.0
    private var playing = false
    private let offline: Bool
    public init(offline: Bool = false) { self.offline = offline
        ([node, varispeed, timePitch, equalizer] as [AVAudioNode]).forEach { engine.attach($0) }
        for (band, frequency) in zip(equalizer.bands, NativeAudioSettings.frequencies) {
            band.filterType = .parametric; band.frequency = frequency; band.bandwidth = 1; band.bypass = false
        } }
    public var sourceCount: Int { engine.attachedNodes.filter { $0 is AVAudioPlayerNode }.count }
    public var duration: Double { if let streaming = streaming { return streaming.duration }; guard let file = file else { return 0 }; return Double(file.length) / file.processingFormat.sampleRate }
    public var facts: NativeAudioFacts? {
        guard let file = file else { return nil }; let stream = file.fileFormat.streamDescription.pointee, id = stream.mFormatID
        let codec: String
        switch id { case kAudioFormatMPEGLayer3: codec = "MP3"; case kAudioFormatFLAC: codec = "FLAC"; case kAudioFormatMPEG4AAC: codec = "AAC"; case kAudioFormatAppleLossless: codec = "ALAC"; case kAudioFormatLinearPCM: codec = "PCM"; default: codec = "Format \(id)" }
        return NativeAudioFacts(codec: codec, sampleRate: stream.mSampleRate, channels: stream.mChannelsPerFrame, bitDepth: id == kAudioFormatLinearPCM && stream.mBitsPerChannel > 0 ? stream.mBitsPerChannel : nil, duration: duration)
    }
    public func open(_ url: URL, time: Double, completion: @escaping @Sendable () -> Void) throws {
        close()
        do {
            let file = try AVAudioFile(forReading: url)
            guard file.length > 0, file.length <= Int64(UInt32.max), file.processingFormat.sampleRate.isFinite, file.processingFormat.sampleRate > 0, (1...8).contains(file.processingFormat.channelCount) else { throw NativeError.unsupportedAudio }
            self.file = file
            for unit in [node, varispeed, timePitch, equalizer] as [AVAudioNode] { engine.disconnectNodeOutput(unit) }
            engine.connect(node, to: varispeed, format: file.processingFormat)
            engine.connect(varispeed, to: timePitch, format: file.processingFormat)
            engine.connect(timePitch, to: equalizer, format: file.processingFormat)
            engine.connect(equalizer, to: engine.mainMixerNode, format: file.processingFormat)
            applyAudio()
            if offline { engine.disableManualRenderingMode(); try engine.enableManualRenderingMode(.offline, format: file.processingFormat, maximumFrameCount: 4096) }
            try seek(time, completion: completion)
        } catch { close(); throw NativeError.unsupportedAudio }
    }
    public func play(volume: Float) throws {
        if let streaming = streaming { try streaming.play(volume: volume); return }
        guard file != nil else { throw NativeError.unsupportedAudio }
        #if os(iOS)
        if !offline { let s = AVAudioSession.sharedInstance(); try s.setCategory(.playback, mode: .default, options: []); try s.setActive(true) }
        #endif
        engine.mainMixerNode.outputVolume = min(1,max(0,volume)); if !engine.isRunning { engine.prepare(); try engine.start() }; node.play(); playing = true
    }
    public func position() -> Double {
        if let streaming = streaming { return streaming.position }
        guard let file = file else { return frozen }
        // AVAudioPlayerNode may expose an invalid render timestamp during the
        // completion/stop boundary. Passing it to playerTime raises an Obj-C
        // exception rather than returning nil; keep the last valid source time.
        if playing, let render = node.lastRenderTime,
           render.isSampleTimeValid || render.isHostTimeValid,
           let timeline = node.playerTime(forNodeTime: render), timeline.isSampleTimeValid, timeline.sampleRate > 0 {
            frozen = min(duration,max(0,Double(baseFrame) / file.processingFormat.sampleRate + Double(timeline.sampleTime) / timeline.sampleRate))
        }; return frozen
    }
    public func pause() { streaming?.pause(); frozen = position(); node.pause(); engine.pause(); playing = false }
    public func seek(_ time: Double, completion: @escaping @Sendable () -> Void) throws {
        if let streaming = streaming { streaming.seek(time, completion: completion); return }
        guard let file = file, time.isFinite else { throw NativeError.invalidRequest }; node.stop(); engine.reset(); playing = false
        baseFrame = min(file.length - 1,max(0,Int64(max(0,min(time,duration)) * file.processingFormat.sampleRate))); frozen = Double(baseFrame) / file.processingFormat.sampleRate
        // Completion must enqueue actor work; stopping inside this callback can deadlock.
        // dataPlayedBack includes hardware latency and is only applicable to
        // device output. Offline rendering must finish on actual rendered data.
        let callback: AVAudioPlayerNodeCompletionCallbackType = offline ? .dataRendered : .dataPlayedBack
        node.scheduleSegment(file, startingFrame: baseFrame, frameCount: AVAudioFrameCount(file.length - baseFrame), at: nil, completionCallbackType: callback) { _ in completion() }
    }
    public func setAudio(_ value: NativeAudioSettings) throws {
        try value.validate(); try streaming?.setAudio(value); audio = value; applyAudio()
    }
    private func applyAudio() {
        varispeed.rate = audio.preservePitch ? 1 : audio.speed
        timePitch.rate = audio.preservePitch ? audio.speed : 1
        timePitch.pitch = 0
        equalizer.bypass = !audio.eqEnabled
        equalizer.globalGain = audio.eqEnabled ? audio.preamp : 0
        for (band,gain) in zip(equalizer.bands,audio.gains) { band.gain = gain }
    }
    public func response() -> NativeEQResponse? {
        guard file != nil else { return nil }
        let upper = min(20000, (file?.processingFormat.sampleRate ?? 44100) * 0.49)
        let frequencies = (0..<128).map { 20 * pow(upper / 20, Double($0) / 127) }
        if !audio.eqEnabled { return NativeEQResponse(frequencies: frequencies, db: Array(repeating: 0, count: 128)) }
        var bins = frequencies.map { AudioUnitFrequencyResponseBin(mFrequency: $0, mMagnitude: 0) }
        var size = UInt32(MemoryLayout<AudioUnitFrequencyResponseBin>.stride * bins.count)
        let result = bins.withUnsafeMutableBytes { bytes in
            AudioUnitGetProperty(equalizer.audioUnit, kAudioUnitProperty_FrequencyResponse, kAudioUnitScope_Global, 0, bytes.baseAddress!, &size)
        }
        guard result == noErr, bins.allSatisfy({ $0.mMagnitude.isFinite && $0.mMagnitude > 0 }) else { return nil }
        return NativeEQResponse(frequencies: frequencies, db: bins.map { 20 * log10($0.mMagnitude) })
    }
    public func setVolume(_ volume: Float) { streaming?.setVolume(volume); engine.mainMixerNode.outputVolume = min(1,max(0,volume)) }
    public func close() { streaming?.close(); streaming = nil; node.stop(); engine.stop(); engine.reset(); playing = false; file = nil; baseFrame = 0; frozen = 0 }
    public func deactivateSession() {
        #if os(iOS)
        if !offline { try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation) }
        #endif
    }
    #if DEBUG
    func renderSamplesForTesting(_ frames: Int) throws -> [Float] {
        guard offline, frames > 0, frames <= 2_000_000, let buffer = AVAudioPCMBuffer(pcmFormat: engine.manualRenderingFormat, frameCapacity: 4096) else { throw NativeError.invalidRequest }
        var remaining = frames, samples: [Float] = [], stalls = 0
        while remaining > 0 {
            let status = try engine.renderOffline(AVAudioFrameCount(min(4096,remaining)), to: buffer)
            if status == .success {
                guard let channel = buffer.floatChannelData?[0], buffer.frameLength > 0 else { throw NativeError.unsupportedAudio }
                samples.append(contentsOf: UnsafeBufferPointer(start: channel, count: Int(buffer.frameLength))); remaining -= Int(buffer.frameLength); stalls = 0
            } else { stalls += 1; if status == .error || stalls > 10 { throw NativeError.unsupportedAudio } }
        }; return samples
    }
    #endif
}
