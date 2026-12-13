import XCTest
@testable import Romstho

/// These run in real time, so they go by what's usual and leave room for a Mac that's busy with something else.
@MainActor
final class LastMomentTests: XCTestCase {
    private let lastMoment = LastMoment()

    /// As a TV would, 60 times a second: how long before each deadline the work began, in milliseconds.
    private func play(_ frames: Int, _ work: @escaping @MainActor () -> Void = {}) async -> [Double] {
        var spare: [Double] = []
        for _ in 0 ..< frames {
            let due = CACurrentMediaTime() + 1.0 / 60
            await withCheckedContinuation { done in
                lastMoment.call(before: due) {
                    spare.append((due - CACurrentMediaTime()) * 1000)
                    work()
                    done.resume()
                }
            }
        }
        return spare
    }

    private func usual(_ times: some Collection<Double>) -> Double { times.sorted()[times.count / 2] }

    func testBeginsJustBeforeTheDeadline() async {
        let spare = await usual(play(90))

        XCTAssertLessThan(spare, 6)
        XCTAssertGreaterThan(spare, 4)
    }

    func testTheMainQueueKeepsMovingMeanwhile() async {
        // tvOS may bring a press that way
        var heard = 0.0
        var ages: [Double] = []
        let news = DispatchSource.makeTimerSource(queue: .global(qos: .userInteractive))
        news.schedule(deadline: .now(), repeating: .milliseconds(1), leeway: .nanoseconds(0))
        news.setEventHandler { DispatchQueue.main.async { heard = CACurrentMediaTime() } }
        news.resume()
        defer { news.cancel() }

        _ = await play(90) { ages.append((CACurrentMediaTime() - heard) * 1000) }

        XCTAssertLessThan(usual(ages), 3)
    }

    func testAGameThatNeedsTheWholeFrameGetsIt() async {
        _ = await play(60) { Thread.sleep(forTimeInterval: 0.009) }

        XCTAssertFalse(lastMoment.waits)
        let spare = await usual(play(10))
        XCTAssertGreaterThan(spare, 15)
    }

    func testAStumbleNowAndThenIsNoReasonToStop() async {
        var frame = 0
        _ = await play(180) {
            frame += 1
            if frame % 30 == 0 { Thread.sleep(forTimeInterval: 0.009) }
        }

        XCTAssertTrue(lastMoment.waits)
    }
}
