import UIKit

/// A core, switched on: it runs with the TV's picture, is heard, and listens
/// to the controllers. What the browser has in app/lib/player/emulator.ts.
@MainActor
final class Console {
    let screen: Screen
    let pads = Pads()

    private let core: Core
    private let sound: Sound
    private var clock: CADisplayLink?
    /// Frames of the game's own time still to run, on a TV that isn't near its speed.
    private var owed = 0.0

    init(_ system: GameSystem, rom: Data, battery: BatterySave?) throws {
        core = try Core(system, rom: rom)
        core.battery = battery
        screen = Screen(aspect: core.aspect)
        sound = Sound(samplesPerSecond: core.samplesPerSecond, framesPerSecond: core.framesPerSecond)
        core.heard = { [sound] in sound.add($0) }
        core.holds = { [pads] player, button in MainActor.assumeIsolated { pads.holds(player, button) } }
        // A game sets itself up in its first frames, and some cores won't take a snapshot before then.
        runFrames(1)
    }

    var battery: BatterySave? { core.battery }

    func snapshot() -> Data? { core.snapshot().map(StateFile.wrap) }

    @discardableResult
    func resume(_ file: Data) -> Bool {
        guard let snapshot = StateFile.unwrap(file) else { return false }
        return core.resume(snapshot)
    }

    func restart() { core.restart() }

    /// What's on the screen, to recognise the moment by.
    func screenshot() -> Data? {
        core.picture.flatMap(Screen.image).flatMap { UIImage(cgImage: $0).pngData() }
    }

    var isPlaying: Bool { clock != nil }

    func play() {
        guard clock == nil else { return }
        pads.unblock()
        sound.play()
        let clock = CADisplayLink(target: self, selector: #selector(tick))
        clock.add(to: .main, forMode: .common)
        self.clock = clock
    }

    func pause() {
        clock?.invalidate()
        clock = nil
        pads.block()
        sound.pause()
    }

    /// Switched off. Nothing here works afterwards.
    func close() {
        pause()
        core.close()
    }

    /// Let a moment of the game pass with nobody touching it.
    func runFrames(_ count: Int) {
        for _ in 0 ..< count { core.runFrame() }
        if let picture = core.picture { screen.show(picture) }
    }

    /// The TV is about to draw.
    @objc private func tick(_ clock: CADisplayLink) {
        pads.look()
        // The menu may just have opened
        guard isPlaying else { return }

        let tvFramesPerSecond = 1 / max(clock.targetTimestamp - clock.timestamp, 0.001)
        let perTVFrame = core.framesPerSecond / tvFramesPerSecond
        if abs(perTVFrame - 1) < 0.02 {
            // Within a hair of the TV's own speed: one for one, so movement is even. The sound makes up the difference.
            sound.follow(gameSpeed: 1 / perTVFrame)
            runFrames(1)
        } else {
            // A TV at 50 or 24 frames a second, say, which needs some left out
            owed = min(owed + perTVFrame, 4)
            let now = Int(owed)
            owed -= Double(now)
            sound.follow(gameSpeed: 1)
            if now > 0 { runFrames(now) }
        }
    }
}
