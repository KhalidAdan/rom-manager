import AVFAudio
import XCTest
@testable import Romstho

/// The sound that's been made but not heard yet, in samples so few that they can be counted.
final class SoundTests: XCTestCase {
    private let waiting = Sound.Waiting(room: 800, step: 10)

    private func make(_ count: Int, loudness: Int16 = 16384) {
        Array(repeating: loudness, count: count * 2).withUnsafeBufferPointer(waiting.add)
    }

    /// What the system would play next: how many of these samples had sound in them.
    private func hear(_ count: Int) -> Int {
        let buffers = AudioBufferList.allocate(maximumBuffers: 2)
        var left = [Float](repeating: 9, count: count), right = left
        defer { free(buffers.unsafeMutablePointer) }
        return left.withUnsafeMutableBytes { left in
            right.withUnsafeMutableBytes { right in
                buffers[0] = AudioBuffer(mNumberChannels: 1, mDataByteSize: UInt32(left.count), mData: left.baseAddress)
                buffers[1] = AudioBuffer(mNumberChannels: 1, mDataByteSize: UInt32(right.count), mData: right.baseAddress)
                waiting.take(count, into: buffers)
                return left.bindMemory(to: Float.self).filter { $0 == 0.5 }.count
            }
        }
    }

    func testKeepsQuietUntilEnoughHasGathered() {
        waiting.empty(until: 60)

        make(50)
        XCTAssertEqual(hear(20), 0)

        make(10)
        XCTAssertEqual(hear(20), 20)
        XCTAssertEqual(waiting.level.count, 40)
    }

    func testKeepsMoreAfterRunningOut() {
        waiting.empty(until: 60)
        make(60)
        XCTAssertEqual(hear(50), 50)

        XCTAssertEqual(hear(50), 0, "ten left is too few")
        make(50)
        XCTAssertEqual(hear(50), 0, "sixty was enough before")
        make(10)

        XCTAssertEqual(hear(50), 50)
        XCTAssertEqual(waiting.level.start, 70)
    }

    func testWaitingToBeginTeachesItNothing() {
        waiting.empty(until: 60)
        for _ in 0 ..< 5 { XCTAssertEqual(hear(20), 0) }

        XCTAssertEqual(waiting.level.start, 60)
    }

    func testRemembersAcrossAPauseThatItNeedsMore() {
        waiting.empty(until: 60)
        make(60)
        _ = hear(50)
        _ = hear(50)

        waiting.empty(until: 60)

        XCTAssertEqual(waiting.level.start, 70)
        XCTAssertEqual(waiting.level.count, 0)
    }
}
