import XCTest
@testable import Romstho

/// Snapshots have to cross between the browser and the TV. The ones here were
/// made by the browser's player (EmulatorJS 4.1.1), with three presses of A.
final class StateFileTests: XCTestCase {
    func testCarriesOnFromTheBrowsersSnapshot() throws {
        let save = try BatterySave(data: Cartridge.file("from-browser.srm"), clock: nil)
        let core = try Core(.gba, rom: Cartridge.rom(for: .gba), battery: save)
        defer { core.close() }

        XCTAssertTrue(try core.resume(XCTUnwrap(StateFile.unwrap(Cartridge.file("from-browser.state")))))

        XCTAssertEqual(try Cartridge.presses(in: XCTUnwrap(core.battery)), 3)
        var isHoldingA = true
        core.holds = { _, button in button == Int(RETRO_DEVICE_ID_JOYPAD_A) && isHoldingA }
        for _ in 0 ..< 3 { core.runFrame() }
        isHoldingA = false
        // After a snapshot, mGBA waits a quarter of a second before it writes to the battery save
        for _ in 0 ..< 20 { core.runFrame() }
        XCTAssertEqual(try Cartridge.presses(in: XCTUnwrap(core.battery)), 4, "and it plays on from there")
    }

    func testWritesWhatTheBrowserWrites() throws {
        let file = try Cartridge.file("from-browser.state")

        XCTAssertEqual(try StateFile.wrap(XCTUnwrap(StateFile.unwrap(file))), file)
    }

    func testTakesASnapshotWithNothingAroundIt() {
        XCTAssertEqual(StateFile.unwrap(Data([1, 2, 3])), Data([1, 2, 3]))
    }

    func testWontOpenAFileCutShort() throws {
        let file = try Cartridge.file("from-browser.state")

        XCTAssertNil(StateFile.unwrap(file.prefix(file.count / 2)))
    }
}
