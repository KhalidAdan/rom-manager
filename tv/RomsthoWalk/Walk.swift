import XCTest

/// The app as someone on the sofa has it: pressing buttons, and looking where
/// they end up. The library has shelves as long as a real household's
/// (test-server.ts), because with short ones every way of moving about works.
///
/// Run it with tv/test.sh, which starts the server.
final class Walk: XCTestCase {
    private let app = XCUIApplication(bundleIdentifier: "app.romstho.tv")
    private let remote = XCUIRemote.shared
    /// How many games are on each shelf.
    private let shelves = [12, 50, 12, 3, 11]

    override func setUpWithError() throws {
        continueAfterFailure = false
        let environment = ProcessInfo.processInfo.environment
        guard let server = environment["ROMSTHO_SERVER"].flatMap(URL.init) else { throw XCTSkip("needs a server: run tv/test.sh") }
        app.launch()
        pause(2)
        // Whoever was left signed in, from a server that's gone
        while app.staticTexts["Who's playing?"].exists {
            remote.press(.select, forDuration: 1.5)
            pause(1.5)
            press(.select, then: 1.5)
        }
        try signIn(to: server)
        XCTAssertTrue(app.buttons["0/0"].waitForExistence(timeout: 20), "the library should open on its first game")
        pause(1)
    }

    private struct Seat: Decodable { let cookie: String }

    private func signIn(to server: URL) throws {
        XCTAssertTrue(app.textFields.firstMatch.waitForExistence(timeout: 5), "somewhere to type the address")
        press(.select, then: 3)
        app.typeText("\(server.host()!):\(server.port!)")
        press(.menu, then: 2)
        press(.down)
        press(.select)

        // On the phone
        let shown = app.staticTexts.matching(NSPredicate(format: "label MATCHES %@", "(\\w ){7}\\w")).firstMatch
        XCTAssertTrue(shown.waitForExistence(timeout: 10), "a code to type")
        let code = shown.label.filter { $0 != " " }
        let seats = try JSONDecoder().decode([Seat].self, from: Data(ProcessInfo.processInfo.environment["ROMSTHO_SEATS"]!.utf8))
        var yes = URLRequest(url: server.appending(path: "link"))
        yes.httpMethod = "POST"
        yes.setValue(seats.last!.cookie, forHTTPHeaderField: "Cookie")
        yes.httpBody = Data("intent=approve&code=\(code)".utf8)
        let said = expectation(description: "said yes")
        URLSession.shared.dataTask(with: yes) { _, _, _ in said.fulfill() }.resume()
        wait(for: [said], timeout: 10)
    }

    private func pause(_ seconds: Double) { Thread.sleep(forTimeInterval: seconds) }

    private func press(_ button: XCUIRemote.Button, then seconds: Double = 0.5) {
        remote.press(button)
        pause(seconds)
    }

    /// What has the focus: "1/6" for the seventh game on the second shelf, or what's written on a button.
    private var here: String {
        func find(_ element: XCUIElementSnapshot) -> String? {
            let deeper = element.children.lazy.compactMap(find).first
            guard deeper == nil, element.hasFocus else { return deeper }
            return element.identifier.contains("/") ? element.identifier : element.label
        }
        return (try? app.snapshot()).flatMap(find) ?? "nothing"
    }

    private func press(_ button: XCUIRemote.Button, leadsTo place: String, then seconds: Double = 0.8, line: UInt = #line) {
        press(button, then: seconds)
        XCTAssertTrue(here.hasPrefix(place), "\(here), not \(place)", line: line)
    }

    /// The cover you're on is drawn with a white edge, always in the same spot on the screen.
    private func assertOutlined(line: UInt = #line) {
        let image = XCUIScreen.main.screenshot().image.cgImage!
        let width = 1920, height = 1080
        var pixels = [UInt8](repeating: 0, count: width * height * 4)
        CGContext(
            data: &pixels, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        )!.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        let edges = stride(from: 520, through: 760, by: 20).flatMap { [(71, $0), (316, $0)] } + stride(from: 120, through: 270, by: 30).flatMap { [($0, 477), ($0, 806)] }
        for (x, y) in edges {
            XCTAssertGreaterThan(pixels[(y * width + x) * 4 ..< (y * width + x) * 4 + 3].min()!, 240, "no edge at \(x), \(y)", line: line)
        }
    }

    // MARK: The walks

    func testEveryPressIsOneStep() {
        var shelf = 0, places = shelves.map { _ in 0 }
        func step(_ button: XCUIRemote.Button) {
            switch button {
            case .up: shelf = max(shelf - 1, 0)
            case .down: shelf = min(shelf + 1, shelves.count - 1)
            case .left: places[shelf] = max(places[shelf] - 1, 0)
            default: places[shelf] = min(places[shelf] + 1, shelves[shelf] - 1)
            }
        }

        // Down to the last shelf and back, then the same from the middle of a long one
        var presses: [XCUIRemote.Button] = [.down, .down, .down, .down, .up, .up, .up, .up, .down]
        presses += Array(repeating: .right, count: 9) + [.down, .up, .down, .down, .up, .up, .up]
        // Then anywhere, the same way each time
        var seed: UInt64 = 42
        presses += (0 ..< 60).map { _ in
            seed = seed &* 6_364_136_223_846_793_005 &+ 1_442_695_040_888_963_407
            return [.down, .up, .down, .up, .right, .right, .left][Int(seed >> 33) % 7]
        }
        for (number, button) in presses.enumerated() {
            step(button)
            press(button)
            XCTAssertEqual(here, "\(shelf)/\(places[shelf])", "after press \(number + 1)")
            assertOutlined()
        }

        // As fast as they come, and held down
        for button in presses {
            step(button)
            remote.press(button)
        }
        pause(1)
        XCTAssertEqual(here, "\(shelf)/\(places[shelf])", "after all of them in a hurry")
        remote.press(.right, forDuration: 12)
        XCTAssertEqual(here, "\(shelf)/\(shelves[shelf] - 1)", "holding right goes to the end of the shelf")
    }

    /// A PSP draws with the graphics chip, which tvOS allows nobody who isn't on the screen.
    func testAPspGameWaitsWhileYoureSomewhereElse() {
        for shelf in 1 ... 3 { press(.down, leadsTo: "\(shelf)/0") }
        // The other two are still lent out to players in ServerTests
        press(.right, leadsTo: "3/1")
        press(.right, leadsTo: "3/2")
        press(.select, then: 8)
        XCTAssertGreaterThan(gameColour().max()!, 100, "the game is on")
        let colour = gameColour()

        let settings = XCUIApplication(bundleIdentifier: "com.apple.TVSettings")
        settings.activate()
        XCTAssertTrue(settings.wait(for: .runningForeground, timeout: 10))
        pause(10)
        XCTAssertNotEqual(gameColour(), colour, "the settings are in front")
        app.activate()
        pause(2)

        XCTAssertTrue(here.hasPrefix("Resume"), here)
        press(.select, then: 1.5)
        XCTAssertEqual(gameColour(), colour, "and it's where it was")
        press(.menu, leadsTo: "Resume", then: 2.5)
        for line in ["Save to a slot", "Restart", "Save and quit"] { press(.down, leadsTo: line) }
        press(.select, leadsTo: "3/2", then: 6)
    }

    /// Red, green and blue near the bottom right, where the test game is one colour.
    private func gameColour() -> [UInt8] {
        let image = XCUIScreen.main.screenshot().image.cgImage!
        var pixel = [UInt8](repeating: 0, count: 4)
        CGContext(
            data: &pixel, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        )!.draw(image, in: CGRect(x: -1700, y: -100, width: 1920, height: 1080))
        return Array(pixel.prefix(3))
    }

    func testInAndOutOfAGame() {
        press(.down, leadsTo: "1/0")
        press(.down, leadsTo: "2/0")
        press(.right, leadsTo: "2/1")
        press(.select, then: 5)

        press(.menu, leadsTo: "Resume", then: 2.5)
        // Loading can't be chosen before there's anything to load
        for line in ["Save to a slot", "Restart", "Save and quit", "Save and close", "Save and close"] { press(.down, leadsTo: line) }
        for line in ["Save and quit", "Restart", "Save to a slot", "Resume", "Resume"] { press(.up, leadsTo: line) }

        press(.down, leadsTo: "Save to a slot")
        press(.select, leadsTo: "Slot 1")
        press(.down, leadsTo: "Slot 2")
        press(.menu, leadsTo: "Save to a slot")
        press(.select, leadsTo: "Slot 1")
        press(.down, leadsTo: "Slot 2")
        press(.select, then: 3)

        press(.menu, leadsTo: "Resume", then: 2.5)
        press(.down, leadsTo: "Save to a slot")
        press(.down, leadsTo: "Load from a slot")
        press(.select, leadsTo: "Slot 2")
        press(.menu, leadsTo: "Load from a slot")
        press(.down, leadsTo: "Restart")
        press(.down, leadsTo: "Save and quit")
        press(.select, leadsTo: "2/1", then: 6)

        press(.menu, then: 2)
        XCTAssertTrue(app.staticTexts["Who's playing?"].exists, "back from the library")
    }
}
