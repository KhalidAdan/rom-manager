import XCTest
@testable import Romstho

/// The emulators themselves, each with a game of our own (Cartridge/): A
/// changes the colour and adds one to the battery save.
final class CoreTests: XCTestCase {
    private static let a = Int(RETRO_DEVICE_ID_JOYPAD_A)
    private var isHoldingA = false

    private func insert(_ system: GameSystem) throws -> Core {
        let core = try Core(system, rom: Cartridge.rom(for: system))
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
        for system in [GameSystem.gba, .snes, .gb] {
            try XCTContext.runActivity(named: system.rawValue) { _ in
                let core = try insert(system)
                core.run(10)
                try check(core, system)
            }
        }
    }

    func testDrawsTheGame() throws {
        let size: [GameSystem: [Int]] = [.gba: [240, 160], .snes: [256, 224], .gb: [160, 144]]
        let aspect: [GameSystem: Double] = [.gba: 1.5, .snes: 4.0 / 3, .gb: 10.0 / 9]
        try onEveryConsole { core, system in
            let before = try XCTUnwrap(core.picture)
            XCTAssertEqual([before.width, before.height], size[system])
            XCTAssertEqual(core.aspect, aspect[system]!, accuracy: 0.03)
            XCTAssertNotNil(Screen.image(of: before))

            pressA(on: core)

            XCTAssertNotEqual(core.picture?.pixels, before.pixels)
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

            let next = try insert(system)
            next.battery = saved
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
            core.run(1)

            XCTAssertEqual(try Cartridge.presses(in: XCTUnwrap(core.battery)), 1)
        }
    }

    func testMakesSound() throws {
        let core = try insert(.gba)
        var loudest: Int16 = 0
        core.heard = { samples in loudest = max(loudest, samples.max() ?? 0) }
        core.run(10)
        XCTAssertEqual(loudest, 0)

        pressA(on: core)

        XCTAssertGreaterThan(loudest, 500)
    }

    func testSaysNoToAFileThatIsNoGame() {
        XCTAssertThrowsError(try Core(.gba, rom: Data("not a game".utf8)))
    }
}

extension Core {
    func run(_ frames: Int) {
        for _ in 0 ..< frames { runFrame() }
    }
}
