import Foundation
import zlib

/// A PSP game saves files to a memory stick, where a cartridge has one block of
/// memory. Everything else here works on one block, so the files travel as
/// one: a plain zip. It's made byte for byte as the browser makes it
/// (app/lib/player/memory-stick.ts), because that's how a save is recognised as
/// unchanged.
struct MemoryStick {
    struct NotOne: LocalizedError {
        var errorDescription: String? { "Your save for this game can't be read. An older one may be in its history, in your browser." }
    }

    struct File: Equatable {
        var path: String
        var data: Data
        var changedAt: Date
    }

    private static let fileMark: UInt32 = 0x0403_4B50
    private static let listingMark: UInt32 = 0x0201_4B50
    private static let endMark: UInt32 = 0x0605_4B50

    /// What the PSP sees as its memory stick.
    let folder: URL
    /// Where games put their saves on it.
    private var saves: URL { folder.appending(path: "PSP/SAVEDATA") }

    /// There's only ever one game running, so one will do. It's wiped first: nobody gets to see another's saves.
    init(folder: URL = .cachesDirectory.appending(path: "memory-stick"), holding save: BatterySave?) throws {
        self.folder = folder
        try? FileManager.default.removeItem(at: folder)
        try FileManager.default.createDirectory(at: saves, withIntermediateDirectories: true)
        guard let save else { return }
        for file in try MemoryStick.unpack(save.data) {
            let place = saves.appending(path: file.path)
            try FileManager.default.createDirectory(at: place.deletingLastPathComponent(), withIntermediateDirectories: true)
            try file.data.write(to: place)
            // Games list saves by date, and offer the newest first
            try FileManager.default.setAttributes([.modificationDate: file.changedAt], ofItemAtPath: place.path)
        }
    }

    /// Everything saved on it, or nil until the game has saved something.
    var save: BatterySave? {
        let here = FileManager.default.enumerator(atPath: saves.path)
        var files: [File] = []
        while let path = here?.nextObject() as? String {
            guard here?.fileAttributes?[.type] as? FileAttributeType == .typeRegular,
                  let changedAt = here?.fileAttributes?[.modificationDate] as? Date,
                  let data = try? Data(contentsOf: saves.appending(path: path)) else { continue }
            files.append(File(path: path, data: data, changedAt: changedAt))
        }
        return files.isEmpty ? nil : BatterySave(data: MemoryStick.pack(files), clock: nil)
    }

    // MARK: The zip

    static func pack(_ files: [File]) -> Data {
        var zip = Data(), listing = Data()
        // In the order JavaScript would put them
        for file in files.sorted(by: { $0.path.utf16.lexicographicallyPrecedes($1.path.utf16) }) {
            let name = Data(file.path.utf8)
            // What a file's own header and its line in the listing share
            var about = Data()
            about.add(UInt16(20)) // any unzip since 1993 will do
            about.add(UInt16(0x0800)) // the name is UTF-8
            about.add(UInt16(0)) // not compressed
            about.add(zipTime(file.changedAt))
            about.add(checksum(file.data))
            about.add(UInt32(file.data.count))
            about.add(UInt32(file.data.count))
            about.add(UInt16(name.count))
            about.add(UInt16(0))

            listing.add(listingMark)
            listing.add(UInt16(20))
            listing += about + Data(count: 10)
            listing.add(UInt32(zip.count))
            listing += name

            zip.add(fileMark)
            zip += about + name + file.data
        }
        let start = zip.count
        zip += listing
        zip.add(endMark)
        zip.add(UInt32(0))
        zip.add(UInt16(files.count))
        zip.add(UInt16(files.count))
        zip.add(UInt32(listing.count))
        zip.add(UInt32(start))
        zip.add(UInt16(0))
        return zip
    }

    /// Only reads what `pack` made, here or in the browser: a zip from elsewhere may be compressed.
    static func unpack(_ zip: Data) throws -> [File] {
        var files: [File] = []
        var rest = zip[...]
        while try rest.take(UInt32.self) == fileMark {
            _ = try rest.take(UInt32.self) // versions, and that the name is UTF-8
            let compression = try rest.take(UInt16.self), time = try rest.take(UInt32.self), sum = try rest.take(UInt32.self)
            let size = try rest.take(UInt32.self)
            _ = try rest.take(UInt32.self) // the same size again, as it isn't compressed
            let nameLength = try rest.take(UInt16.self), extra = try rest.take(UInt16.self)
            let path = String(decoding: try rest.take(Int(nameLength)), as: UTF8.self)
            _ = try rest.take(Int(extra))
            let data = Data(try rest.take(Int(size)))
            guard compression == 0, checksum(data) == sum, staysOnTheStick(path) else { throw NotOne() }
            files.append(File(path: path, data: data, changedAt: date(zipTime: time)))
        }
        guard !files.isEmpty else { throw NotOne() }
        return files
    }

    /// Someone can upload one of these, so its names could say anything.
    private static func staysOnTheStick(_ path: String) -> Bool {
        !path.contains("\\") && path.split(separator: "/", omittingEmptySubsequences: false).allSatisfy { !["", ".", ".."].contains($0) }
    }

    private static func checksum(_ data: Data) -> UInt32 {
        data.withUnsafeBytes { UInt32(crc32_z(0, $0.bindMemory(to: Bytef.self).baseAddress, $0.count)) }
    }

    /// Zips count in two-second steps from 1980. UTC, so a save means the same moment wherever it's unpacked.
    private static let calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        return calendar
    }()

    private static func zipTime(_ date: Date) -> UInt32 {
        let at = calendar.dateComponents([.year, .month, .day, .hour, .minute, .second], from: date)
        let day = max(0, at.year! - 1980) << 9 | at.month! << 5 | at.day!
        return UInt32(day << 16 | at.hour! << 11 | at.minute! << 5 | at.second! >> 1)
    }

    private static func date(zipTime stamp: UInt32) -> Date {
        let stamp = Int(stamp), day = stamp >> 16
        return calendar.date(from: DateComponents(
            year: day >> 9 + 1980, month: day >> 5 & 15, day: day & 31,
            hour: stamp >> 11 & 31, minute: stamp >> 5 & 63, second: (stamp & 31) * 2
        )) ?? .distantPast
    }
}

private extension Data {
    /// Numbers go the PSP's way around, and the zip's: the small end first.
    mutating func add<Number: FixedWidthInteger>(_ number: Number) {
        Swift.withUnsafeBytes(of: number.littleEndian) { append(contentsOf: $0) }
    }

    mutating func take(_ count: Int) throws -> Data {
        guard self.count >= count else { throw MemoryStick.NotOne() }
        defer { removeFirst(count) }
        return prefix(count)
    }

    mutating func take<Number: FixedWidthInteger>(_: Number.Type) throws -> Number {
        try take(MemoryLayout<Number>.size).reversed().reduce(0) { $0 << 8 | Number($1) }
    }
}
