import XCTest
@testable import Romstho

final class PaceTests: XCTestCase {
    private var pace = Pace()

    /// Show this many pictures, and count the ones left out.
    private func show(_ count: Int, late: Double) -> Int {
        (0 ..< count).filter { _ in
            pace.shown(late: late)
            return pace.leavesOneOut()
        }.count
    }

    func testLeavesOutOnePictureWhenTheyKeepComingLate() {
        XCTAssertEqual(show(29, late: 1), 0)
        XCTAssertEqual(show(1, late: 1), 1)
        // Which is what it took
        XCTAssertEqual(show(10_000, late: 0), 0)
    }

    func testAStumbleIsLetGo() {
        for _ in 0 ..< 100 {
            XCTAssertEqual(show(5, late: 3), 0)
            XCTAssertEqual(show(1, late: 0.01), 0)
        }
    }

    func testDoesItAgainTheNextTime() {
        for _ in 0 ..< 5 {
            XCTAssertEqual(show(30, late: 1), 1)
            XCTAssertEqual(show(60, late: 0), 0)
        }
    }

    func testGivesUpOnATVThatIsAlwaysLate() {
        // Ten minutes of it
        XCTAssertLessThan(show(36_000, late: 1), 12)
    }
}
