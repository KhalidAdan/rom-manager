import Foundation
import IOSurface

/// One emulator core with one game in it: mGBA, Gambatte, Snes9x or PPSSPP, the
/// same ones the browser plays with, at the same versions (tv/build-cores.sh).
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

        enum Paint {
            /// Worked out by the processor, a pixel at a time.
            case pixels(Data, bytesPerRow: Int, colours: Colours)
            /// Drawn by the graphics chip, and still in its hands.
            case surface(IOSurfaceRef)
        }

        var paint: Paint
        var width: Int
        var height: Int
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
    /// How far a player leans the stick, from -1 to 1 each way. Up and right are more.
    var leans: (_ player: Int) -> SIMD2<Float> = { _ in .zero }

    fileprivate static var running: Core?

    private let library: UnsafeMutableRawPointer
    private let calls: Calls
    /// A cartridge's bytes, which the core reads from for as long as it runs. A disc is read from its file.
    private let cartridge: UnsafeMutableRawBufferPointer?
    private var colours = Picture.Colours.rgb555

    /// For a core that draws with the graphics chip: how it asked to, and what it draws on.
    private var drawing: retro_hw_render_callback?
    private var canvas: Canvas?
    /// Pictures still to be kept to ourselves, because they come out wrong.
    private var spoiled = 0
    /// Whether it has made any sound, even silence. Only a machine that is up and running does.
    private var isUp = false
    private var hasGivenUp = false

    /// What the core leaves for people to choose, and what it gets.
    private var choices: [String: CString] = [:]
    private let folders: (system: CString, saves: CString)
    /// Where a PSP's game saves. A cartridge's keeps its save in the core's memory.
    private let stick: MemoryStick?

    /// - Parameter battery: what the game saved before, put in as if it had been there all along.
    init(_ system: GameSystem, rom: Rom, battery saved: BatterySave? = nil) throws {
        Core.running?.close()

        let name = system.core
        let path = Bundle.main.privateFrameworksURL?.appending(path: "\(name).framework/\(name)").path ?? ""
        guard let library = dlopen(path, RTLD_NOW | RTLD_LOCAL) else { throw Problem.missing(name) }
        self.library = library
        calls = try Calls(library)
        let game: CString
        switch rom {
        case .cartridge(let bytes):
            let copy = UnsafeMutableRawBufferPointer.allocate(byteCount: bytes.count, alignment: 16)
            bytes.copyBytes(to: copy)
            cartridge = copy
            // Never opened, only its ending looked at: that's how mGBA tells a GBA game from a GBC one
            game = CString("game\(system.ending)")
            stick = nil
        case .disc(let file):
            cartridge = nil
            game = CString(file.path)
            stick = try MemoryStick(holding: saved)
        }
        folders = (CString(Bundle.main.resourcePath ?? ""), CString(stick?.folder.path ?? ""))
        choices = system.choices.mapValues(CString.init)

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
            Core.running?.isUp = true
            if let samples { Core.running?.heard(UnsafeBufferPointer(start: samples, count: frames * 2)) }
            return frames
        }
        calls.setPoll {}
        calls.setInput { player, device, stick, button in
            guard let core = Core.running else { return 0 }
            switch Int32(device) {
            case RETRO_DEVICE_JOYPAD:
                return core.holds(Int(player), Int(button)) ? 1 : 0
            case RETRO_DEVICE_ANALOG where Int32(stick) == RETRO_DEVICE_INDEX_ANALOG_LEFT:
                let lean = core.leans(Int(player))
                // Down is more to a core, and up is more to Apple
                return Int16((Int32(button) == RETRO_DEVICE_ID_ANALOG_X ? lean.x : -lean.y) * Float(Int16.max))
            default:
                return 0
            }
        }
        calls.start()

        var info = retro_game_info(path: game.pointer, data: cartridge?.baseAddress, size: cartridge?.count ?? 0, meta: nil)
        guard calls.load(&info) else {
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
        if stick == nil {
            fill(RETRO_MEMORY_SAVE_RAM, with: saved?.data)
            fill(RETRO_MEMORY_RTC, with: saved?.clock)
        }
        if drawing != nil { try switchOn(width: Int(shape.base_width), height: Int(shape.base_height)) }
    }

    /// Give a core that draws with the graphics chip something to draw on, and wait for its machine. A PSP gets itself
    /// ready on a thread of its own, and until then there's no game to run, nor to take a snapshot of.
    private func switchOn(width: Int, height: Int) throws {
        canvas = Canvas(width: width, height: height)
        guard canvas != nil else {
            drawing = nil
            close()
            throw Problem.refused
        }
        drawing?.context_reset?()
        let patience = Date.now + 15
        while !isUp, !hasGivenUp, .now < patience {
            calls.run()
            usleep(1000)
        }
        guard isUp else {
            close()
            throw Problem.refused
        }
    }

    /// Whether this is still the game in the core. Once it isn't, there's nothing to run, read or write, so nothing happens.
    private var isOpen: Bool { Core.running === self }

    /// Run the game for one frame of its own time.
    func runFrame() {
        guard isOpen else { return }
        canvas?.use()
        calls.run()
    }

    func restart() {
        guard isOpen else { return }
        canvas?.use()
        calls.reset()
    }

    /// Done with this game.
    func close() {
        guard isOpen else { return }
        canvas?.use()
        if canvas != nil { drawing?.context_destroy?() }
        calls.unload()
        calls.stop()
        canvas = nil
        Core.running = nil
        cartridge?.deallocate()
        dlclose(library)
    }

    // MARK: The battery save

    /// What the game keeps when it's switched off, or nil for a game that keeps nothing.
    var battery: BatterySave? {
        if let stick { return stick.save }
        guard let data = memory(RETRO_MEMORY_SAVE_RAM) else { return nil }
        return BatterySave(data: data, clock: memory(RETRO_MEMORY_RTC))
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
        canvas?.use()
        var data = Data(count: calls.snapshotSize())
        let worked = data.withUnsafeMutableBytes { calls.takeSnapshot($0.baseAddress, $0.count) }
        return worked ? data : nil
    }

    /// Carry on from a snapshot. False when the core can't make sense of it, and the game goes on as it was.
    @discardableResult
    func resume(_ snapshot: Data) -> Bool {
        guard isOpen else { return false }
        canvas?.use()
        let worked = snapshot.withUnsafeBytes { calls.resumeSnapshot($0.baseAddress, $0.count) }
        // A PSP is caught halfway through drawing something, and has lost the half it had.
        if worked, canvas != nil { spoiled = 4 }
        return worked
    }

    // MARK: What the core says back

    private func drew(_ pixels: UnsafeRawPointer?, width: Int, height: Int, bytesPerRow: Int) {
        // No pixels means the same picture again
        guard let pixels else { return }
        guard let canvas else {
            picture = Picture(paint: .pixels(Data(bytes: pixels, count: bytesPerRow * height), bytesPerRow: bytesPerRow, colours: colours), width: width, height: height)
            return
        }
        // Not really pixels: that it has finished drawing them
        if spoiled > 0 {
            spoiled -= 1
        } else if isUp {
            picture = Picture(paint: .surface(canvas.finished()), width: width, height: height)
        }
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
        // The rest is only for a PSP, which is a small computer of its own. The others do without, as they always have.
        case _ where choices.isEmpty:
            return false
        case RETRO_ENVIRONMENT_GET_LOG_INTERFACE:
            offerToListen(data?.assumingMemoryBound(to: retro_log_callback.self))
            return true
        case RETRO_ENVIRONMENT_SET_HW_RENDER:
            return offerCanvas(to: data?.assumingMemoryBound(to: retro_hw_render_callback.self))
        case RETRO_ENVIRONMENT_GET_SYSTEM_DIRECTORY:
            data?.storeBytes(of: folders.system.pointer, as: UnsafePointer<CChar>.self)
            return true
        case RETRO_ENVIRONMENT_GET_SAVE_DIRECTORY:
            data?.storeBytes(of: folders.saves.pointer, as: UnsafePointer<CChar>.self)
            return true
        case RETRO_ENVIRONMENT_GET_CORE_OPTIONS_VERSION:
            data?.storeBytes(of: 2, as: UInt32.self)
            return true
        case RETRO_ENVIRONMENT_SET_CORE_OPTIONS_V2:
            takeUsualChoices(from: data?.load(as: retro_core_options_v2.self).definitions)
            return true
        case RETRO_ENVIRONMENT_SET_CORE_OPTIONS_V2_INTL:
            takeUsualChoices(from: data?.load(as: retro_core_options_v2_intl.self).us?.pointee.definitions)
            return true
        case RETRO_ENVIRONMENT_GET_VARIABLE:
            guard let asked = data?.assumingMemoryBound(to: retro_variable.self), let key = asked.pointee.key,
                  let choice = choices[String(cString: key)] else { return false }
            asked.pointee.value = choice.pointer
            return true
        case RETRO_ENVIRONMENT_SHUTDOWN:
            hasGivenUp = true
            return true
        default:
            return false
        }
    }

    /// Yes to a core that would draw with the graphics chip, in the one way this app knows.
    private func offerCanvas(to request: UnsafeMutablePointer<retro_hw_render_callback>?) -> Bool {
        guard let request, [RETRO_HW_CONTEXT_OPENGLES2, RETRO_HW_CONTEXT_OPENGLES3].contains(request.pointee.context_type) else { return false }
        request.pointee.get_current_framebuffer = { UInt(Core.running?.canvas?.frame ?? 0) }
        request.pointee.get_proc_address = { name in
            // Every program's own and its libraries' functions, by name
            dlsym(UnsafeMutableRawPointer(bitPattern: -2), name).map { unsafeBitCast($0, to: retro_proc_address_t.self) }
        }
        drawing = request.pointee
        return true
    }

    /// The core's own choice wherever we haven't made one, as in the browser.
    private func takeUsualChoices(from definitions: UnsafeMutablePointer<retro_core_option_v2_definition>?) {
        guard var definition = definitions else { return }
        while let key = definition.pointee.key {
            let name = String(cString: key)
            if choices[name] == nil, let usual = definition.pointee.default_value { choices[name] = CString(String(cString: usual)) }
            definition += 1
        }
    }
}

/// Words as C has them, for a core to look at whenever it likes.
private final class CString {
    let pointer: UnsafePointer<CChar>
    init(_ words: String) { pointer = UnsafePointer(strdup(words)) }
    deinit { free(UnsafeMutableRawPointer(mutating: pointer)) }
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
