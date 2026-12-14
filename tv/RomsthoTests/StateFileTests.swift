import XCTest
@testable import Romstho

/// Snapshots have to cross between the browser and the TV. The ones here were
/// made by the browser's emulators, with three presses of A (a PSP's Circle).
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

    func testCarriesOnFromTheBrowsersPspSnapshot() throws {
        let core = try Core(.psp, rom: Cartridge.rom(for: .psp))
        defer { core.close() }

        XCTAssertTrue(try core.resume(XCTUnwrap(StateFile.unwrap(pspSnapshot()))))

        var isHoldingA = true
        core.holds = { _, button in button == Int(RETRO_DEVICE_ID_JOYPAD_A) && isHoldingA }
        core.run(4)
        isHoldingA = false
        core.run(4)
        XCTAssertEqual(try Cartridge.presses(in: XCTUnwrap(core.battery)), 4, "three in the browser, and one here")
    }

    /// It's 40 MB, so it's kept zipped.
    private func pspSnapshot() throws -> Data {
        let zipped = try Cartridge.file("from-browser-psp.state.gz")
        // Apple unzips what's between gzip's own beginning and end
        return try (zipped.dropFirst(10).dropLast(8) as NSData).decompressed(using: .zlib) as Data
    }

    func testWritesWhatTheBrowserWrites() throws {
        for file in try [Cartridge.file("from-browser.state"), pspSnapshot()] {
            XCTAssertTrue(try StateFile.wrap(XCTUnwrap(StateFile.unwrap(file))) == file)
        }
    }

    func testTakesASnapshotWithNothingAroundIt() {
        XCTAssertEqual(StateFile.unwrap(Data([1, 2, 3])), Data([1, 2, 3]))
    }

    func testWontOpenAFileCutShort() throws {
        let file = try Cartridge.file("from-browser.state")

        XCTAssertNil(StateFile.unwrap(file.prefix(file.count / 2)))
    }
}
