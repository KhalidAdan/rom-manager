import Foundation
import Observation
import UIKit

/// One sitting with one game, from finding the right save to handing it back,
/// step for step as in the browser (app/lib/player/player-controller.ts).
///
/// The screens show `phase`; what the game is played on is a `Console`.
@MainActor
@Observable
final class Sitting: Identifiable {
    enum Phase: Equatable {
        case loading(String, detail: String? = nil, canSkip: Bool = false)
        case conflict(SaveSync.Conflict)
        case playing
        case menu
        /// Nothing here to play with.
        case noController
        /// Continued on another device, or taken off you by an admin.
        case away(String)
        case leaving
        case failed(String)
    }

    private enum Every {
        static let sample = Duration.seconds(2)
        static let snapshot = Duration.seconds(60)
        static let heartbeat = Duration.seconds(10)
    }

    /// In-game saves upload right away, but a game that saves nonstop can wait.
    private static let uploadGap: TimeInterval = 20
    /// How many looks a save may keep changing for before we stop waiting for it to rest.
    private static let restlessLooks = 15
    /// How long another device gets to notice it lost the game, and hand it over.
    private static let handoverSeconds = 15

    let game: Game
    private(set) var phase = Phase.loading("Finding your save")
    /// Something to say for a moment, over the game.
    private(set) var notice: String?
    /// The game has only just started, so it's time to say how to open the menu.
    private(set) var isNew = false
    private(set) var console: Console?
    /// When each slot was last saved to.
    private(set) var slots: [Int: Date] = [:]
    /// Why saves aren't reaching the server, for the menu.
    private(set) var trouble: String?

    /// The game is put away: back to the couch.
    @ObservationIgnored var onLeave: () -> Void = {}

    private let server: Server
    private let sync: SaveSync
    private let roms: RomStore
    private var session: String?
    private var timers: [Task<Void, Never>] = []
    private var fetching: Task<Rom, Error>?
    private var isClosed = false
    private var isSkipping = false
    private var noticeTimer: Task<Void, Never>?

    private var lastSeen: BatterySave?
    /// The save changed and hasn't held still since: it may be half written.
    private var isSaveMoving = true
    private var movingLooks = 0
    private var lastUpload = Date.distantPast
    private var isUploadDue = false

    init(_ game: Game, account: Account, saves: LocalSaves, roms: RomStore = RomStore(), device: Device = .thisTV) {
        self.game = game
        self.roms = roms
        server = account.server(on: device)
        sync = SaveSync(account: account, game: game, store: saves, device: device)
    }

    // MARK: Starting

    /// Find the save, start the game, and keep it safe from then on.
    func open() async {
        do {
            let session = try await server.startSession(game.id)
            self.session = session.sessionId
            // The big download, so it runs while the other device hands over
            let fetching = Task { [roms, game, server] in
                try await roms.rom(game, from: server) { [weak self] bytes, size in self?.showProgress(bytes, of: size) }
            }
            self.fetching = fetching
            if let device = session.takenOverFrom { await waitForHandover(from: device) }
            if isClosed { return }
            phase = Sitting.loadingTheGame
            let rom = try await fetching.value
            if isClosed { return }
            try await start(with: rom)
        } catch {
            if isClosed { return }
            phase = .failed(error.localizedDescription)
        }
    }

    private static let loadingTheGame = Phase.loading("Loading the game")

    /// Only a disc takes long enough to wonder about.
    private func showProgress(_ bytes: Int, of size: Int) {
        guard case .loading("Loading the game", _, _) = phase else { return }
        phase = .loading("Loading the game", detail: "\(bytes / 1_000_000) of \(size / 1_000_000) MB")
    }

    private func start(with rom: Rom) async throws {
        phase = .loading("Finding your save")
        let plan = try await sync.prepare()
        if isClosed { return }
        if let conflict = plan.conflict {
            waitingRom = rom
            phase = .conflict(conflict)
            return
        }

        // A disc can take minutes to come, and someone may have gone to look at something else
        while UIApplication.shared.applicationState == .background { try await Task.sleep(for: .milliseconds(200)) }
        if isClosed { return }
        let console = try Console(game.system, rom: rom, battery: plan.battery)
        self.console = console
        lastSeen = plan.battery
        var resumed = false
        if let moment = plan.resume { resumed = console.resume(moment.data) }
        console.pads.onMenu = { [weak self] in self?.openMenu() }
        welcomeBack(plan, resumed: resumed)
        isNew = true
        Task {
            try? await Task.sleep(for: .seconds(6))
            isNew = false
        }
        startTimers()
        playIfPossible()
    }

    /// The game, kept while someone chooses between two saves.
    @ObservationIgnored private var waitingRom: Rom?

    func settle(_ conflict: SaveSync.Conflict, keepOther: Bool) async {
        guard let rom = waitingRom else { return }
        phase = .loading("Finding your save")
        do {
            try await sync.settle(conflict, keepOther: keepOther)
            waitingRom = nil
            try await start(with: rom)
        } catch {
            phase = .failed(error.localizedDescription)
        }
    }

    /// The other device has just been playing. It finds out within a heartbeat and uploads exactly where it was, so give
    /// it a moment to do that.
    private func waitForHandover(from device: String) async {
        phase = .loading("Picking up from \(device)", canSkip: true)
        do {
            // Nil when it has never uploaded one, which is no reason not to wait for its first
            let before = try await sync.newestSnapshot()
            for _ in 0 ..< Sitting.handoverSeconds where !isSkipping && !isClosed {
                try await Task.sleep(for: .seconds(1))
                if try await sync.newestSnapshot() != before { return }
            }
        } catch {
            // Lost the connection: carry on with what there is
        }
    }

    func skipHandover() {
        isSkipping = true
    }

    private func welcomeBack(_ plan: SaveSync.Plan, resumed: Bool) {
        if !plan.isOnline {
            say("The server can't be reached. Your progress uploads when it's back.")
        } else if resumed {
            say(plan.from.map { "Right where you left off on \($0)" } ?? "Right where you left off")
        } else if let from = plan.from {
            say("Loaded your save from \(from)")
        }
    }

    private func say(_ text: String) {
        notice = text
        noticeTimer?.cancel()
        noticeTimer = Task {
            try? await Task.sleep(for: .seconds(4))
            if !Task.isCancelled { notice = nil }
        }
    }

    // MARK: Playing

    /// On with the game, or ask for a controller when there's none.
    private func playIfPossible() {
        guard let console else { return }
        if console.pads.canPlay {
            phase = .playing
            console.play()
        } else {
            console.pause()
            phase = .noController
        }
    }

    /// A controller was switched on or off.
    func controllersChanged() {
        guard let console else { return }
        if phase == .noController, console.pads.canPlay { playIfPossible() }
        if phase == .playing, !console.pads.canPlay {
            playIfPossible()
            Task { await snapshot() }
        }
    }

    private func startTimers() {
        func every(_ time: Duration, _ work: @escaping () async -> Void) {
            timers.append(Task {
                while !Task.isCancelled {
                    try? await Task.sleep(for: time)
                    if !Task.isCancelled { await work() }
                }
            })
        }
        every(Every.sample) { [weak self] in await self?.look() }
        every(Every.snapshot) { [weak self] in if self?.phase == .playing { await self?.snapshot() } }
        every(Every.heartbeat) { [weak self] in await self?.beat() }
    }

    private func stopTimers() {
        for timer in timers { timer.cancel() }
        timers = []
    }

    /// Notice the game writing to its battery save, once it has finished.
    private func look() async {
        if isUploadDue { await uploadSoon() }
        guard phase == .playing, let console else { return }
        guard let save = console.battery else {
            isSaveMoving = false // not a game that saves
            return
        }
        if save.data != lastSeen?.data {
            lastSeen = save
            isSaveMoving = true
            movingLooks += 1
            if movingLooks < Sitting.restlessLooks { return }
            // Some games keep a clock in there and never hold still.
        } else if !isSaveMoving {
            return
        } else {
            isSaveMoving = false
        }
        movingLooks = 0
        await keep(save, screenshot: console.screenshot())
        await uploadSoon()
    }

    @discardableResult
    private func keep(_ save: BatterySave, screenshot: Data?) async -> String? {
        do {
            return try await sync.keep(save, screenshot: screenshot)
        } catch {
            trouble = "This TV couldn't keep your save: \(error.localizedDescription)"
            return nil
        }
    }

    private func uploadSoon() async {
        isUploadDue = Date.now.timeIntervalSince(lastUpload) < Sitting.uploadGap
        if isUploadDue { return }
        lastUpload = .now
        await upload()
    }

    private func upload() async {
        await sync.upload()
        trouble = sync.trouble
    }

    /// Freeze this exact moment, so any device can carry on from it. The save and the snapshot are taken one right after
    /// the other, with no frame in between, so they match.
    private func snapshot() async {
        // Halfway through a save, a snapshot would pin half a save in place.
        guard let console, !isSaveMoving else { return }
        let save = console.battery
        if save?.data != lastSeen?.data, save != nil { return }
        guard let moment = console.snapshot() else { return }
        let picture = console.screenshot()

        var hash: String?
        if let save { hash = await keep(save, screenshot: picture) }
        try? await sync.keep(snapshot: moment, slot: SaveKey.automatic, screenshot: picture, sramHash: hash)
        await upload()
    }

    private func beat() async {
        guard let session else { return }
        // A missed beat is fine: the server allows for several
        guard let answer = try? await server.beat(game.id, session: session, playing: phase == .playing), !answer.active, !isClosed else { return }
        self.session = nil
        stopTimers()
        console?.pause()
        phase = .away(answer.reason == "revoked" ? "This game was put back on the shelf." : "You carried on with this on \(answer.deviceName ?? "another device").")
        // Whoever has it now is waiting for exactly this.
        await snapshot()
    }

    // MARK: The menu

    func openMenu() {
        Task { await hold() }
    }

    /// Stop the game where it is, and upload that.
    func hold() async {
        guard phase == .playing else { return }
        console?.pause()
        phase = .menu
        await snapshot()
        slots = await sync.slots()
    }

    func closeMenu() {
        guard phase == .menu else { return }
        playIfPossible()
    }

    func restart() {
        console?.restart()
        closeMenu()
    }

    func save(to slot: Int) async {
        guard let console, let moment = console.snapshot() else { return }
        let picture = console.screenshot()
        var hash: String?
        // A save that's still moving isn't kept, only matched against later
        if let save = console.battery, !isSaveMoving { hash = await keep(save, screenshot: picture) }
        do {
            try await sync.keep(snapshot: moment, slot: slot, screenshot: picture, sramHash: hash)
            slots[slot] = .now
            closeMenu()
            say("Saved to slot \(slot)")
        } catch {
            trouble = error.localizedDescription
        }
        await upload()
    }

    func load(from slot: Int) async {
        let saved = try? await sync.snapshot(in: slot)
        guard let saved, console?.resume(saved.data) == true else {
            closeMenu()
            say("Slot \(slot) couldn't be opened")
            return
        }
        closeMenu()
        say("Loaded slot \(slot)")
    }

    // MARK: Leaving

    /// Leave properly: let the game finish saving, then make sure it's uploaded.
    func leave() async {
        guard !isClosed, phase != .leaving else { return }
        phase = .leaving
        stopTimers()
        // What there is of a disc stays, to go on from next time. Wait until it has really stopped, or that time may be
        // writing to the same file.
        fetching?.cancel()
        _ = await fetching?.result
        console?.pause()
        letSaveSettle()
        await snapshot()
        isClosed = true
        console?.close()
        console = nil
        if let session { try? await server.endSession(game.id, session: session) }
        onLeave()
    }

    private func letSaveSettle() {
        guard let console else { return }
        for _ in 0 ..< 8 {
            let save = console.battery
            if save?.data == lastSeen?.data, !isSaveMoving { return }
            isSaveMoving = save?.data != lastSeen?.data
            lastSeen = save
            console.runFrames(24)
        }
        // Never rests. Better a save that might be halfway through a tick than none at all.
        lastSeen = console.battery
        isSaveMoving = false
    }
}
