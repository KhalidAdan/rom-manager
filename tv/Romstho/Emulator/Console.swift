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
    private var lastMoment = LastMoment()
    private var pace = Pace()

    init(_ system: GameSystem, rom: Rom, battery: BatterySave?) throws {
        core = try Core(system, rom: rom, battery: battery)
        screen = Screen(for: core)
        sound = Sound(samplesPerSecond: core.samplesPerSecond, framesPerSecond: core.framesPerSecond)
        core.heard = { [sound] in sound.add($0) }
        core.holds = { [pads] player, button in MainActor.assumeIsolated { pads.holds(player, button) } }
        core.leans = { [pads] player in MainActor.assumeIsolated { pads.leans(player) } }
        pads.hasStick = system.hasStick
        // A game sets itself up in its first frames, and some cores won't take a snapshot before then.
        runFrames(1)
    }

    var battery: BatterySave? { core.battery }

    /// tvOS ends an app that uses the graphics chip while it isn't on the screen, and a PSP uses it even for a snapshot.
    private var isOutOfReach: Bool { core.canvas != nil && UIApplication.shared.applicationState == .background }

    func snapshot() -> Data? { isOutOfReach ? nil : core.snapshot().map(StateFile.wrap) }

    @discardableResult
    func resume(_ file: Data) -> Bool {
        guard let snapshot = StateFile.unwrap(file) else { return false }
        return core.resume(snapshot)
    }

    func restart() { core.restart() }

    /// What's on the screen, to recognise the moment by.
    func screenshot() -> Data? {
        isOutOfReach ? nil : core.picture.flatMap(Screen.image).flatMap { UIImage(cgImage: $0).pngData() }
    }

    var isPlaying: Bool { clock != nil }

    func play() {
        guard clock == nil else { return }
        pads.unblock()
        lastMoment = LastMoment()
        pace = Pace()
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
        screen.show(core)
    }

    /// The TV has begun a frame, and wants to know what's in it by the time it begins the next.
    @objc private func tick(_ clock: CADisplayLink) {
        let due = clock.targetTimestamp, tvFrame = due - clock.timestamp
        lastMoment.call(before: due) { [weak self] in
            // The menu may have opened in the meantime
            guard let self, isPlaying else { return }
            draw(by: due, tvFrame: tvFrame)
            // Off to the screen now, not when the main queue next runs empty
            CATransaction.flush()
        }
    }

    private func draw(by due: CFTimeInterval, tvFrame: CFTimeInterval) {
        pads.look()
        // The menu may just have opened
        guard isPlaying else { return }

        let perTVFrame = core.framesPerSecond * max(tvFrame, 0.001)
        if abs(perTVFrame - 1) < 0.02 {
            // Within a hair of the TV's own speed: one for one, so movement is even. The sound makes up the difference.
            sound.follow(gameSpeed: 1 / perTVFrame)
            core.runFrame()
        } else {
            // A TV at 50 or 24 frames a second, say, which needs some left out
            owed = min(owed + perTVFrame, 4)
            let now = Int(owed)
            owed -= Double(now)
            sound.follow(gameSpeed: 1)
            for _ in 0 ..< now { core.runFrame() }
        }
        guard !pace.leavesOneOut() else { return }
        screen.show(core) { [weak self] shown in
            // Ready by then means on the TV one of its frames later
            self?.pace.shown(late: (shown - due) / tvFrame - 1)
        }
    }
}
