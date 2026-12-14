import XCTest
@testable import Romstho

/// The TV app against a real ROMSTHO server, which tv/test.sh starts with a
/// game and a player for each test. Run without one, these are skipped.
@MainActor
final class ServerTests: XCTestCase {
    /// One player with one game, which nobody else here plays.
    private struct Seat: Decodable {
        let player: Int
        let cookie: String
        let game: Int
    }

    private static let seats: [Seat] = {
        guard let text = ProcessInfo.processInfo.environment["ROMSTHO_SEATS"] else { return [] }
        return try! JSONDecoder().decode([Seat].self, from: Data(text.utf8))
    }()

    private var account: Account!
    private var game: Game!

    override func setUp() async throws {
        guard let address = ProcessInfo.processInfo.environment["ROMSTHO_SERVER"].flatMap(URL.init), !Self.seats.isEmpty else {
            throw XCTSkip("needs a server: run tv/test.sh")
        }
        // By the test's place in the list, so each has its own even when a crash makes the others start over
        let seat = try Self.seats[XCTUnwrap(Self.defaultTestSuite.tests.firstIndex { $0.name == name })]
        account = Account(address: address, player: seat.player, name: "Tester", cookie: seat.cookie)
        game = Game(id: seat.game, title: "Test Cartridge", system: .gba, summary: nil, cover: nil, background: nil, isOut: false, minutesPlayed: 0)
        let settings = Server.settings
        settings.protocolClasses = [Plug.self]
        Server.session = URLSession(configuration: settings)
    }

    override func tearDown() {
        Plug.isOut = false
    }

    /// One of the player's devices, with nothing kept on it yet.
    @MainActor
    private final class Machine {
        let device: Device
        let saves: LocalSaves
        private(set) var sitting: Sitting
        private var held: Set<Int> = []

        init(_ name: String, _ game: Game, _ account: Account) {
            device = Device(id: UUID().uuidString, name: name)
            saves = LocalSaves(folder: .temporaryDirectory.appending(path: UUID().uuidString))
            sitting = Sitting(game, account: account, saves: saves, device: device)
        }

        func play() async throws {
            await sitting.open()
            let console = try XCTUnwrap(sitting.console, "\(sitting.phase)")
            console.pads.controllers = { [self] in [(ObjectIdentifier(self), .init(buttons: held))] }
            sitting.controllersChanged()
            XCTAssertEqual(sitting.phase, .playing)
            try await seesNothingHeld()
        }

        /// A button held since before the game began, or the menu closed, is taken to be the one that did it.
        func seesNothingHeld() async throws {
            try await Task.sleep(for: .milliseconds(100))
        }

        func hold(_ button: Int) { held = [button] }
        func letGo() { held = [] }

        func pressA() async throws {
            held = [Int(RETRO_DEVICE_ID_JOYPAD_A)]
            try await Task.sleep(for: .milliseconds(150))
            held = []
            // mGBA can take a quarter of a second to write it down
            try await Task.sleep(for: .milliseconds(500))
        }

        var presses: Int {
            get throws { try Cartridge.presses(in: XCTUnwrap(sitting.console?.battery)) }
        }
    }

    private func machine(_ name: String) -> Machine { Machine(name, game, account) }

    private func wait(for seconds: Double, until isSo: () async throws -> Bool) async throws {
        let end = Date.now + seconds
        while try await !isSo() {
            guard Date.now < end else { return XCTFail("waited \(seconds) seconds") }
            try await Task.sleep(for: .milliseconds(100))
        }
    }

    // MARK: Signing in

    func testSignsInWithACodeSomeoneSaysYesToOnTheirPhone() async throws {
        let stranger = Server(address: account.address)
        let code = try await stranger.askForCode()
        guard case .waiting = try await stranger.claim(code) else { return XCTFail("nobody has said yes yet") }

        var yes = URLRequest(url: account.address.appending(path: "link"))
        yes.httpMethod = "POST"
        yes.setValue(account.cookie, forHTTPHeaderField: "Cookie")
        yes.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        yes.httpBody = Data("intent=approve&code=\(code.code)".utf8)
        _ = try await Server.session.data(for: yes)

        guard case .approved(let cookie) = try await stranger.claim(code) else { return XCTFail("someone said yes") }
        let signedIn = Server(address: account.address, cookie: cookie)
        let library = try await signedIn.library()
        XCTAssertEqual(library.player.id, account.player)
        XCTAssertEqual(library.shelves.map(\.title), ["GBA", "SNES", "PSP", "GBC"])

        try await signedIn.signOut()
        do {
            _ = try await signedIn.library()
            XCTFail("signing out should end it on the server too")
        } catch let refused as Server.Refused {
            XCTAssertEqual(refused.status, 401)
        }
    }

    func testSaysSoWhenNobodyIsSignedIn() async throws {
        do {
            _ = try await Server(address: account.address, cookie: "nonsense").library()
            XCTFail("nobody is signed in")
        } catch let refused as Server.Refused {
            XCTAssertEqual(refused.status, 401)
        }
    }

    // MARK: Playing

    func testCarriesOnOnAnotherDevice() async throws {
        let tv = machine("Bedroom TV")
        try await tv.play()
        try await tv.pressA()
        try await tv.pressA()
        XCTAssertEqual(try tv.presses, 2)
        await tv.sitting.leave()

        let other = machine("Living room TV")
        try await other.play()
        XCTAssertEqual(other.sitting.notice, "Right where you left off on Bedroom TV")
        XCTAssertEqual(try other.presses, 2)
        try await other.pressA()
        XCTAssertEqual(try other.presses, 3)
        await other.sitting.leave()
    }

    func testHandsTheGameOverWhileItsBeingPlayed() async throws {
        let tv = machine("Bedroom TV"), other = machine("Living room TV")
        try await tv.play()
        try await tv.pressA()

        // It has had no time to upload anything: the press is only on the bedroom TV
        try await other.play()

        XCTAssertEqual(tv.sitting.phase, .away("You carried on with this on Living room TV."))
        XCTAssertEqual(try other.presses, 1)
        await tv.sitting.leave()
        await other.sitting.leave()
    }

    func testHoldingStartOpensTheMenuAndLettingGoDoesntCloseIt() async throws {
        let tv = machine("Bedroom TV")
        try await tv.play()
        let screen = PlayController(tv.sitting, onClose: {})
        screen.loadViewIfNeeded()
        XCTAssertFalse(screen.controllerUserInteractionEnabled, "while playing, the buttons are the game's")

        tv.hold(Int(RETRO_DEVICE_ID_JOYPAD_START))
        try await wait(for: 3) { tv.sitting.phase == .menu }
        try await Task.sleep(for: .milliseconds(300))
        // To tvOS Start means back, and back closes the menu
        XCTAssertFalse(screen.controllerUserInteractionEnabled, "tvOS mustn't hear of the Start that opened the menu")

        tv.letGo()
        try await wait(for: 1) { screen.controllerUserInteractionEnabled }
        XCTAssertEqual(tv.sitting.phase, .menu)
        await tv.sitting.leave()
    }

    func testSavesToASlotAndLoadsItBack() async throws {
        let tv = machine("Bedroom TV")
        try await tv.play()
        try await tv.pressA()
        await tv.sitting.hold()
        await tv.sitting.save(to: 2)
        XCTAssertEqual(tv.sitting.phase, .playing)
        try await tv.seesNothingHeld()
        try await tv.pressA()
        XCTAssertEqual(try tv.presses, 2)

        await tv.sitting.load(from: 2)
        // mGBA only writes down a loaded snapshot's save along with the game's next one
        try await tv.pressA()

        XCTAssertEqual(try tv.presses, 2, "one from the slot, and this one")
        await tv.sitting.leave()
    }

    func testKeepsProgressWhileTheServerIsAwayAndUploadsItLater() async throws {
        let tv = machine("Bedroom TV")
        try await tv.play()
        Plug.isOut = true
        try await tv.pressA()
        await tv.sitting.leave()
        let waiting = await tv.saves.waiting(for: account.id)
        XCTAssertEqual(Set(waiting.map(\.key.kind)), [.battery, .snapshot])

        Plug.isOut = false
        await SaveSync.uploadEverything(for: account, from: tv.saves)

        let left = await tv.saves.waiting(for: account.id)
        XCTAssertEqual(left, [])
        let other = machine("Living room TV")
        try await other.play()
        XCTAssertEqual(try other.presses, 1)
        await other.sitting.leave()
    }

    // MARK: Discs

    /// Everyone's PSP games are the same, but only one person can have one out at a time.
    private func disc(_ number: Int) async throws -> Game {
        let library = try await account.server().library()
        return try XCTUnwrap(library.shelves.first { $0.title == "PSP" }?.games[number])
    }

    func testPlaysAPspGameAndCarriesOnOnAnotherDevice() async throws {
        game = try await disc(0)
        let tv = machine("Bedroom TV")
        try await tv.play()
        try await tv.pressA()
        try await tv.pressA()
        XCTAssertEqual(try tv.presses, 2)
        await tv.sitting.leave()

        let other = machine("Living room TV")
        try await other.play()
        XCTAssertEqual(other.sitting.notice, "Right where you left off on Bedroom TV")
        XCTAssertEqual(try other.presses, 2)
        try await other.pressA()
        XCTAssertEqual(try other.presses, 3)
        await other.sitting.leave()
    }

    func testGoesOnWithADiscThatWasCutOff() async throws {
        let game = try await disc(1), server = account.server()
        _ = try await server.startSession(game.id)
        let store = RomStore(folder: .temporaryDirectory.appending(path: UUID().uuidString))
        var arrived: [Int] = []
        do {
            _ = try await store.rom(game, from: server) { bytes, _ in
                arrived.append(bytes)
                Plug.isOut = true
            }
            XCTFail("the plug is out")
        } catch is Server.Unreachable {}
        XCTAssertEqual(arrived, [16 * 1024 * 1024], "one piece of two")

        Plug.isOut = false
        let rom = try await store.rom(game, from: server) { bytes, _ in arrived.append(bytes) }

        let little = try Cartridge.file("disc.iso")
        XCTAssertEqual(arrived, [16 * 1024 * 1024, 300 * little.count], "only the other piece")
        guard case .disc(let file) = rom else { return XCTFail("a PSP game is a disc") }
        XCTAssertEqual(try Data(contentsOf: file), Data((0 ..< 300).map { _ in little }.joined()))
    }

    // MARK: Saves

    private func sync(_ name: String) -> SaveSync {
        SaveSync(account: account, game: game, store: LocalSaves(folder: .temporaryDirectory.appending(path: UUID().uuidString)), device: Device(id: name, name: name))
    }

    private func save(_ progress: String) -> BatterySave { BatterySave(data: Data(progress.utf8), clock: Data("clock".utf8)) }

    func testAsksWhenTwoSavesWentDifferentWays() async throws {
        let tv = sync("Bedroom TV"), other = sync("Living room TV")
        try await tv.keep(save("chapter 1"), screenshot: nil)
        await tv.upload()
        let start = try await other.prepare()
        XCTAssertEqual(start.battery, save("chapter 1"))

        try await tv.keep(save("chapter 2, at home"), screenshot: nil)
        await tv.upload()
        try await other.keep(save("chapter 2, elsewhere"), screenshot: nil)
        await other.upload()

        let plan = try await other.prepare()
        let conflict = try XCTUnwrap(plan.conflict)
        XCTAssertEqual([conflict.server.deviceName, conflict.other.deviceName], ["Bedroom TV", "Living room TV"])
        try await other.settle(conflict, keepOther: true)

        let settled = try await sync("Anyone's TV").prepare()
        XCTAssertNil(settled.conflict)
        XCTAssertEqual(settled.battery, save("chapter 2, elsewhere"))
    }

    func testDoesntCarryOnFromBeforeTheLastInGameSave() async throws {
        let tv = sync("Bedroom TV")
        let hash = try await tv.keep(save("chapter 1"), screenshot: nil)
        try await tv.keep(snapshot: Data("a moment in chapter 1".utf8), slot: SaveKey.automatic, screenshot: nil, sramHash: hash)
        await tv.upload()
        let matching = try await sync("Living room TV").prepare()
        XCTAssertNotNil(matching.resume)

        try await tv.keep(save("chapter 2"), screenshot: nil)
        await tv.upload()

        let plan = try await sync("Living room TV").prepare()
        XCTAssertNil(plan.resume)
        XCTAssertEqual(plan.battery, save("chapter 2"))
    }

    func testNeverUploadsABlankCartridge() async throws {
        let tv = sync("Bedroom TV")

        try await tv.keep(BatterySave(data: Data(repeating: 0xFF, count: 32768), clock: nil), screenshot: nil)
        await tv.upload()

        let manifest = try await account.server().saves(game.id)
        XCTAssertEqual(manifest.lines.count, 0)
    }
}

/// The network cable. Pulled out, nothing reaches the server.
private final class Plug: URLProtocol {
    static var isOut = false

    override class func canInit(with request: URLRequest) -> Bool { isOut }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() { client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet)) }
    override func stopLoading() {}
}
