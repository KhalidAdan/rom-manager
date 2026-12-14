import Foundation

/// Games fetched from the server, kept for next time. A game's bytes never
/// change, so one that's here is right.
struct RomStore {
    /// They're a gigabyte or so each, so only the last few.
    static let discsKept = 3
    /// How often to ask for a piece of a disc before giving up on it.
    private static let tries = 4

    var folder = URL.cachesDirectory.appending(path: "games")

    /// - Parameter progress: how many bytes of a disc there are, and how many there will be.
    func rom(_ game: Game, from server: Server, progress: @escaping @MainActor (Int, Int) -> Void = { _, _ in }) async throws -> Rom {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let file = folder.appending(path: "\(Data(server.address.absoluteString.utf8).sha256.prefix(16))-\(game.id)")
        if game.system.isOnDisc {
            return try await .disc(disc(game.id, at: file.appendingPathExtension("iso"), from: server, progress: progress))
        }
        if let data = try? Data(contentsOf: file) { return .cartridge(data) }
        let data = try await server.rom(game.id)
        try? data.write(to: file, options: .atomic)
        return .cartridge(data)
    }

    /// A disc goes straight into a file, a piece at a time, and only gets its name once it's whole. One that was cut off
    /// goes on from where it was.
    private func disc(_ game: Int, at file: URL, from server: Server, progress: @escaping @MainActor (Int, Int) -> Void) async throws -> URL {
        if FileManager.default.fileExists(atPath: file.path) {
            try? FileManager.default.setAttributes([.modificationDate: Date.now], ofItemAtPath: file.path)
            return file
        }
        let unfinished = file.appendingPathExtension("part")
        makeRoom(butKeep: unfinished)
        if !FileManager.default.fileExists(atPath: unfinished.path) { try Data().write(to: unfinished) }
        let writer = try FileHandle(forWritingTo: unfinished)
        defer { try? writer.close() }

        var bytes = Int(try writer.seekToEnd()), size = Int.max
        while bytes < size {
            let piece: (data: Data, size: Int)
            do {
                piece = try await nextPiece(of: game, from: bytes, on: server)
            } catch let refused as Server.Refused where refused.status == 416 && bytes > 0 {
                // There's nothing after what we have, so it isn't a beginning of this disc
                try writer.truncate(atOffset: 0)
                bytes = 0
                continue
            }
            try writer.write(contentsOf: piece.data)
            bytes += piece.data.count
            size = piece.size
            await progress(bytes, size)
        }
        try FileManager.default.moveItem(at: unfinished, to: file)
        return file
    }

    private func nextPiece(of game: Int, from start: Int, on server: Server) async throws -> (data: Data, size: Int) {
        for wait in 1 ..< RomStore.tries {
            do {
                return try await server.piece(of: game, from: start)
            } catch is Server.Unreachable {
                // Out of a hundred pieces, one may well go wrong
                try await Task.sleep(for: .seconds(wait))
            }
        }
        return try await server.piece(of: game, from: start)
    }

    /// For one more disc: the ones played longest ago go, and whatever was never finished.
    private func makeRoom(butKeep unfinished: URL) {
        let files = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.contentModificationDateKey])) ?? []
        for part in files where part.pathExtension == "part" && part.lastPathComponent != unfinished.lastPathComponent {
            try? FileManager.default.removeItem(at: part)
        }
        func played(_ disc: URL) -> Date { (try? disc.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast }
        let discs = files.filter { $0.pathExtension == "iso" }.sorted { played($0) > played($1) }
        for disc in discs.dropFirst(RomStore.discsKept - 1) { try? FileManager.default.removeItem(at: disc) }
    }
}
