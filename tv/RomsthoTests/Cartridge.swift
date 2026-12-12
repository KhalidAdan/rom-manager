import XCTest
@testable import Romstho

/// The test games (Cartridge/), and saves of them.
enum Cartridge {
    private final class Here {}

    static func rom(for system: GameSystem) throws -> Data {
        try file("cartridge\(system.ending)")
    }

    static func file(_ name: String) throws -> Data {
        try Data(contentsOf: XCTUnwrap(Bundle(for: Here.self).url(forResource: name, withExtension: nil)))
    }

    /// How many times A was pressed, as the game wrote it down.
    static func presses(in save: BatterySave) throws -> Int {
        XCTAssertEqual(save.data.first, UInt8(ascii: "R"), "the game hasn't saved")
        return Int(save.data[1])
    }
}
