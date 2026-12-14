import GameController

/// The controllers, as the game hears them: which player each one is, which
/// buttons are down, and when someone wants the menu. A keyboard works too,
/// with the browser's keys.
///
/// Players are numbered by who presses a button first, as in the browser
/// (app/lib/player/pad-router.ts), so it doesn't matter in which order the
/// controllers were switched on.
@MainActor
final class Pads {
    /// What someone is doing with one controller.
    struct Hands {
        /// What's held, by libretro's numbers.
        var buttons: Set<Int> = []
        /// How far the left stick leans, from -1 to 1 each way. Up and right are more.
        var stick = SIMD2<Float>()

        /// Enough to be meant: a stick that has seen a few years never quite rests.
        static let leaning: Float = 0.5

        var isIdle: Bool { buttons.isEmpty && max(abs(stick.x), abs(stick.y)) <= Hands.leaning }

        /// For consoles that have no stick: leaning it is pressing an arrow.
        var withStickAsArrows: Hands {
            let arrows: [(Bool, Int32)] = [
                (stick.y > Hands.leaning, RETRO_DEVICE_ID_JOYPAD_UP),
                (stick.y < -Hands.leaning, RETRO_DEVICE_ID_JOYPAD_DOWN),
                (stick.x < -Hands.leaning, RETRO_DEVICE_ID_JOYPAD_LEFT),
                (stick.x > Hands.leaning, RETRO_DEVICE_ID_JOYPAD_RIGHT),
            ]
            return Hands(buttons: buttons.union(Pads.numbers(arrows)))
        }
    }

    /// Start held on its own for a moment, or Select and Start together as in the browser.
    var onMenu: () -> Void = {}
    /// How many looks Start has to be held for: three quarters of a second.
    static let startHeldFor = 45

    /// What's held on each controller right now. Tests hold buttons of their own here.
    var controllers: () -> [(ObjectIdentifier, Hands)] = Pads.connected
    /// Whether the game's console has a stick of its own.
    var hasStick = false

    private var players: [ObjectIdentifier] = []
    /// What each player is holding.
    private var held: [Hands] = []
    private var isBlocked = false
    private var isWaitingForRelease = false
    private var startHeld = 0

    /// Whether there's anything here to play a game with. The remote has too few buttons.
    var canPlay: Bool { !controllers().isEmpty }

    var isAnythingHeld: Bool { controllers().contains { !$0.1.isIdle } }

    func holds(_ player: Int, _ button: Int) -> Bool {
        held.indices.contains(player) && held[player].buttons.contains(button)
    }

    func leans(_ player: Int) -> SIMD2<Float> {
        held.indices.contains(player) ? held[player].stick : .zero
    }

    /// Look at every controller, once a frame.
    func look() {
        let down = controllers().map { ($0, hasStick ? $1 : $1.withStickAsArrows) }
        if isBlocked || isWaitingForRelease {
            held = []
            startHeld = 0
            if !down.contains(where: { !$0.1.isIdle }) { isWaitingForRelease = false }
            return
        }

        for (pad, hands) in down where !hands.isIdle && !players.contains(pad) { players.append(pad) }
        held = players.map { player in down.first { $0.0 == player }?.1 ?? Hands() }

        let start = Int(RETRO_DEVICE_ID_JOYPAD_START), both: Set = [start, Int(RETRO_DEVICE_ID_JOYPAD_SELECT)]
        // On its own, because games have uses for Start with other buttons
        startHeld = held.contains(where: { $0.buttons == [start] }) ? startHeld + 1 : 0
        if startHeld >= Pads.startHeldFor || held.contains(where: { $0.buttons.isSuperset(of: both) }) {
            held = []
            startHeld = 0
            onMenu()
        }
    }

    /// Keep every button from the game, while the menu is open.
    func block() {
        isBlocked = true
        held = []
    }

    /// Back to the game, once the button that closed the menu is let go.
    func unblock() {
        isBlocked = false
        isWaitingForRelease = true
    }

    /// Every controller with enough buttons, and a keyboard if there is one.
    private static func connected() -> [(ObjectIdentifier, Hands)] {
        var connected: [(ObjectIdentifier, Hands)] = GCController.controllers().compactMap { controller in
            guard let pad = controller.extendedGamepad else { return nil }
            // Otherwise tvOS takes the menu button for itself, and there goes Start
            pad.buttonMenu.preferredSystemGestureState = .disabled
            pad.buttonOptions?.preferredSystemGestureState = .disabled
            let stick = SIMD2(pad.leftThumbstick.xAxis.value, pad.leftThumbstick.yAxis.value)
            return (ObjectIdentifier(controller), Hands(buttons: buttons(of: pad), stick: stick))
        }
        if let keyboard = GCKeyboard.coalesced, let keys = keyboard.keyboardInput {
            connected.append((ObjectIdentifier(keyboard), Hands(buttons: buttons(of: keys))))
        }
        return connected
    }

    /// Buttons by where they are, not what's printed on them: the right one is A on a Nintendo pad and B on an Xbox one.
    private static func buttons(of pad: GCExtendedGamepad) -> Set<Int> {
        let buttons: [(Bool, Int32)] = [
            (pad.buttonA.isPressed, RETRO_DEVICE_ID_JOYPAD_B),
            (pad.buttonB.isPressed, RETRO_DEVICE_ID_JOYPAD_A),
            (pad.buttonX.isPressed, RETRO_DEVICE_ID_JOYPAD_Y),
            (pad.buttonY.isPressed, RETRO_DEVICE_ID_JOYPAD_X),
            (pad.leftShoulder.isPressed || pad.leftTrigger.isPressed, RETRO_DEVICE_ID_JOYPAD_L),
            (pad.rightShoulder.isPressed || pad.rightTrigger.isPressed, RETRO_DEVICE_ID_JOYPAD_R),
            (pad.buttonOptions?.isPressed == true, RETRO_DEVICE_ID_JOYPAD_SELECT),
            (pad.buttonMenu.isPressed, RETRO_DEVICE_ID_JOYPAD_START),
            (pad.dpad.up.isPressed, RETRO_DEVICE_ID_JOYPAD_UP),
            (pad.dpad.down.isPressed, RETRO_DEVICE_ID_JOYPAD_DOWN),
            (pad.dpad.left.isPressed, RETRO_DEVICE_ID_JOYPAD_LEFT),
            (pad.dpad.right.isPressed, RETRO_DEVICE_ID_JOYPAD_RIGHT),
        ]
        return numbers(buttons)
    }

    private nonisolated static func numbers(_ buttons: [(Bool, Int32)]) -> Set<Int> {
        Set(buttons.filter(\.0).map { Int($0.1) })
    }

    private static func buttons(of keys: GCKeyboardInput) -> Set<Int> {
        let buttons: [(GCKeyCode, Int32)] = [
            (.keyX, RETRO_DEVICE_ID_JOYPAD_B),
            (.keyZ, RETRO_DEVICE_ID_JOYPAD_A),
            (.keyS, RETRO_DEVICE_ID_JOYPAD_Y),
            (.keyA, RETRO_DEVICE_ID_JOYPAD_X),
            (.keyQ, RETRO_DEVICE_ID_JOYPAD_L),
            (.keyE, RETRO_DEVICE_ID_JOYPAD_R),
            (.keyV, RETRO_DEVICE_ID_JOYPAD_SELECT),
            (.returnOrEnter, RETRO_DEVICE_ID_JOYPAD_START),
            (.upArrow, RETRO_DEVICE_ID_JOYPAD_UP),
            (.downArrow, RETRO_DEVICE_ID_JOYPAD_DOWN),
            (.leftArrow, RETRO_DEVICE_ID_JOYPAD_LEFT),
            (.rightArrow, RETRO_DEVICE_ID_JOYPAD_RIGHT),
        ]
        return Set(buttons.filter { keys.button(forKeyCode: $0.0)?.isPressed == true }.map { Int($0.1) })
    }
}
