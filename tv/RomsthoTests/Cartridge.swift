import XCTest
@testable import Romstho

/// The test games (Cartridge/), and saves of them. The PSP's is a disc.
enum Cartridge {
    private final class Here {}

    static func rom(for system: GameSystem) throws -> Rom {
        system == .psp ? try .disc(place(of: "disc.iso")) : try .cartridge(file("cartridge\(system.ending)"))
    }

    static func file(_ name: String) throws -> Data {
        try Data(contentsOf: place(of: name))
    }

    private static func place(of name: String) throws -> URL {
        try XCTUnwrap(Bundle(for: Here.self).url(forResource: name, withExtension: nil))
    }

    /// How many times A was pressed, as the game wrote it down.
    static func presses(in save: BatterySave) throws -> Int {
        var kept = save.data
        if kept.starts(with: Data("PK".utf8)) { kept = try XCTUnwrap(MemoryStick.unpack(kept).first).data }
        XCTAssertEqual(kept.first, UInt8(ascii: "R"), "the game hasn't saved")
        return Int(kept[1])
    }
}
