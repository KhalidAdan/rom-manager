import Foundation

/// Saves on this TV, so one is safe the moment it's made, whether or not the
/// server can be reached.
///
/// tvOS gives an app nowhere to keep files for good: these are in its caches,
/// which may be emptied while the app is closed and the TV is short of room.
/// So this is where saves wait to be uploaded, not where they live.
actor LocalSaves {
    private let folder: URL

    init(folder: URL = .cachesDirectory.appending(path: "saves")) {
        self.folder = folder
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    func save(_ key: SaveKey) -> LocalSave? {
        read(place(key))
    }

    /// Change a save in one step. Answering nil leaves it as it was; either way, the save as it now is comes back.
    @discardableResult
    func update(_ key: SaveKey, _ change: (LocalSave?) -> LocalSave?) throws -> LocalSave? {
        let current = read(place(key))
        guard let changed = change(current) else { return current }
        let encoder = PropertyListEncoder()
        encoder.outputFormat = .binary
        try encoder.encode(changed).write(to: place(key), options: .atomic)
        return changed
    }

    /// A player's saves the server doesn't have yet.
    func waiting(for player: String) -> [LocalSave] {
        let files = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []
        return files.compactMap(read).filter { $0.isWaiting && $0.key.player == player }
    }

    private func read(_ file: URL) -> LocalSave? {
        guard let data = try? Data(contentsOf: file) else { return nil }
        return try? PropertyListDecoder().decode(LocalSave.self, from: data)
    }

    private func place(_ key: SaveKey) -> URL {
        // The player is an address and a number, which a file name can't be
        let name = "\(Data(key.player.utf8).sha256.prefix(16))-\(key.game)-\(key.kind.rawValue)-\(key.slot)"
        return folder.appending(path: "\(name).save")
    }
}
