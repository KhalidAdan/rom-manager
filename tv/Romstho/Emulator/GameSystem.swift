/// The consoles ROMSTHO plays, and the core that plays each, as the server
/// and the browser have them (app/lib/systems.ts).
enum GameSystem: String, Codable {
    case gba = "GBA"
    case snes = "SNES"
    case gbc = "GBC"
    case gb = "GB"

    /// The core's name. Snapshots are marked with it, so it has to be what the browser calls it.
    var core: String {
        switch self {
        case .gba: "mgba"
        case .snes: "snes9x"
        case .gbc, .gb: "gambatte"
        }
    }

    /// How its games' file names end.
    var ending: String {
        switch self {
        case .gba: ".gba"
        case .snes: ".sfc"
        case .gbc: ".gbc"
        case .gb: ".gb"
        }
    }
}
