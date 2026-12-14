import XCTest
@testable import Romstho

@MainActor
final class PadsTests: XCTestCase {
    private final class Pad {}

    private let a = Int(RETRO_DEVICE_ID_JOYPAD_A), start = Int(RETRO_DEVICE_ID_JOYPAD_START), select = Int(RETRO_DEVICE_ID_JOYPAD_SELECT)
    private let first = Pad(), second = Pad()
    private var held: [ObjectIdentifier: Pads.Hands] = [:]
    private var menus = 0

    private lazy var pads: Pads = {
        let pads = Pads()
        pads.controllers = { [self] in [first, second].map { (ObjectIdentifier($0), held[ObjectIdentifier($0)] ?? .init()) } }
        pads.onMenu = { [self] in menus += 1 }
        return pads
    }()

    private func hold(_ buttons: Set<Int>, stick: SIMD2<Float> = .zero, on pad: Pad) {
        held[ObjectIdentifier(pad)] = .init(buttons: buttons, stick: stick)
        pads.look()
    }

    func testTheStickIsTheArrowsOnAConsoleWithoutOne() {
        hold([], stick: [0.9, 0], on: first)

        XCTAssertTrue(pads.holds(0, Int(RETRO_DEVICE_ID_JOYPAD_RIGHT)))
        XCTAssertEqual(pads.leans(0), .zero)
    }

    func testTheStickIsItselfOnAConsoleWithOne() {
        pads.hasStick = true
        hold([], stick: [0.9, -0.2], on: first)

        XCTAssertEqual(pads.leans(0), [0.9, -0.2])
        XCTAssertFalse(pads.holds(0, Int(RETRO_DEVICE_ID_JOYPAD_RIGHT)))
    }

    func testWhoeverPressesFirstIsPlayerOne() {
        hold([a], on: second)
        XCTAssertTrue(pads.holds(0, a))

        hold([start], on: first)

        XCTAssertTrue(pads.holds(0, a), "and stays player one")
        XCTAssertTrue(pads.holds(1, start))
    }

    func testSelectAndStartOpenTheMenuInsteadOfReachingTheGame() {
        hold([select], on: first)
        hold([select, start], on: first)

        XCTAssertEqual(menus, 1)
        XCTAssertFalse(pads.holds(0, start))
    }

    private func look(_ times: Int) {
        for _ in 0 ..< times { pads.look() }
    }

    func testHoldingStartOpensTheMenuOnce() {
        hold([start], on: first)
        XCTAssertTrue(pads.holds(0, start), "a press of Start is still the game's")
        look(Pads.startHeldFor - 2)
        XCTAssertEqual(menus, 0)

        look(1)

        XCTAssertEqual(menus, 1)
        XCTAssertFalse(pads.holds(0, start))
    }

    func testShortPressesOfStartDontAddUp() {
        for _ in 0 ..< 5 {
            hold([start], on: first)
            look(Pads.startHeldFor / 2)
            hold([], on: first)
        }

        XCTAssertEqual(menus, 0)
    }

    func testStartHeldWithAnotherButtonIsTheGames() {
        hold([start, a], on: first)
        look(Pads.startHeldFor * 2)

        XCTAssertEqual(menus, 0)
        XCTAssertTrue(pads.holds(0, start))
    }

    func testTheButtonThatClosedTheMenuDoesntReachTheGame() {
        pads.block()
        hold([a], on: first)
        XCTAssertFalse(pads.holds(0, a))

        pads.unblock()
        pads.look()
        XCTAssertFalse(pads.holds(0, a), "still held from the menu")

        hold([], on: first)
        hold([a], on: first)
        XCTAssertTrue(pads.holds(0, a))
    }
}
