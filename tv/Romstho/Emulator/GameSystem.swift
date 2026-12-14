import Foundation

/// The consoles ROMSTHO plays, and the core that plays each, as the server
/// and the browser have them (app/lib/systems.ts).
enum GameSystem: String, Codable, CaseIterable {
    case gba = "GBA"
    case snes = "SNES"
    case gbc = "GBC"
    case gb = "GB"
    case psp = "PSP"

    /// The core's name. Snapshots are marked with it, so it has to be what the browser calls it.
    var core: String {
        switch self {
        case .gba: "mgba"
        case .snes: "snes9x"
        case .gbc, .gb: "gambatte"
        case .psp: "ppsspp"
        }
    }

    /// How its games' file names end.
    var ending: String {
        switch self {
        case .gba: ".gba"
        case .snes: ".sfc"
        case .gbc: ".gbc"
        case .gb: ".gb"
        case .psp: ".iso"
        }
    }

    /// Its games are far too big to have in memory.
    var isOnDisc: Bool { self == .psp }

    /// Whether its stick is something else than its arrows. On the others it does what the arrows do.
    var hasStick: Bool { self == .psp }

    /// What we'd have different from how the core comes, by the core's own names.
    var choices: [String: String] {
        switch self {
        // Twice as sharp as a PSP's own screen each way, as 3D games can be. Its screen was small, and this one isn't.
        case .psp: ["ppsspp_internal_resolution": "960x544"]
        default: [:]
        }
    }
}

/// A game as its core wants it.
enum Rom {
    /// All of it at once, in memory.
    case cartridge(Data)
    /// Far too big for that: a file, read from as the game goes along.
    case disc(URL)
}
