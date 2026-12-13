import AVFAudio
import os

/// The game's sound. The TV's picture and its sound run on two clocks that
/// never quite agree, and a Game Boy's 59.7 frames a second is neither: so the
/// game runs with the picture, and its sound is stretched or squeezed by less
/// than one part in a hundred to come out even. Nobody can hear that. A gap,
/// they can.
final class Sound {
    /// How much sound the system should ask for at a time. Its usual 21 ms is fine for a film, but late for a jump.
    private static let bite = 0.005
    /// How much to have left over just before the game makes more, on top of one bite. Less is quicker to hear; too
    /// little and it crackles.
    private static let spare = 0.012

    private let engine = AVAudioEngine()
    private let speed = AVAudioUnitVarispeed()
    private let waiting: Waiting
    private let samplesPerSecond: Double
    private let samplesPerFrame: Double

    init(samplesPerSecond: Double, framesPerSecond: Double) {
        self.samplesPerSecond = samplesPerSecond
        samplesPerFrame = samplesPerSecond / framesPerSecond
        waiting = Waiting(room: Int(samplesPerSecond / 2), step: Int(samplesPerSecond * 0.005))
        let format = AVAudioFormat(standardFormatWithSampleRate: samplesPerSecond, channels: 2)!
        let source = AVAudioSourceNode(format: format) { [waiting] _, _, count, buffers in
            waiting.take(Int(count), into: UnsafeMutableAudioBufferListPointer(buffers))
            return noErr
        }
        engine.attach(source)
        engine.attach(speed)
        engine.connect(source, to: speed, format: format)
        // At the TV's own rate from here on. Left to the mixer, so few at a time, an Apple TV uses up a GBA's sound 0.4%
        // faster than it plays it, and there's never enough in hand.
        let tv = AVAudioFormat(standardFormatWithSampleRate: engine.outputNode.outputFormat(forBus: 0).sampleRate, channels: 2)
        engine.connect(speed, to: engine.mainMixerNode, format: tv ?? format)
    }

    /// Without sound the game still plays, so a problem here is only written down.
    func play() {
        let system = AVAudioSession.sharedInstance()
        do {
            try system.setCategory(.playback)
            try system.setActive(true)
            // Asked any sooner, the Apple TV only sometimes listens. And asking isn't getting: wireless headphones, say,
            // may go on taking more at a time.
            try? system.setPreferredIOBufferDuration(Sound.bite)
            let left = samplesPerSecond * (system.ioBufferDuration + Sound.spare)
            // Begin just after the game has made some, so that's what is left when it makes the next
            waiting.empty(until: Int(left + samplesPerFrame))
            try engine.start()
        } catch {
            Logger(subsystem: "app.romstho.tv", category: "sound").error("No sound: \(error)")
        }
    }

    func pause() {
        engine.pause()
    }

    func add(_ samples: UnsafeBufferPointer<Int16>) {
        waiting.add(samples)
    }

    /// Once a frame, before the game makes more: how much faster than its own time the game is running, so its sound can
    /// keep up with it.
    func follow(gameSpeed: Double) {
        let (count, start) = waiting.level
        let target = Double(start) - samplesPerFrame
        let off = (Double(count) - target) / target
        speed.rate = Float(gameSpeed * (1 + 0.005 * min(1, max(-1, off))))
    }

    /// Sound made but not heard yet: put in by the game, taken out by the sound system on a thread of its own.
    final class Waiting {
        private struct Queue {
            var left: [Float]
            var right: [Float]
            var first = 0
            var count = 0
            /// After running out, wait for this much to gather rather than play it in bits.
            var start = 0
            /// What running out has taught: this much more is needed here.
            var more = 0
            var isGathering = true
        }

        private let lock: OSAllocatedUnfairLock<Queue>
        private let room: Int
        private let step: Int

        /// Room for this many samples. Each time they run out, a step more is kept from then on.
        init(room: Int, step: Int) {
            self.room = room
            self.step = step
            lock = OSAllocatedUnfairLock(initialState: Queue(left: Array(repeating: 0, count: room), right: Array(repeating: 0, count: room)))
        }

        /// How many samples are here, and how many it takes to begin.
        var level: (count: Int, start: Int) { lock.withLock { ($0.count, $0.start + $0.more) } }

        /// Forget what's here, and keep quiet until this much has come.
        func empty(until start: Int) {
            lock.withLock {
                $0.count = 0
                $0.start = start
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
                if queue.count >= queue.start + queue.more { queue.isGathering = false }
                if queue.count < wanted {
                    if !queue.isGathering { queue.more = min(queue.more + step, room / 8) }
                    queue.isGathering = true
                }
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
