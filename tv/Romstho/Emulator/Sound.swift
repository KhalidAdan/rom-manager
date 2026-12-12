import AVFAudio
import os

/// The game's sound. The TV's picture and its sound run on two clocks that
/// never quite agree, and a Game Boy's 59.7 frames a second is neither: so the
/// game runs with the picture, and its sound is stretched or squeezed by less
/// than one part in a hundred to come out even. Nobody can hear that. A gap,
/// they can.
final class Sound {
    /// How much to keep ready. Less is quicker to hear; too little and it crackles.
    private static let ready = 0.06

    private let engine = AVAudioEngine()
    private let speed = AVAudioUnitVarispeed()
    private let waiting: Waiting
    private let target: Double

    init(samplesPerSecond: Double) {
        target = samplesPerSecond * Sound.ready
        waiting = Waiting(room: Int(samplesPerSecond / 2), start: Int(samplesPerSecond * Sound.ready))
        let format = AVAudioFormat(standardFormatWithSampleRate: samplesPerSecond, channels: 2)!
        let source = AVAudioSourceNode(format: format) { [waiting] _, _, count, buffers in
            waiting.take(Int(count), into: UnsafeMutableAudioBufferListPointer(buffers))
            return noErr
        }
        engine.attach(source)
        engine.attach(speed)
        engine.connect(source, to: speed, format: format)
        engine.connect(speed, to: engine.mainMixerNode, format: format)
    }

    /// Without sound the game still plays, so a problem here is only written down.
    func play() {
        do {
            try AVAudioSession.sharedInstance().setCategory(.playback)
            try AVAudioSession.sharedInstance().setActive(true)
            try engine.start()
        } catch {
            Logger(subsystem: "app.romstho.tv", category: "sound").error("No sound: \(error)")
        }
    }

    func pause() {
        engine.pause()
        waiting.empty()
    }

    func add(_ samples: UnsafeBufferPointer<Int16>) {
        waiting.add(samples)
    }

    /// Once a frame: how much faster than its own time the game is running, so its sound can keep up with it.
    func follow(gameSpeed: Double) {
        let off = (Double(waiting.count) - target) / target
        speed.rate = Float(gameSpeed * (1 + 0.005 * min(1, max(-1, off))))
    }

    /// Sound made but not heard yet: put in by the game, taken out by the sound system on a thread of its own.
    private final class Waiting {
        private struct Queue {
            var left: [Float]
            var right: [Float]
            var first = 0
            var count = 0
            /// After running out, wait for a little to gather rather than play it in bits.
            var isGathering = true
        }

        private let lock: OSAllocatedUnfairLock<Queue>
        private let room: Int
        private let start: Int

        init(room: Int, start: Int) {
            self.room = room
            self.start = start
            lock = OSAllocatedUnfairLock(initialState: Queue(left: Array(repeating: 0, count: room), right: Array(repeating: 0, count: room)))
        }

        var count: Int { lock.withLock { $0.count } }

        func empty() {
            lock.withLock {
                $0.count = 0
                $0.isGathering = true
            }
        }

        func add(_ samples: UnsafeBufferPointer<Int16>) {
            lock.withLockUnchecked { queue in
                for i in 0 ..< samples.count / 2 {
                    // Full, because nothing is playing: the oldest makes way
                    if queue.count == room {
                        queue.first = (queue.first + 1) % room
                        queue.count -= 1
                    }
                    let last = (queue.first + queue.count) % room
                    queue.left[last] = Float(samples[i * 2]) / 32768
                    queue.right[last] = Float(samples[i * 2 + 1]) / 32768
                    queue.count += 1
                }
            }
        }

        func take(_ wanted: Int, into buffers: UnsafeMutableAudioBufferListPointer) {
            guard buffers.count >= 2,
                  let left = buffers[0].mData?.assumingMemoryBound(to: Float.self),
                  let right = buffers[1].mData?.assumingMemoryBound(to: Float.self) else { return }
            lock.withLockUnchecked { queue in
                if queue.count >= start { queue.isGathering = false }
                if queue.count < wanted { queue.isGathering = true }
                let given = queue.isGathering ? 0 : wanted
                for i in 0 ..< given {
                    let next = (queue.first + i) % room
                    left[i] = queue.left[next]
                    right[i] = queue.right[next]
                }
                for i in given ..< wanted {
                    left[i] = 0
                    right[i] = 0
                }
                queue.first = (queue.first + given) % room
                queue.count -= given
            }
        }
    }
}
