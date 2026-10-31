import Foundation

public struct NativeAudioSettings: Codable, Sendable, Equatable {
    public static let frequencies: [Float] = [31,62,125,250,500,1000,2000,4000,8000,16000]
    public var speed: Float = 1
    public var preservePitch = false
    public var eqEnabled = false
    public var gains: [Float] = Array(repeating: 0, count: 10)
    public var preamp: Float = 0
    public init() {}
    public func validate() throws {
        guard speed.isFinite, (0.5...1.5).contains(speed), abs(speed * 20 - (speed * 20).rounded()) < 0.001,
              gains.count == 10, gains.allSatisfy({ $0.isFinite && (-12...12).contains($0) }),
              preamp.isFinite, (-24...0).contains(preamp) else { throw NativeError.invalidRequest }
    }
}
public struct NativeEQResponse: Codable, Sendable {
    public let frequencies: [Double]
    public let db: [Double]
}
