import Foundation

/// One emulator core with one game in it: mGBA, Gambatte or Snes9x, the same
/// three the browser plays with, at the same versions (tv/build-cores.sh).
///
/// They all speak libretro (libretro.h): plain C functions that take no word
/// of who is calling, so a core can only be asked about one game at a time.
/// `Core.running` is that one, and closing it makes room for the next.
final class Core {
    enum Problem: LocalizedError {
        case missing(String)
        case refused

        var errorDescription: String? {
            switch self {
            case .missing(let name): "The \(name) emulator isn't in this app."
            case .refused: "The emulator couldn't read this game."
            }
        }
    }

    /// One frame as the core drew it.
    struct Picture {
        enum Colours { case rgb565, rgb555, rgb888 }

        var pixels: Data
        var width: Int
        var height: Int
        var bytesPerRow: Int
        var colours: Colours
    }

    /// The last frame drawn. A core that has nothing new to show leaves it as it is.
    private(set) var picture: Picture?
    /// How wide the picture should look for its height, which isn't always its pixels: a SNES drew for a 4:3 TV.
    private(set) var aspect = 4.0 / 3
    private(set) var framesPerSecond = 60.0
    private(set) var samplesPerSecond = 32_768.0

    /// Sound since the last frame: left and right in turn.
    var heard: (UnsafeBufferPointer<Int16>) -> Void = { _ in }
    /// Whether a player is holding a button, by libretro's numbers for them.
    var holds: (_ player: Int, _ button: Int) -> Bool = { _, _ in false }

    fileprivate static var running: Core?

    private let library: UnsafeMutableRawPointer
    private let calls: Calls
    /// The game's bytes, which the core reads from for as long as it runs.
    private let rom: UnsafeMutableRawBufferPointer
    private var colours = Picture.Colours.rgb555

    init(_ system: GameSystem, rom game: Data) throws {
        Core.running?.close()

        let name = system.core
        let path = Bundle.main.privateFrameworksURL?.appending(path: "\(name).framework/\(name)").path ?? ""
        guard let library = dlopen(path, RTLD_NOW | RTLD_LOCAL) else { throw Problem.missing(name) }
        self.library = library
        calls = try Calls(library)
        rom = .allocate(byteCount: game.count, alignment: 16)
        game.copyBytes(to: rom)

        Core.running = self
        calls.setEnvironment(answerCore)
        calls.setVideo { pixels, width, height, pitch in
            Core.running?.drew(pixels, width: Int(width), height: Int(height), bytesPerRow: pitch)
        }
        calls.setSample { left, right in
            withUnsafeTemporaryAllocation(of: Int16.self, capacity: 2) { pair in
                pair[0] = left
                pair[1] = right
                Core.running?.heard(UnsafeBufferPointer(pair))
            }
        }
        calls.setSamples { samples, frames in
            if let samples { Core.running?.heard(UnsafeBufferPointer(start: samples, count: frames * 2)) }
            return frames
        }
        calls.setPoll {}
        calls.setInput { player, device, _, button in
            guard device == RETRO_DEVICE_JOYPAD, let core = Core.running else { return 0 }
            return core.holds(Int(player), Int(button)) ? 1 : 0
        }
        calls.start()

        // The name is never opened, only its ending looked at: that's how mGBA tells a GBA game from a GBC one.
        let loaded = "game\(system.ending)".withCString { path in
            var info = retro_game_info(path: path, data: rom.baseAddress, size: rom.count, meta: nil)
            return calls.load(&info)
        }
        guard loaded else {
            close()
            throw Problem.refused
        }
        for player in 0 ..< 2 { calls.setController(UInt32(player), UInt32(RETRO_DEVICE_JOYPAD)) }

        var about = retro_system_av_info()
        calls.describe(&about)
        framesPerSecond = about.timing.fps
        samplesPerSecond = about.timing.sample_rate
        let shape = about.geometry
        aspect = shape.aspect_ratio > 0 ? Double(shape.aspect_ratio) : Double(shape.base_width) / Double(shape.base_height)
    }

    /// Whether this is still the game in the core. Once it isn't, there's nothing to run, read or write, so nothing happens.
    private var isOpen: Bool { Core.running === self }

    /// Run the game for one frame of its own time.
    func runFrame() {
        if isOpen { calls.run() }
    }

    func restart() {
        if isOpen { calls.reset() }
    }

    /// Done with this game.
    func close() {
        guard isOpen else { return }
        calls.unload()
        calls.stop()
        Core.running = nil
        rom.deallocate()
        dlclose(library)
    }

    // MARK: The battery save

    /// What the game keeps when it's switched off, or nil for a game that keeps nothing.
    var battery: BatterySave? {
        get {
            guard let data = memory(RETRO_MEMORY_SAVE_RAM) else { return nil }
            return BatterySave(data: data, clock: memory(RETRO_MEMORY_RTC))
        }
        // Put in before the first frame, as if it had been in the cartridge all along.
        set {
            fill(RETRO_MEMORY_SAVE_RAM, with: newValue?.data)
            fill(RETRO_MEMORY_RTC, with: newValue?.clock)
        }
    }

    private func memory(_ kind: Int32) -> Data? {
        guard isOpen else { return nil }
        let size = calls.memorySize(UInt32(kind))
        guard size > 0, let bytes = calls.memory(UInt32(kind)) else { return nil }
        return Data(bytes: bytes, count: size)
    }

    private func fill(_ kind: Int32, with data: Data?) {
        guard isOpen else { return }
        let size = calls.memorySize(UInt32(kind))
        guard let data, size > 0, let bytes = calls.memory(UInt32(kind)) else { return }
        data.copyBytes(to: UnsafeMutableRawBufferPointer(start: bytes, count: size), count: min(size, data.count))
    }

    // MARK: Snapshots

    /// This exact moment, to carry on from later, here or in the browser.
    func snapshot() -> Data? {
        guard isOpen else { return nil }
        var data = Data(count: calls.snapshotSize())
        let worked = data.withUnsafeMutableBytes { calls.takeSnapshot($0.baseAddress, $0.count) }
        return worked ? data : nil
    }

    /// Carry on from a snapshot. False when the core can't make sense of it, and the game goes on as it was.
    @discardableResult
    func resume(_ snapshot: Data) -> Bool {
        isOpen && snapshot.withUnsafeBytes { calls.resumeSnapshot($0.baseAddress, $0.count) }
    }

    // MARK: What the core says back

    private func drew(_ pixels: UnsafeRawPointer?, width: Int, height: Int, bytesPerRow: Int) {
        // No pixels means the same picture again
        guard let pixels else { return }
        picture = Picture(pixels: Data(bytes: pixels, count: bytesPerRow * height), width: width, height: height, bytesPerRow: bytesPerRow, colours: colours)
    }

    /// The core asking what it may do. Anything not answered, it does without.
    fileprivate func answer(_ question: Int32, _ data: UnsafeMutableRawPointer?) -> Bool {
        switch question {
        case RETRO_ENVIRONMENT_SET_PIXEL_FORMAT:
            switch data?.load(as: retro_pixel_format.self) {
            case RETRO_PIXEL_FORMAT_XRGB8888: colours = .rgb888
            case RETRO_PIXEL_FORMAT_RGB565: colours = .rgb565
            default: colours = .rgb555
            }
            return true
        case RETRO_ENVIRONMENT_GET_CAN_DUPE:
            data?.storeBytes(of: true, as: Bool.self)
            return true
        default:
            return false
        }
    }
}

/// Asked from the moment a core is opened, before it has a game.
private func answerCore(_ question: UInt32, _ data: UnsafeMutableRawPointer?) -> Bool {
    Core.running?.answer(Int32(bitPattern: question), data) ?? false
}

/// What the game's battery keeps, and the Game Boy's clock that some cartridges had beside it.
struct BatterySave: Equatable {
    var data: Data
    var clock: Data?
}

/// A core's functions, found by name in its library. Each core has the same ones, so they can't be linked the usual way.
private struct Calls {
    let setEnvironment: @convention(c) (@convention(c) (UInt32, UnsafeMutableRawPointer?) -> Bool) -> Void
    let setVideo: @convention(c) (@convention(c) (UnsafeRawPointer?, UInt32, UInt32, Int) -> Void) -> Void
    let setSample: @convention(c) (@convention(c) (Int16, Int16) -> Void) -> Void
    let setSamples: @convention(c) (@convention(c) (UnsafePointer<Int16>?, Int) -> Int) -> Void
    let setPoll: @convention(c) (@convention(c) () -> Void) -> Void
    let setInput: @convention(c) (@convention(c) (UInt32, UInt32, UInt32, UInt32) -> Int16) -> Void
    let setController: @convention(c) (UInt32, UInt32) -> Void
    let start: @convention(c) () -> Void
    let stop: @convention(c) () -> Void
    let load: @convention(c) (UnsafePointer<retro_game_info>) -> Bool
    let unload: @convention(c) () -> Void
    let describe: @convention(c) (UnsafeMutablePointer<retro_system_av_info>) -> Void
    let run: @convention(c) () -> Void
    let reset: @convention(c) () -> Void
    let memory: @convention(c) (UInt32) -> UnsafeMutableRawPointer?
    let memorySize: @convention(c) (UInt32) -> Int
    let snapshotSize: @convention(c) () -> Int
    let takeSnapshot: @convention(c) (UnsafeMutableRawPointer?, Int) -> Bool
    let resumeSnapshot: @convention(c) (UnsafeRawPointer?, Int) -> Bool

    init(_ library: UnsafeMutableRawPointer) throws {
        func find<Function>(_ name: String) throws -> Function {
            guard let function = dlsym(library, "retro_\(name)") else { throw Core.Problem.missing(name) }
            return unsafeBitCast(function, to: Function.self)
        }
        setEnvironment = try find("set_environment")
        setVideo = try find("set_video_refresh")
        setSample = try find("set_audio_sample")
        setSamples = try find("set_audio_sample_batch")
        setPoll = try find("set_input_poll")
        setInput = try find("set_input_state")
        setController = try find("set_controller_port_device")
        start = try find("init")
        stop = try find("deinit")
        load = try find("load_game")
        unload = try find("unload_game")
        describe = try find("get_system_av_info")
        run = try find("run")
        reset = try find("reset")
        memory = try find("get_memory_data")
        memorySize = try find("get_memory_size")
        snapshotSize = try find("serialize_size")
        takeSnapshot = try find("serialize")
        resumeSnapshot = try find("unserialize")
    }
}
