import XCTest
@testable import Romstho

final class CouchTests: XCTestCase {
    private func game(_ id: Int) -> Game {
        Game(id: id, title: "Game \(id)", system: .gba, summary: nil, cover: nil, background: nil, isOut: false, minutesPlayed: 0)
    }

    /// Shelves of games numbered from 0, 100 and 200, the middle one the longest.
    private func shelves() -> [Shelf] {
        [("Keep playing", 3), ("GBA", 50), ("SNES", 2)].enumerated().map { number, shelf in
            Shelf(title: shelf.0, games: (0 ..< shelf.1).map { game(number * 100 + $0) })
        }
    }

    private func couch() -> Couch {
        var couch = Couch()
        couch.restock(shelves())
        return couch
    }

    private func go(_ couch: inout Couch, _ steps: Couch.Step...) -> Int? {
        for step in steps { couch.move(step) }
        return couch.game?.id
    }

    func testDownIsTheNextShelfAndUpTheOneAbove() {
        var couch = couch()
        XCTAssertEqual(go(&couch), 0)
        XCTAssertEqual(go(&couch, .down), 100)
        XCTAssertEqual(go(&couch, .down), 200)
        XCTAssertEqual(go(&couch, .up), 100)
        XCTAssertEqual(go(&couch, .up), 0)
    }

    func testEachShelfRemembersItsGame() {
        var couch = couch()
        XCTAssertEqual(go(&couch, .down, .right, .right, .right), 103)
        XCTAssertEqual(go(&couch, .down), 200, "a shelf you haven't been along starts at its first game")
        XCTAssertEqual(go(&couch, .right, .up), 103)
        XCTAssertEqual(go(&couch, .down), 201)
    }

    func testStaysPutAtTheEnds() {
        var couch = couch()
        XCTAssertEqual(go(&couch, .up, .left), 0)
        XCTAssertEqual(go(&couch, .right, .right, .right, .right), 2)
        XCTAssertEqual(go(&couch, .left), 1, "presses past the end don't have to be undone")
        XCTAssertEqual(go(&couch, .down, .down, .down, .down), 200)
        XCTAssertEqual(go(&couch, .up), 100)
    }

    func testEveryStepCanBeTakenBack() {
        var couch = couch()
        _ = go(&couch, .down, .right, .right)
        var seed: UInt64 = 7
        for _ in 0 ..< 5000 {
            seed = seed &* 6_364_136_223_846_793_005 &+ 1_442_695_040_888_963_407
            let (step, back) = [(Couch.Step.up, Couch.Step.down), (.down, .up), (.left, .right), (.right, .left)][Int(seed >> 33) % 4]
            let before = couch
            couch.move(step)
            guard couch.game != before.game else { continue }
            var returned = couch
            returned.move(back)
            XCTAssertEqual(returned.game, before.game)
        }
    }

    func testComingBackFromAGameYoureStillOnIt() {
        var couch = couch()
        _ = go(&couch, .down, .right, .right)

        // Played from the GBA shelf, so it's now also first in "Keep playing"
        var now = shelves()
        now[0] = Shelf(title: "Keep playing", games: [game(102)] + now[0].games)
        couch.restock(now)

        XCTAssertEqual(couch.game?.id, 102)
        XCTAssertEqual(couch.shelves[couch.shelf].title, "GBA")
        XCTAssertEqual(go(&couch, .up), 0, "and the shelf above is still on the game you left it on")
    }

    func testAGamePlayedFromKeepPlayingMovesToItsFrontWithYou() {
        var couch = couch()
        XCTAssertEqual(go(&couch, .right, .right), 2)

        var now = shelves()
        now[0] = Shelf(title: "Keep playing", games: [game(2), game(0), game(1)])
        couch.restock(now)

        XCTAssertEqual(couch.game?.id, 2)
        XCTAssertEqual(go(&couch, .right), 0)
    }

    func testTheFirstGameEverPlayedMakesAShelfAboveYou() {
        var couch = Couch()
        couch.restock(Array(shelves().dropFirst()))
        XCTAssertEqual(go(&couch, .down), 200)

        couch.restock([Shelf(title: "Keep playing", games: [game(200)])] + shelves().dropFirst())

        XCTAssertEqual(couch.shelf, 2)
        XCTAssertEqual(couch.game?.id, 200)
    }

    func testGamesAndShelvesThatWentAway() {
        var couch = couch()
        _ = go(&couch, .down, .down, .right)

        couch.restock([Shelf(title: "GBA", games: [game(100)]), Shelf(title: "SNES", games: [game(200)])])
        XCTAssertEqual(couch.game?.id, 200)

        couch.restock([Shelf(title: "GBA", games: [game(100)]), Shelf(title: "SNES", games: [])])
        XCTAssertEqual(couch.game?.id, 100)

        couch.restock([])
        XCTAssertNil(couch.game)
        couch.move(.down)
        XCTAssertNil(couch.game)
    }
}
