import Foundation

/// Keeps one player's saves for one game in step with the server, by the same
/// rules as the browser (app/lib/saves/save-sync.ts).
///
/// Every save goes to this TV first and the server second, so a dropped
/// connection can delay one but never lose it. And none is ever overwritten:
/// the server keeps them all, and one that went its own way is asked about.
@MainActor
final class SaveSync {
    struct Conflict: Equatable {
        /// What every other device loads today.
        let server: Revision
        /// What went its own way.
        let other: Revision
    }

    /// What to start the game with.
    struct Plan {
        /// False when this is from the TV's own copies.
        var isOnline = true
        var battery: BatterySave?
        /// The snapshot to carry on from, only if it matches the battery save exactly.
        var resume: LocalSave?
        var conflict: Conflict?
        /// The other device this comes from, or nil when it was made here.
        var from: String?
    }

    /// Why saves aren't reaching the server, or nil when they are.
    private(set) var trouble: String?

    private let server: Server
    private let store: LocalSaves
    private let player: String
    private let game: Int
    private let core: String
    private var writerId = UUID().uuidString.lowercased()
    private var uploading: Task<Void, Never>?

    init(account: Account, game: Game, store: LocalSaves, device: Device = .thisTV) {
        server = account.server(on: device)
        self.store = store
        player = account.id
        self.game = game.id
        core = game.system.core
    }

    private func key(_ kind: SaveKind, _ slot: Int) -> SaveKey {
        SaveKey(player: player, game: game, kind: kind, slot: slot)
    }

    // MARK: Starting

    /// Work out what to start with. Ask again after settling a conflict.
    func prepare() async throws -> Plan {
        // Anything left over from last time goes up first, so the server's answer already accounts for it.
        await upload()

        let manifest = await fetchManifest()
        let line = manifest?.line(.battery, 0)
        if let head = line?.head, let other = line?.conflicts.first {
            return Plan(conflict: Conflict(server: head, other: other))
        }

        let battery = try await pull(.battery, 0, line?.head)
        let snapshotHead = manifest?.line(.snapshot, SaveKey.automatic)?.head
        let snapshot = try await pull(.snapshot, SaveKey.automatic, snapshotHead)
        // A snapshot carries its own copy of the battery save. Carrying on from one made before the latest in-game save
        // would quietly undo that save.
        let matches = snapshot?.core == core && snapshot?.sramHash == battery?.hash
        let used = matches ? snapshotHead : line?.head

        return Plan(
            isOnline: manifest != nil,
            battery: battery.map { BatterySave(data: $0.data, clock: $0.clock) },
            resume: matches ? snapshot : nil,
            from: used?.deviceId == server.device.id ? nil : used?.deviceName
        )
    }

    private func fetchManifest() async -> SaveManifest? {
        do {
            return try await server.saves(game)
        } catch {
            note(error)
            return nil
        }
    }

    /// The server's newest snapshot made by itself, to see when another device hands one over.
    func newestSnapshot() async throws -> Int? {
        try await server.saves(game).line(.snapshot, SaveKey.automatic)?.head?.id
    }

    /// Bring this TV's copy up to the server's, unless it has something the server doesn't.
    private func pull(_ kind: SaveKind, _ slot: Int, _ head: Revision?) async throws -> LocalSave? {
        let key = key(kind, slot)
        let local = await store.save(key)
        if let local, local.isWaiting {
            // Still the same sitting, as far as the server is concerned, until it's uploaded
            writerId = local.writerId
            return local
        }
        guard let head else { return local }
        if local?.hash == head.hash {
            return try await store.update(key) { current in
                var current = current
                current?.baseId = head.id
                return current
            }
        }

        let content: (data: Data, clock: Data?)
        do {
            content = try await server.download(head)
        } catch {
            note(error)
            return local
        }
        let save = LocalSave(
            key: key, data: content.data, clock: content.clock, hash: head.hash, core: head.core, sramHash: head.sramHash,
            capturedAt: head.capturedAt, baseId: head.id, writerId: writerId, isWaiting: false
        )
        // Unless a save was made here while that was downloading
        return try await store.update(key) { $0?.isWaiting == true ? nil : save }
    }

    // MARK: Saving

    /// The game wrote to its battery save. Answers the hash of what's now kept, or nil when there was nothing worth it.
    @discardableResult
    func keep(_ battery: BatterySave, screenshot: Data?) async throws -> String? {
        let current = await store.save(key(.battery, 0))
        if battery.data.isBlankCartridge { return current?.hash }
        return try await keep(.battery, 0, battery.data, clock: battery.clock, screenshot: screenshot, sramHash: nil)
    }

    func keep(snapshot: Data, slot: Int, screenshot: Data?, sramHash: String?) async throws {
        try await keep(.snapshot, slot, snapshot, clock: nil, screenshot: screenshot, sramHash: sramHash)
    }

    @discardableResult
    private func keep(_ kind: SaveKind, _ slot: Int, _ data: Data, clock: Data?, screenshot: Data?, sramHash: String?) async throws -> String {
        let key = key(kind, slot), hash = data.sha256, now = Date.now.formatted(.iso8601), core = core, writerId = writerId
        try await store.update(key) { current in
            if current?.hash == hash { return nil }
            return LocalSave(
                key: key, data: data, clock: clock, screenshot: screenshot, hash: hash, core: core, sramHash: sramHash,
                capturedAt: now, baseId: current?.baseId, writerId: writerId, isWaiting: true
            )
        }
        return hash
    }

    /// The newest snapshot in a slot, from whichever device made it. Nil when there's none this core can open.
    func snapshot(in slot: Int) async throws -> LocalSave? {
        let manifest = await fetchManifest()
        let snapshot = try await pull(.snapshot, slot, manifest?.line(.snapshot, slot)?.head)
        return snapshot?.core == core ? snapshot : nil
    }

    /// When each slot was last saved to, here or on another device.
    func slots() async -> [Int: Date] {
        let manifest = await fetchManifest()
        var slots: [Int: Date] = [:]
        for slot in SaveKey.slots {
            let local = await store.save(key(.snapshot, slot))
            let newest = local?.isWaiting == true ? local?.capturedAt : manifest?.line(.snapshot, slot)?.head?.capturedAt ?? local?.capturedAt
            slots[slot] = newest.flatMap(Date.init(saved:))
        }
        return slots
    }

    // MARK: Uploading

    /// Send everything this game has waiting, one after another. Never fails: see `trouble`.
    func upload() async {
        let before = uploading
        let mine = Task {
            await before?.value
            await uploadWaiting()
        }
        uploading = mine
        await mine.value
    }

    private func uploadWaiting() async {
        let waiting = await store.waiting(for: player)
            .filter { $0.key.game == game }
            // Battery saves first: they're what matters if the connection drops.
            .sorted { $0.key.kind.rawValue < $1.key.kind.rawValue }
        guard !waiting.isEmpty else { return }
        do {
            for save in waiting { try await SaveSync.upload(save, to: server, from: store) }
            trouble = nil
        } catch {
            note(error)
        }
    }

    /// Upload one save and write down the server's answer, allowing for another having been made meanwhile.
    private static func upload(_ save: LocalSave, to server: Server, from store: LocalSaves) async throws {
        let answer = try await server.upload(save)
        try await store.update(save.key) { latest in
            var latest = latest ?? save
            // Later uploads build on wherever this one landed. "Behind" landed nowhere: the game is still running the old
            // save, and claiming it came from the newer one would let its next save replace that unasked.
            if answer.outcome != .behind { latest.baseId = (answer.branch ?? answer.head).id }
            latest.isWaiting = latest.hash != save.hash
            return latest
        }
    }

    /// Send whatever any of a player's games left waiting, when the app opens.
    static func uploadEverything(for account: Account, from store: LocalSaves) async {
        for save in await store.waiting(for: account.id) {
            do {
                try await upload(save, to: account.server(), from: store)
            } catch is Server.Refused {
                // One bad save mustn't hold up the rest
                continue
            } catch {
                return
            }
        }
    }

    private func note(_ error: Error) {
        trouble = error.localizedDescription
    }

    // MARK: Conflicts

    func settle(_ conflict: Conflict, keepOther: Bool) async throws {
        if keepOther {
            try await server.restore(conflict.other.id)
        } else {
            try await server.dismiss(conflict.other.id)
        }
    }
}

extension Date {
    /// A time as a save carries it, with or without thousandths of a second.
    init?(saved: String) {
        guard let date = (try? Date(saved, strategy: .iso8601)) ?? (try? Date(saved, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))) else { return nil }
        self = date
    }
}
