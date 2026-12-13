import Foundation

/// What the couch shows: the shelves, and whose they are (app/routes/api.couch.ts).
struct Library: Decodable {
    struct Player: Decodable {
        let id: Int
        let name: String
    }

    let player: Player
    let shelves: [Shelf]
}

struct Shelf: Decodable, Identifiable, Equatable {
    let title: String
    let games: [Game]

    var id: String { title }
}

struct Game: Decodable, Identifiable, Hashable {
    let id: Int
    let title: String
    let system: GameSystem
    let summary: String?
    /// Where its art is on the server.
    let cover: String?
    let background: String?
    /// In someone else's hands right now, so it can't be started.
    let isOut: Bool
    let minutesPlayed: Int
}
