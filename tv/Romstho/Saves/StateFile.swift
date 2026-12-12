import Foundation

/// How a snapshot is written down: RetroArch's way, since the browser's
/// player is RetroArch inside. The word RASTATE and a version, then blocks,
/// each a four-letter name, a length and that many bytes, filled up to a
/// multiple of eight. "MEM " is the core's snapshot, and "END " the end.
///
/// RetroArch also takes a core's snapshot with nothing around it, so this does.
enum StateFile {
    private static let title = Data("RASTATE\u{1}".utf8)
    private static let snapshotBlock = Data("MEM ".utf8)
    private static let endBlock = Data("END ".utf8)

    static func wrap(_ snapshot: Data) -> Data {
        var file = title
        file += snapshotBlock
        file += withUnsafeBytes(of: UInt32(snapshot.count).littleEndian) { Data($0) }
        file += snapshot
        file += Data(count: filled(snapshot.count) - snapshot.count)
        file += endBlock
        file += Data(count: 4)
        return file
    }

    /// The core's own snapshot out of a file, or nil when the file is cut short or has none.
    static func unwrap(_ file: Data) -> Data? {
        guard file.starts(with: title) else { return file }
        var rest = file.dropFirst(title.count)
        while rest.count >= 8 {
            let name = rest.prefix(4)
            let length = rest.dropFirst(4).prefix(4).reversed().reduce(0) { $0 << 8 | Int($1) }
            rest = rest.dropFirst(8)
            guard name != endBlock, rest.count >= length else { return nil }
            if name == snapshotBlock { return Data(rest.prefix(length)) }
            rest = rest.dropFirst(filled(length))
        }
        return nil
    }

    private static func filled(_ length: Int) -> Int { (length + 7) & ~7 }
}
