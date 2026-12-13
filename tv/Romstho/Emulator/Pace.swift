/// Keeps the picture from trailing behind the game.
///
/// When something stumbles, a game starting or a word fading in over it, tvOS may
/// fall one picture behind. It never catches up by itself: from then on each
/// picture waits for the one before it, and every button feels a frame later.
/// With one picture left out there's nothing left to wait for, and it's level
/// again. Nobody sees a sixtieth of a second go by.
struct Pace {
    /// How many pictures in a row have to come late before it isn't just a stumble.
    private static let sure = 30

    private var late = 0
    /// Longer each time that leaving one out didn't help, so a TV that's always late isn't made to stutter for it.
    private var patience = Pace.sure
    private var isLeavingOneOut = false

    /// A picture was on the TV, this many of its frames later than it should have been.
    mutating func shown(late frames: Double) {
        guard frames > 0.5 else {
            late = 0
            patience = Pace.sure
            return
        }
        late += 1
        if late >= patience {
            isLeavingOneOut = true
            late = 0
            patience *= 2
        }
    }

    /// Whether to keep the next picture to ourselves. Only ever one.
    mutating func leavesOneOut() -> Bool {
        defer { isLeavingOneOut = false }
        return isLeavingOneOut
    }
}
