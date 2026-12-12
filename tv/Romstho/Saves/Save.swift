import CryptoKit
import Foundation
import zlib

/// What the server holds for one game (app/lib/saves/types.ts).
struct SaveManifest: Decodable {
    var lines: [Line]

    struct Line: Decodable {
        let kind: SaveKind
        let slot: Int
        /// The one every device loads.
        let head: Revision?
        /// Saves that went their own way, waiting for someone to choose.
        let conflicts: [Revision]
    }

    func line(_ kind: SaveKind, _ slot: Int) -> Line? {
        lines.first { $0.kind == kind && $0.slot == slot }
    }
}

enum SaveKind: String, Codable {
    /// The cartridge's battery save: what the game itself saves.
    case battery = "SRAM"
    /// A snapshot of one exact moment.
    case snapshot = "STATE"
}

struct Revision: Decodable, Equatable {
    let id: Int
    let hash: String
    let core: String
    let sramHash: String?
    let deviceId: String
    let deviceName: String
    let capturedAt: String
    let hasRtc: Bool
}

/// The server's answer to an upload.
struct Upload: Decodable {
    enum Outcome: String, Decodable {
        /// It's now the one every device loads.
        case committed
        /// The server already had exactly this.
        case unchanged
        /// The server has moved on and already contains this.
        case behind
        /// Kept beside the others, waiting for someone to choose.
        case conflict
    }

    let outcome: Outcome
    let head: Revision
    let branch: Revision?
}

/// Which save: one player's, for one game. A game has one battery save, and
/// snapshots in slots, where slot 0 is the one made by itself.
struct SaveKey: Codable, Hashable {
    static let automatic = 0
    static let slots = 1 ... 4

    var player: String
    var game: Int
    var kind: SaveKind
    var slot: Int
}

/// A save as this TV keeps it, with what the server needs to place it in its history.
struct LocalSave: Codable, Equatable {
    var key: SaveKey
    var data: Data
    var clock: Data?
    var screenshot: Data?
    var hash: String
    var core: String
    /// For a snapshot: the battery save inside it.
    var sramHash: String?
    var capturedAt: String
    /// The server's save this one was made from.
    var baseId: Int?
    /// One sitting on one device, so the server recognises an upload sent twice.
    var writerId: String
    /// Not uploaded yet.
    var isWaiting: Bool
}

extension Data {
    var sha256: String { SHA256.hash(data: self).map { String(format: "%02x", $0) }.joined() }

    /// Fresh cartridge memory is one repeated byte (0xFF or 0x00). A core that failed to pick up its save looks exactly
    /// like this, so a blank must never replace real progress.
    var isBlankCartridge: Bool {
        guard let first else { return true }
        return (first == 0xFF || first == 0) && allSatisfy { $0 == first }
    }
}

/// Saves travel compressed.
enum Gzip {
    struct Failed: Error {}

    static func compress(_ data: Data) throws -> Data {
        var stream = z_stream()
        // 31 is the largest window, 15, and 16 more for gzip's own header around it
        guard deflateInit2_(&stream, Z_DEFAULT_COMPRESSION, Z_DEFLATED, 31, 8, Z_DEFAULT_STRATEGY, ZLIB_VERSION, Int32(MemoryLayout<z_stream>.size)) == Z_OK else { throw Failed() }
        defer { deflateEnd(&stream) }

        var made = Data(count: Int(deflateBound(&stream, UInt(data.count))))
        let result = data.withUnsafeBytes { from in
            made.withUnsafeMutableBytes { to in
                stream.next_in = UnsafeMutablePointer(mutating: from.bindMemory(to: Bytef.self).baseAddress)
                stream.avail_in = uInt(from.count)
                stream.next_out = to.bindMemory(to: Bytef.self).baseAddress
                stream.avail_out = uInt(to.count)
                return deflate(&stream, Z_FINISH)
            }
        }
        guard result == Z_STREAM_END else { throw Failed() }
        return made.prefix(Int(stream.total_out))
    }
}
