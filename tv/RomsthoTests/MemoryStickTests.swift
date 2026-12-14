import XCTest
@testable import Romstho

/// The PSP's saves, which have to come out just as the browser packs them.
final class MemoryStickTests: XCTestCase {
    private let folder = URL.temporaryDirectory.appending(path: UUID().uuidString)

    /// Two files of a made-up game, as `packStick` in the browser's player made them into one.
    private func fromBrowser() throws -> BatterySave {
        try BatterySave(data: Cartridge.file("from-browser.stick"), clock: nil)
    }

    func testPutsTheBrowsersSaveOnTheStick() throws {
        _ = try MemoryStick(folder: folder, holding: fromBrowser())

        let saves = folder.appending(path: "PSP/SAVEDATA/ROMS00001DATA")
        XCTAssertEqual(try Data(contentsOf: saves.appending(path: "PRESSES.BIN")), Data([UInt8(ascii: "R"), 3]))
        let picture = try FileManager.default.attributesOfItem(atPath: saves.appending(path: "ICON0.PNG").path)
        XCTAssertEqual(picture[.modificationDate] as? Date, try Date("2026-12-13T20:15:42Z", strategy: .iso8601))
    }

    func testPacksItByteForByteTheSame() throws {
        let stick = try MemoryStick(folder: folder, holding: fromBrowser())

        XCTAssertEqual(stick.save, try fromBrowser())
    }

    func testHasNoSaveUntilTheGameSaves() throws {
        XCTAssertNil(try MemoryStick(folder: folder, holding: nil).save)
    }

    func testStartsEmptyForWhoeverPlaysNext() throws {
        _ = try MemoryStick(folder: folder, holding: fromBrowser())

        XCTAssertNil(try MemoryStick(folder: folder, holding: nil).save)
    }

    func testWontTouchAnythingOutsideTheStick() {
        let sneaky = MemoryStick.pack([.init(path: "../../../elsewhere", data: Data([1]), changedAt: .now)])

        XCTAssertThrowsError(try MemoryStick(folder: folder, holding: BatterySave(data: sneaky, clock: nil)))
    }

    func testWontOpenASaveCutShort() throws {
        let save = try fromBrowser().data

        for length in stride(from: 0, to: save.count / 2, by: 7) {
            XCTAssertThrowsError(try MemoryStick.unpack(save.prefix(length)))
        }
    }
}
