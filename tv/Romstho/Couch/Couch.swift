/// Where you are on the shelves.
///
/// One press is one step: down is always the next shelf, up always the one
/// above, and each shelf remembers the game you left it on. Nothing here
/// depends on what's on the screen, so a press means the same thing every
/// time. CouchView only draws what this says.
struct Couch: Equatable {
    enum Step { case up, down, left, right }

    private(set) var shelves: [Shelf] = []
    /// The shelf you're on, from the top.
    private(set) var shelf = 0
    /// Where you are, or were, on each shelf.
    private var places: [Shelf.ID: Int] = [:]

    /// The game you're on. Nil only while there are none.
    var game: Game? {
        shelves.indices.contains(shelf) ? shelves[shelf].games[place(on: shelves[shelf])] : nil
    }

    func place(on shelf: Shelf) -> Int { places[shelf.id] ?? 0 }

    /// Past the last game or shelf there's nowhere to go, so you stay where you are.
    mutating func move(_ step: Step) {
        guard shelves.indices.contains(shelf) else { return }
        let here = shelves[shelf]
        switch step {
        case .up: shelf = max(shelf - 1, 0)
        case .down: shelf = min(shelf + 1, shelves.count - 1)
        case .left: places[here.id] = max(place(on: here) - 1, 0)
        case .right: places[here.id] = min(place(on: here) + 1, here.games.count - 1)
        }
    }

    /// The library as it is now. You stay on the game you were on, wherever it has gone: what you just played moves to
    /// the front of its shelf.
    mutating func restock(_ new: [Shelf]) {
        let before = self
        shelves = new.filter { !$0.games.isEmpty }
        places = [:]
        for shelf in shelves {
            guard let old = before.shelves.first(where: { $0.id == shelf.id }) else { continue }
            let place = before.place(on: old), game = old.games[place]
            places[shelf.id] = shelf.games.firstIndex { $0.id == game.id } ?? min(place, shelf.games.count - 1)
        }
        let here = before.shelves.indices.contains(before.shelf) ? before.shelves[before.shelf].id : nil
        shelf = shelves.firstIndex { $0.id == here } ?? 0
    }
}
