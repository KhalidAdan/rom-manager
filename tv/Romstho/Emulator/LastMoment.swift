import Foundation
import QuartzCore

/// Looks at the buttons and draws as late as a frame allows, so that a button
/// pressed in the meantime is in it.
///
/// It waits by going round and round instead of sleeping. An Apple TV that
/// sleeps between frames slows its processor down, and then the game takes 8 ms
/// instead of 1. Each time round goes to the back of the main queue, so
/// everything else there still gets its turn, the controllers' news included.
@MainActor
final class LastMoment {
    /// How long before the deadline to begin. A game's frame and its picture take about 1 ms.
    static let spare = 0.006

    /// Whether this game leaves time to wait in.
    private(set) var waits = true
    /// Of the last second's frames, how many there were, and how many were ready too late.
    private var frames = 0, missed = 0

    func call(before due: CFTimeInterval, _ work: @escaping @MainActor () -> Void) {
        if waits, CACurrentMediaTime() < due - LastMoment.spare {
            DispatchQueue.main.async { MainActor.assumeIsolated { self.call(before: due, work) } }
            return
        }
        work()
        keepCount(isLate: CACurrentMediaTime() > due)
    }

    /// A game that keeps being late gets its whole frame from now on.
    private func keepCount(isLate: Bool) {
        frames += 1
        if isLate { missed += 1 }
        guard frames == 60 else { return }
        if missed > 5 { waits = false }
        (frames, missed) = (0, 0)
    }
}
