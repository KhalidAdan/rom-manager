import XCTest
@testable import Romstho

/// The emulators themselves, each with a game of our own (Cartridge/): A
/// changes the colour and adds one to the battery save.
final class CoreTests: XCTestCase {
    private static let a = Int(RETRO_DEVICE_ID_JOYPAD_A)
    private var isHoldingA = false
    private var stick = SIMD2<Float>()

    private func insert(_ system: GameSystem, battery: BatterySave? = nil) throws -> Core {
        let core = try Core(system, rom: Cartridge.rom(for: system), battery: battery)
        core.leans = { _ in self.stick }
        core.holds = { player, button in player == 0 && button == CoreTests.a && self.isHoldingA }
        addTeardownBlock { core.close() }
        return core
    }

    private func pressA(on core: Core) {
        isHoldingA = true
        core.run(4)
        isHoldingA = false
        core.run(4)
    }

    /// The same game for each console, so what's true of one has to be true of all.
    private func onEveryConsole(_ check: (Core, GameSystem) throws -> Void) throws {
        for system in [GameSystem.gba, .snes, .gb, .psp] {
            try XCTContext.runActivity(named: system.rawValue) { _ in
                let core = try insert(system)
                core.run(10)
                try check(core, system)
            }
        }
    }

    func testDrawsTheGame() throws {
        let size: [GameSystem: [Int]] = [.gba: [240, 160], .snes: [256, 224], .gb: [160, 144], .psp: [960, 540]]
        let aspect: [GameSystem: Double] = [.gba: 1.5, .snes: 4.0 / 3, .gb: 10.0 / 9, .psp: 16.0 / 9]
        try onEveryConsole { core, system in
            let before = try XCTUnwrap(core.picture), colour = try self.colour(in: before, 0.9, 0.9)
            XCTAssertEqual([before.width, before.height], size[system])
            XCTAssertEqual(core.aspect, aspect[system]!, accuracy: 0.03)

            pressA(on: core)

            XCTAssertNotEqual(try self.colour(in: XCTUnwrap(core.picture), 0.9, 0.9), colour)
        }
    }

    func testHearsTheButtonsAndKeepsTheBatterySave() throws {
        try onEveryConsole { core, _ in
            pressA(on: core)
            pressA(on: core)

            XCTAssertEqual(try Cartridge.presses(in: XCTUnwrap(core.battery)), 2)
        }
    }

    func testStartsFromABatterySave() throws {
        try onEveryConsole { core, system in
            pressA(on: core)
            let saved = try XCTUnwrap(core.battery)

            let next = try insert(system, battery: saved)
            next.run(10)
            pressA(on: next)

            XCTAssertEqual(try Cartridge.presses(in: XCTUnwrap(next.battery)), 2)
        }
    }

    func testCarriesOnFromASnapshot() throws {
        try onEveryConsole { core, _ in
            pressA(on: core)
            let moment = try XCTUnwrap(core.snapshot())
            pressA(on: core)
            pressA(on: core)

            XCTAssertTrue(core.resume(moment))
            pressA(on: core)
            // After a snapshot, mGBA waits a quarter of a second before it writes to the battery save
            core.run(20)

            XCTAssertEqual(try Cartridge.presses(in: XCTUnwrap(core.battery)), 2, "one before the snapshot, and one since")
        }
    }

    func testMakesSound() throws {
        for system in [GameSystem.gba, .psp] {
            let core = try insert(system)
            var loudest: Int16 = 0
            core.heard = { samples in loudest = max(loudest, samples.max() ?? 0) }
            core.run(10)
            XCTAssertEqual(loudest, 0)

            pressA(on: core)

            XCTAssertGreaterThan(loudest, 500)
        }
    }

    /// Nothing of the one before may be left in the way: not its sound, its thread, nor what it drew on.
    func testPlaysOneGameAfterAnother() throws {
        for system in [GameSystem.psp, .gba, .psp, .psp, .snes, .psp] {
            let core = try insert(system)
            pressA(on: core)

            XCTAssertEqual(try Cartridge.presses(in: XCTUnwrap(core.battery)), 1)
        }
    }

    func testHearsTheStick() throws {
        let core = try insert(.psp)
        let white = [UInt8](repeating: 255, count: 3)
        core.run(5)
        XCTAssertEqual(try colour(in: XCTUnwrap(core.picture), 0.5, 0.1), white, "the line starts in the middle")

        stick = [1, 0]
        core.run(5)

        XCTAssertEqual(try colour(in: XCTUnwrap(core.picture), 0.995, 0.1), white)
        XCTAssertNotEqual(try colour(in: XCTUnwrap(core.picture), 0.995, 0.9), white, "it's only in the top half, so this is the right way up")
    }

    func testSaysNoToAFileThatIsNoGame() throws {
        let nothing = Data("not a game".utf8)
        XCTAssertThrowsError(try Core(.gba, rom: .cartridge(nothing)))

        let disc = URL.temporaryDirectory.appending(path: "nothing.iso")
        try nothing.write(to: disc)
        XCTAssertThrowsError(try Core(.psp, rom: .disc(disc)))
    }

    func testCarriesOnAfterADiscThatWontStart() throws {
        // The game's own program starts at sector 22. Before it is what the disc says about itself, which is still fine.
        var scratched = try Cartridge.file("disc.iso").prefix(22 * 2048)
        scratched += Data(repeating: 0xAA, count: 20 * 2048)
        let disc = URL.temporaryDirectory.appending(path: "scratched.iso")
        try scratched.write(to: disc)
        XCTAssertThrowsError(try Core(.psp, rom: .disc(disc)))

        let core = try insert(.psp)
        pressA(on: core)

        XCTAssertEqual(try Cartridge.presses(in: XCTUnwrap(core.battery)), 1)
    }

    /// Red, green and blue at a place in the picture, counted from its top left corner.
    private func colour(in picture: Core.Picture, _ x: Double, _ y: Double) throws -> [UInt8] {
        let image = try XCTUnwrap(Screen.image(of: picture)), bytes = try XCTUnwrap(image.dataProvider?.data as Data?)
        let start = Int(y * Double(image.height)) * image.bytesPerRow + Int(x * Double(image.width)) * 4
        return [UInt8](bytes[start ..< start + 3])
    }
}

extension Core {
    func run(_ frames: Int) {
        for _ in 0 ..< frames { runFrame() }
    }
}
