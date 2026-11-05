import Foundation
import XCTest
import AVFAudio
@testable import RubixShellCore

final class NativeEffectsTests: XCTestCase {
    func tone(_ frequency: Double, folder: URL) throws -> URL {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let url = folder.appendingPathComponent("tone-\(frequency).wav")
        let format = AVAudioFormat(standardFormatWithSampleRate: 48000, channels: 2)!
        let file = try AVAudioFile(forWriting: url, settings: format.settings)
        let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 240000)!; buffer.frameLength = 240000
        for channel in 0..<2 { for index in 0..<240000 { buffer.floatChannelData![channel][index] = 0.05 * sin(Float(2 * Double.pi * frequency * Double(index) / 48000)) } }
        try file.write(from: buffer); return url
    }
    func rms(_ samples: [Float]) -> Double {
        let usable = samples.dropFirst(12000)
        return sqrt(usable.reduce(0.0) { $0 + Double($1 * $1) } / Double(usable.count))
    }
    func frequency(_ samples: [Float]) -> Double {
        let usable = Array(samples.dropFirst(12000)); let crossings = zip(usable,usable.dropFirst()).filter { $0.0 <= 0 && $0.1 > 0 }.count
        return Double(crossings) * 48000 / Double(usable.count)
    }
    func testEveryEQBandChangesRealOutputAndBypassRestoresUnity() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString); defer { try? FileManager.default.removeItem(at: folder) }
        let driver = NativeAudioDriver(offline: true); defer { driver.close() }
        for (index,hz) in NativeAudioSettings.frequencies.enumerated() {
            let url = try tone(Double(hz),folder:folder)
            try driver.setAudio(NativeAudioSettings()); try driver.open(url,time:0,completion:{}); try driver.play(volume:1)
            let flat = rms(try driver.renderSamplesForTesting(96000))
            var boosted = NativeAudioSettings(); boosted.eqEnabled = true; boosted.gains[index] = 6
            try driver.setAudio(boosted); try driver.seek(0,completion:{}); try driver.play(volume:1)
            let amplified = rms(try driver.renderSamplesForTesting(96000))
            XCTAssertEqual(20 * log10(amplified / flat),6,accuracy:0.7,"Actual gain at \(hz) Hz")
            boosted.eqEnabled = false; boosted.preamp = -12
            try driver.setAudio(boosted); try driver.seek(0,completion:{}); try driver.play(volume:1)
            XCTAssertEqual(rms(try driver.renderSamplesForTesting(96000)) / flat,1,accuracy:0.015,"Bypass must bypass preamp too")
            XCTAssertEqual(driver.equalizer.bands.count,10); XCTAssertEqual(driver.sourceCount,1)
        }
    }
    func testPreampAndLiveEQChangesUseTheExistingGraph() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString); defer { try? FileManager.default.removeItem(at:folder) }
        let driver = NativeAudioDriver(offline:true); defer { driver.close() }; let url = try tone(1000,folder:folder)
        try driver.open(url,time:0,completion:{}); try driver.play(volume:1); let flat = rms(try driver.renderSamplesForTesting(96000))
        var settings = NativeAudioSettings(); settings.eqEnabled = true; settings.gains[5] = 6; settings.preamp = -6
        try driver.setAudio(settings)
        XCTAssertTrue(driver.engine.isRunning); XCTAssertEqual(driver.sourceCount,1)
        let changed = rms(try driver.renderSamplesForTesting(96000)); XCTAssertEqual(changed / flat,1,accuracy:0.04)
        if let response = driver.response() { XCTAssertTrue(response.db.allSatisfy(\.isFinite)); XCTAssertEqual(response.db.count,128) }
    }
    func testSpeedPitchAndSourceTimeAreMeasuredFromNativeOutput() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString); defer { try? FileManager.default.removeItem(at:folder) }
        let driver = NativeAudioDriver(offline:true); defer { driver.close() }; let url = try tone(1000,folder:folder)
        for (speed,preserve) in [(Float(0.5),false),(0.8,false),(1.25,false),(1.5,false),(0.8,true),(1.25,true)] {
            var settings = NativeAudioSettings(); settings.speed = speed; settings.preservePitch = preserve
            try driver.setAudio(settings); try driver.open(url,time:1,completion:{}); try driver.play(volume:1)
            let samples = try driver.renderSamplesForTesting(96000)
            XCTAssertGreaterThan(rms(samples),0.01)
            XCTAssertEqual(frequency(samples),preserve ? 1000 : 1000 * Double(speed),accuracy:5)
            XCTAssertEqual(driver.position(),1 + 2 * Double(speed),accuracy:0.18,"Source time at \(speed), preserve=\(preserve)")
            XCTAssertEqual(driver.duration,5,accuracy:0.001); XCTAssertEqual(driver.sourceCount,1)
        }
    }
    func testSettingsValidationRejectsNonFiniteAndOutOfRangeControls() throws {
        var value = NativeAudioSettings(); value.speed = .nan; XCTAssertThrowsError(try value.validate())
        value = NativeAudioSettings(); value.speed = 0.81; XCTAssertThrowsError(try value.validate())
        value = NativeAudioSettings(); value.gains = [1]; XCTAssertThrowsError(try value.validate())
        value = NativeAudioSettings(); value.gains[0] = 13; XCTAssertThrowsError(try value.validate())
        value = NativeAudioSettings(); value.preamp = 1; XCTAssertThrowsError(try value.validate())
        value = NativeAudioSettings(); value.preamp = -24; try value.validate()
    }
}
